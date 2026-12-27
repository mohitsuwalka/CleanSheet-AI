"""Declarative cleaning operation contracts.

Security rule:
    CleanSheet AI NEVER executes arbitrary AI-generated Python, JS, or formulas.
    Every transformation must map to a strictly typed, whitelisted operation ID
    validated with Pydantic before execution in Pandas.

Implementation of individual operations will be added incrementally in later
milestones once the Excel read/preview/approval pipeline is in place.
"""

from typing import Literal

from pydantic import BaseModel, Field

AllowedOperationType = Literal[
    "trim_whitespace",
    "change_case",
    "remove_duplicates",
    "find_replace",
    "fill_missing",
    "drop_empty_rows",
    "standardize_date",
    "convert_type",
]


class CleaningOperation(BaseModel):
    """Validated declarative cleaning instruction."""

    operation: AllowedOperationType
    columns: list[str] = Field(default_factory=list)
    params: dict[str, str | int | float | bool | None] = Field(default_factory=dict)
