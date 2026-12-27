from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

from app.api.v1.router import api_router
from app.core.config import Settings, get_settings
from app.core.exceptions import register_exception_handlers

ALLOWED_CORS_METHODS = ["GET", "POST", "OPTIONS"]
ALLOWED_CORS_HEADERS = [
    "Content-Type",
    "Accept",
    "Authorization",
    "X-AI-Provider",
    "X-AI-Model",
    "X-AI-API-Key",
]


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
            "for CleanSheet AI (Excel Add-in and future web application)."
        ),
        debug=resolved_settings.debug if not is_prod else False,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
    )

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
        except Exception:
            # Ensure even unexpected errors inside middleware/routes return a safe,
            # non-leaking JSON 500 response with security headers attached.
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
