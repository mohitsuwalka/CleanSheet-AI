from fastapi import APIRouter

from app.schemas.quality import AnalyzeRequest, QualityReport
from app.services.cleaning_engine.profiler import profile_dataset

router = APIRouter()


@router.post(
    "/analyze",
    response_model=QualityReport,
    summary="Run deterministic, read-only data quality profiling",
)
async def analyze_dataset(payload: AnalyzeRequest) -> QualityReport:
    """Profile a tabular dataset and return a quality score and detailed findings."""
    return profile_dataset(payload)
