import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

_error_logger = logging.getLogger("cleansheet.errors")


def log_unexpected_error(request: Request, exc: BaseException) -> None:
    """Log minimal, privacy-safe metadata for unexpected exceptions.

    Logs only the exception class name, HTTP method, and matched route template
    (or "<unmatched>"). Never logs exception messages, tracebacks, headers,
    query parameters, filenames, worksheet names, or request bodies.
    """
    if getattr(request.state, "_error_logged", False):
        return
    request.state._error_logged = True

    route = request.scope.get("route")
    route_path = getattr(route, "path", None) or "<unmatched>"
    _error_logger.error(
        "Unhandled exception type=%s method=%s route=%s",
        type(exc).__name__,
        request.method.upper(),
        route_path,
    )


class CleanSheetError(Exception):
    """Base domain exception for CleanSheet AI."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.headers = headers


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(CleanSheetError)
    async def handle_cleansheet_error(_request: Request, exc: CleanSheetError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "message": exc.message},
            headers=exc.headers,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        # Catch-all handler: never expose tracebacks, API keys, request headers,
        # or worksheet contents in unexpected HTTP 500 responses.
        log_unexpected_error(request, exc)
        return JSONResponse(
            status_code=500,
            content={
                "code": "INTERNAL_ERROR",
                "message": "An unexpected server error occurred.",
            },
        )
