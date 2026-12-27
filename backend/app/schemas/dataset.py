from typing import Any

from pydantic import BaseModel, Field


class TabularDataset(BaseModel):
    """Host-agnostic tabular payload shared by Excel Add-in and future web app."""

    sheet_name: str | None = Field(default=None, description="Optional source worksheet name.")
    source_address: str | None = Field(default=None, description="Optional A1 range reference.")
    headers: list[str] = Field(default_factory=list, description="Column headers.")
    rows: list[list[Any]] = Field(default_factory=list, description="Data rows matching headers.")
