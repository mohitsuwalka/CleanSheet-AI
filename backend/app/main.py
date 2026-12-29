from __future__ import annotations

import json

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.v1.router import api_router
from app.core.config import Settings, get_settings
from app.core.exceptions import log_unexpected_error, register_exception_handlers

ALLOWED_CORS_METHODS = ["GET", "POST", "OPTIONS"]
ALLOWED_CORS_HEADERS = [
    "Content-Type",
    "Accept",
    "Authorization",
    "X-AI-Provider",
    "X-AI-Model",
    "X-AI-API-Key",
]

# Multipart body caps enforced at the ASGI layer BEFORE Starlette spools uploads.
# File payload limit remains 10 MB; extra headroom covers multipart boundaries/headers
# (and cleaned_values_json on export).
UPLOAD_BODY_LIMITS: dict[str, int] = {
    "/api/v1/files/parse": 11 * 1024 * 1024,   # 10 MB file + 1 MB multipart overhead
    "/api/v1/files/export": 22 * 1024 * 1024,  # optional 10 MB xlsx + JSON payload + overhead
}


class _BodyTooLargeError(Exception):
    """Raised internally when a streamed request body exceeds the route limit."""


class FileUploadBodyLimitMiddleware:
    """Pure ASGI middleware capping request-body bytes on file endpoints.

    Checks Content-Length first (fast path) AND counts actual streamed bytes
    during receive(), protecting against missing, spoofed, or chunked uploads
    before Starlette's multipart parser spools the request.
    """

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") != "POST":
            await self._app(scope, receive, send)
            return

        limit = UPLOAD_BODY_LIMITS.get(scope.get("path", ""))
        if limit is None:
            await self._app(scope, receive, send)
            return

        # Fast-path Content-Length check
        for header_name, header_val in scope.get("headers", []):
            if header_name.lower() == b"content-length":
                try:
                    content_length = int(header_val.decode("ascii"))
                except ValueError:
                    await self._send_error(
                        send,
                        400,
                        "INVALID_CONTENT_LENGTH",
                        "Invalid Content-Length header.",
                    )
                    return
                if content_length > limit:
                    await self._send_error(
                        send,
                        413,
                        "REQUEST_TOO_LARGE",
                        "Uploaded request exceeds the maximum allowed size (10 MB per file).",
                    )
                    return
                break

        bytes_received = 0
        response_started = False

        async def limited_receive() -> Message:
            nonlocal bytes_received
            message = await receive()
            if message["type"] == "http.request":
                chunk = message.get("body", b"")
                bytes_received += len(chunk)
                if bytes_received > limit:
                    raise _BodyTooLargeError()
            return message

        async def tracked_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self._app(scope, limited_receive, tracked_send)
        except _BodyTooLargeError:
            if not response_started:
                await self._send_error(
                    send,
                    413,
                    "REQUEST_TOO_LARGE",
                    "Uploaded request exceeds the maximum allowed size (10 MB per file).",
                )

    @staticmethod
    async def _send_error(send: Send, status_code: int, code: str, message: str) -> None:
        body = json.dumps({"code": code, "message": message}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status_code,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                    (b"x-content-type-options", b"nosniff"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


def _is_https_request(request: Request, trust_proxy_headers: bool) -> bool:
    if request.url.scheme == "https":
        return True
    if trust_proxy_headers:
        forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
        return forwarded_proto == "https"
    return False


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    resolved_settings = settings or get_settings()
    is_prod = resolved_settings.is_production

    # Validate CORS origins early (rejects wildcard '*' in production).
    cors_origins = resolved_settings.cors_origin_list

    app = FastAPI(
        title=resolved_settings.app_name,
        version=resolved_settings.app_version,
        description=(
            "Reusable backend API and declarative Pandas/OpenPyXL cleaning engine "
            "for CleanSheet AI (Excel Add-in and standalone browser application)."
        ),
        debug=resolved_settings.debug if not is_prod else False,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
    )

    app.add_middleware(FileUploadBodyLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=ALLOWED_CORS_METHODS,
        allow_headers=ALLOWED_CORS_HEADERS,
    )

    @app.middleware("http")
    async def add_security_headers(request: Request, call_next) -> Response:
        try:
            response = await call_next(request)
        except Exception as exc:
            # Ensure even unexpected errors inside middleware/routes return a safe,
            # non-leaking JSON 500 response with security headers attached.
            log_unexpected_error(request, exc)
            response = JSONResponse(
                status_code=500,
                content={
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected server error occurred.",
                },
            )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=()",
        )
        # Intentionally do NOT set X-Frame-Options DENY/SAMEORIGIN so Office Add-in
        # task-pane embedding in Microsoft Excel is never blocked.
        if is_prod and _is_https_request(request, resolved_settings.trust_proxy_headers):
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        return response

    register_exception_handlers(app)
    app.include_router(api_router, prefix="/api/v1")

    @app.get("/", tags=["Root"])
    async def root() -> dict[str, str]:
        payload = {
            "service": resolved_settings.app_name,
            "version": resolved_settings.app_version,
            "health": "/api/v1/health",
        }
        if not is_prod:
            payload["docs"] = "/docs"
        return payload

    return app


app = create_app()
