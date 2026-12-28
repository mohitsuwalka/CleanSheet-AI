from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.limits import validate_tabular_values

IssueType = Literal[
    "duplicate_row",
    "missing_value",
    "invalid_email",
    "whitespace",
    "inconsistent_casing",
    "empty_row",
    "empty_column",
    "inconsistent_type",
    "numeric_as_text",
]

IssueSeverity = Literal["error", "warning"]


class AnalyzeRequest(BaseModel):
    """Host-agnostic request payload for deterministic data quality profiling."""

    sheet_name: str | None = Field(default=None, description="Optional worksheet name.")
    source_address: str | None = Field(
        default=None,
        description="Optional Excel A1 range reference (e.g., 'Sheet1!A1:D10').",
    )
    values: list[list[Any]] = Field(
        ...,
        description="2D grid of raw cell values.",
    )
    formulas: list[list[Any]] | None = Field(
        default=None,
        description="Optional 2D grid of formulas matching values shape.",
    )
    has_header: bool | None = Field(
        default=None,
        description="Set True/False explicitly, or leave null for automatic header detection.",
    )
    max_findings: int = Field(
        default=250,
        ge=1,
        le=1000,
        description="Maximum number of detailed findings returned.",
    )

    @field_validator("values")
    @classmethod
    def validate_values(cls, v: list[list[Any]]) -> list[list[Any]]:
        return validate_tabular_values(v)

    @field_validator("formulas")
    @classmethod
    def validate_formulas(cls, v: list[list[Any]] | None) -> list[list[Any]] | None:
        if v is None:
            return None
        if any(not isinstance(row, list) for row in v):
            raise ValueError("Each row in formulas must be a list.")
        return v


class QualityFinding(BaseModel):
    """Single detected data quality issue or warning."""

    issue_type: IssueType
    severity: IssueSeverity
    location: str
    row_number: int | None = None
    column_name: str | None = None
    original_value: str
    explanation: str
    suggested_correction: str


class ScoreBreakdownItem(BaseModel):
    """Transparent score deduction line item."""

    category: str
    severity: IssueSeverity
    count: int
    penalty: float
    max_penalty: float
    basis: str


class QualitySummary(BaseModel):
    """Aggregate counts for the analyzed dataset."""

    total_rows: int
    data_rows: int
    total_columns: int
    total_cells_analyzed: int
    has_header: bool
    headers: list[str]
    duplicate_rows: int
    missing_cells: int
    invalid_emails: int
    whitespace_issues: int
    inconsistent_casing: int
    empty_rows: int
    empty_columns: int
    data_type_warnings: int
    numeric_as_text: int
    definite_issues_total: int
    potential_issues_total: int


class QualityReport(BaseModel):
    """Complete read-only data quality profile response."""

    score: float = Field(ge=0, le=100)
    grade: Literal["Excellent", "Good", "Fair", "Needs Attention"]
    scoring_methodology: str
    score_breakdown: list[ScoreBreakdownItem]
    summary: QualitySummary
    findings: list[QualityFinding]
    findings_truncated: bool = False
    total_findings_count: int = 0


class QualityCategoryDelta(BaseModel):
    """Before-and-after comparison for one data quality issue category."""

    category: str
    label: str
    before_count: int
    after_count: int
    delta: int
    status: Literal["improved", "unchanged", "worse"]


class QualityComparison(BaseModel):
    """Before-and-after deterministic data quality score comparison."""

    before_score: float = Field(ge=0, le=100)
    after_score: float = Field(ge=0, le=100)
    score_delta: float
    before_grade: Literal["Excellent", "Good", "Fair", "Needs Attention"]
    after_grade: Literal["Excellent", "Good", "Fair", "Needs Attention"]
    status: Literal["improved", "unchanged", "decreased"]
    category_deltas: list[QualityCategoryDelta]
