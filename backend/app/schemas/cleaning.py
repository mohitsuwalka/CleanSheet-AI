from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.limits import validate_tabular_values

ManualCleanOperationType = Literal[
    "trim_whitespace",
    "remove_duplicates",
    "find_replace",
    "change_case",
    "fill_missing",
]


class CleanPreviewRequest(BaseModel):
    """Host-agnostic request payload for deterministic cleaning preview."""

    sheet_name: str | None = Field(default=None, description="Optional source worksheet name.")
    source_address: str | None = Field(
        default=None,
        description="Optional Excel A1 range reference (e.g., 'Sheet1!A1:D10').",
    )
    values: list[list[Any]] = Field(..., description="2D grid of raw cell values.")
    formulas: list[list[Any]] | None = Field(
        default=None,
        description="Optional 2D grid of formulas matching values shape.",
    )
    has_header: bool | None = Field(
        default=None,
        description="Set True/False explicitly, or leave null for automatic header detection.",
    )
    operation: ManualCleanOperationType = Field(..., description="Whitelisted cleaning operation.")
    column_indices: list[int] | None = Field(
        default=None,
        description="Optional 0-based column indices to apply the operation to (null/empty = all).",
    )
    params: dict[str, Any] = Field(
        default_factory=dict,
        description="Operation-specific validated parameters.",
    )
    max_diffs: int = Field(default=200, ge=1, le=1000)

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


class CellChange(BaseModel):
    """Single cell change between original and cleaned values."""

    location: str
    row_number: int
    column_name: str
    before: str
    after: str


class CleanPreviewResponse(BaseModel):
    """Read-only before/after preview returned before user approval."""

    operation: ManualCleanOperationType
    summary: str
    has_header: bool
    headers: list[str]
    original_values: list[list[Any]]
    cleaned_values: list[list[Any]]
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
