"""Shared tabular dataset size limits and validation helpers.

Prevents oversized payloads from exhausting backend memory or CPU before
profiling, cleaning previews, or multi-step pipelines begin processing.
"""

from __future__ import annotations

from typing import Any

MAX_ROWS = 10_000
MAX_COLUMNS = 100
MAX_TOTAL_CELLS = 100_000


def validate_tabular_values(values: list[list[Any]]) -> list[list[Any]]:
    """Validate structure and size limits for a 2D rectangular cell matrix."""
    if not values:
        raise ValueError("values must contain at least one row.")

    row_count = len(values)
    if row_count > MAX_ROWS:
        raise ValueError(
            f"Too many rows ({row_count}). Maximum supported is {MAX_ROWS:,} rows."
        )

    if any(not isinstance(row, list) for row in values):
        raise ValueError("Each row in values must be a list.")

    row_lengths = {len(row) for row in values}
    if 0 in row_lengths:
        raise ValueError("Rows in values must contain at least one column.")
    if len(row_lengths) > 1:
        raise ValueError("All rows in values must have the same number of columns.")

    col_count = len(values[0])
    if col_count > MAX_COLUMNS:
        raise ValueError(
            f"Too many columns ({col_count}). Maximum supported is {MAX_COLUMNS:,} columns."
        )

    total_cells = row_count * col_count
    if total_cells > MAX_TOTAL_CELLS:
        raise ValueError(
            f"Dataset is too large ({total_cells:,} cells). "
            f"Maximum supported is {MAX_TOTAL_CELLS:,} cells."
        )

    return values
