from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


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
    async def handle_unexpected_error(_request: Request, _exc: Exception) -> JSONResponse:
        # Catch-all handler: never expose tracebacks, API keys, request headers,
        # or worksheet contents in unexpected HTTP 500 responses.
        return JSONResponse(
            status_code=500,
            content={
                "code": "INTERNAL_ERROR",
                "message": "An unexpected server error occurred.",
            },
        )
