from fastapi import APIRouter

from app.schemas.cleaning import CleanPreviewRequest, CleanPreviewResponse
from app.services.cleaning_engine.cleaner import preview_cleaning

router = APIRouter()


@router.post(
    "/clean/preview",
    response_model=CleanPreviewResponse,
    summary="Generate a non-destructive before/after cleaning preview",
)
async def create_cleaning_preview(payload: CleanPreviewRequest) -> CleanPreviewResponse:
    """Validate a deterministic cleaning operation and return before/after preview data."""
    return preview_cleaning(payload)
