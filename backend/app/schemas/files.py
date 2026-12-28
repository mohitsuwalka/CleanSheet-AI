from typing import Any, Literal

from pydantic import BaseModel, Field


class ParsedSheetData(BaseModel):
    """Parsed worksheet payload compatible with frontend ExcelRangeData."""

    name: str
    address: str
    row_count: int
    column_count: int
    values: list[list[Any]] = Field(default_factory=list)
    text: list[list[str]] = Field(default_factory=list)
    formulas: list[list[Any]] = Field(default_factory=list)
    number_format: list[list[str]] = Field(default_factory=list)
    non_empty_cell_count: int = 0
    is_empty: bool = True
    contains_formulas: bool = False
    formula_cell_count: int = 0


class ParsedWorkbookResponse(BaseModel):
    """Response returned by POST /api/v1/files/parse."""

    file_name: str
    file_type: Literal["xlsx", "csv"]
    sheet_names: list[str]
    sheets: list[ParsedSheetData]
