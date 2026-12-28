from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.cleaning import CellChange, ManualCleanOperationType
from app.schemas.limits import validate_tabular_values
from app.schemas.quality import QualityComparison

AIPlanStatus = Literal["ready", "clarification_needed", "unsupported"]


class AIStatusResponse(BaseModel):
    """Non-sensitive AI provider status returned to the frontend."""

    configured: bool
    provider: str
    model: str
    message: str
    privacy_notice: str
    byok_supported: bool = True
    server_fallback_enabled: bool = False


class ProviderCatalogItem(BaseModel):
    """Public metadata describing a supported AI provider (no secrets)."""

    id: Literal["openai", "gemini", "anthropic", "local"]
    name: str
    default_model: str
    suggested_models: list[str]
    requires_api_key: bool
    status: Literal["available", "coming_soon"]
    billing_note: str


class AIProvidersResponse(BaseModel):
    """Catalog of supported AI providers returned by GET /api/v1/ai/providers."""

    providers: list[ProviderCatalogItem]
    server_fallback_enabled: bool
    privacy_notice: str


class AITestConnectionResponse(BaseModel):
    """Safe connection verification result (never echoes API key)."""

    ok: bool
    provider: str
    model: str
    message: str


class AIPlanRequest(BaseModel):
    """Request to translate a natural-language cleaning prompt into a structured plan."""

    prompt: str = Field(..., min_length=3, max_length=1000)
    headers: list[str] = Field(..., min_length=1)
    sample_rows: list[list[Any]] = Field(
        default_factory=list,
        description="Minimal preview rows (max 5) sent only with explicit user consent.",
    )
    row_count: int = Field(..., ge=1)
    column_count: int = Field(..., ge=1)
    has_header: bool = True
    privacy_consent: bool = Field(
        default=False,
        description="Must be explicitly True before transmitting data to the AI provider.",
    )

    @field_validator("prompt")
    @classmethod
    def validate_prompt(cls, v: str) -> str:
        stripped = v.strip()
        if len(stripped) < 3:
            raise ValueError("Prompt must contain at least 3 non-whitespace characters.")
        return stripped

    @field_validator("sample_rows")
    @classmethod
    def cap_sample_rows(cls, v: list[list[Any]]) -> list[list[Any]]:
        # Enforce privacy minimization on the backend regardless of client payload
        return v[:5]


class AIPlannedStep(BaseModel):
    """Single validated declarative cleaning step proposed by the AI planner."""

    step_id: str
    operation: ManualCleanOperationType
    target_columns: list[str] = Field(default_factory=list)
    column_indices: list[int] | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    explanation: str
    reason: str
    warnings: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)


class AIPlanResponse(BaseModel):
    """Validated structured cleaning plan returned for user review."""

    status: AIPlanStatus
    summary: str
    steps: list[AIPlannedStep] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    provider: str
    model: str


class PipelineStepInput(BaseModel):
    """Single user-accepted step submitted to the deterministic pipeline preview."""

    step_id: str
    operation: ManualCleanOperationType
    column_indices: list[int] | None = None
    params: dict[str, Any] = Field(default_factory=dict)


class PipelinePreviewRequest(BaseModel):
    """Request to run accepted cleaning steps sequentially through the existing engine."""

    sheet_name: str | None = None
    source_address: str | None = None
    values: list[list[Any]]
    formulas: list[list[Any]] | None = None
    has_header: bool | None = None
    steps: list[PipelineStepInput] = Field(..., min_length=1, max_length=20)
    max_diffs: int = Field(default=200, ge=1, le=1000)

    @field_validator("values")
    @classmethod
    def validate_values(cls, v: list[list[Any]]) -> list[list[Any]]:
        return validate_tabular_values(v)


class PipelineStepSummary(BaseModel):
    """Execution summary for one step in the sequential cleaning pipeline."""

    step_id: str
    operation: ManualCleanOperationType
    summary: str
    changed_cell_count: int
    removed_row_count: int
    warnings: list[str] = Field(default_factory=list)


class PipelinePreviewResponse(BaseModel):
    """Final non-destructive Before/After preview for an approved multi-step plan."""

    summary: str
    has_header: bool
    headers: list[str]
    original_values: list[list[Any]]
    cleaned_values: list[list[Any]]
    step_summaries: list[PipelineStepSummary]
    changed_cell_count: int
    affected_rows_count: int
    removed_row_count: int
    removed_row_numbers: list[int]
    contains_formulas: bool
    formula_cell_count: int
    warnings: list[str]
    changes: list[CellChange]
    changes_truncated: bool = False
    total_changes_count: int = 0
    quality_comparison: QualityComparison | None = None
