"""Deterministic, non-destructive cleaning preview engine.

Operates on copies of tabular data and never mutates the caller's input.
Never executes arbitrary code, regex from untrusted sources, or formulas.
"""

from __future__ import annotations

import copy
from typing import Any

from app.core.exceptions import CleanSheetError
from app.schemas.cleaning import (
    CellChange,
    CleanPreviewRequest,
    CleanPreviewResponse,
)
from app.services.cleaning_engine.profiler import (
    _detect_header,
    _format_cell_ref,
    _is_blank,
    _normalize_row_signature,
    _parse_start_cell,
)

MAX_PREVIEW_STR = 120


def _preview_str(value: Any) -> str:
    if value is None:
        return ""
    text = str(value)
    if len(text) > MAX_PREVIEW_STR:
        return text[: MAX_PREVIEW_STR - 1] + "…"
    return text


def _count_formula_cells(formulas: list[list[Any]] | None) -> int:
    if not formulas:
        return 0
    count = 0
    for row in formulas:
        for cell in row:
            if isinstance(cell, str) and cell.startswith("="):
                count += 1
    return count


def _resolve_target_columns(
    column_indices: list[int] | None,
    total_columns: int,
) -> set[int]:
    if not column_indices:
        return set(range(total_columns))
    invalid = [idx for idx in column_indices if idx < 0 or idx >= total_columns]
    if invalid:
        raise CleanSheetError(
            code="INVALID_COLUMN_INDEX",
            message=f"Column index out of range: {invalid}. Valid range is 0 to {total_columns - 1}.",
            status_code=400,
        )
    return set(column_indices)


def _apply_case_mode(text: str, mode: str) -> str:
    if mode == "upper":
        return text.upper()
    if mode == "lower":
        return text.lower()
    if mode == "title":
        return text.title()
    raise CleanSheetError(
        code="INVALID_CASE_MODE",
        message=f"Unsupported case_mode '{mode}'. Expected 'upper', 'lower', or 'title'.",
        status_code=400,
    )


def _apply_find_replace(
    cell: str,
    search_value: str,
    replacement_value: str,
    match_mode: str,
    case_sensitive: bool,
) -> str:
    if match_mode == "exact":
        is_match = (
            cell == search_value
            if case_sensitive
            else cell.lower() == search_value.lower()
        )
        return replacement_value if is_match else cell

    if match_mode == "contains":
        if case_sensitive:
            return cell.replace(search_value, replacement_value)
        # Case-insensitive literal replacement (no regex compilation of user input)
        lower_cell = cell.lower()
        lower_search = search_value.lower()
        if lower_search not in lower_cell:
            return cell
        result: list[str] = []
        pos = 0
        search_len = len(search_value)
        while pos < len(cell):
            idx = lower_cell.find(lower_search, pos)
            if idx == -1:
                result.append(cell[pos:])
                break
            result.append(cell[pos:idx])
            result.append(replacement_value)
            pos = idx + search_len
        return "".join(result)

    raise CleanSheetError(
        code="INVALID_MATCH_MODE",
        message=f"Unsupported match_mode '{match_mode}'. Expected 'exact' or 'contains'.",
        status_code=400,
    )


def preview_cleaning(request: CleanPreviewRequest) -> CleanPreviewResponse:
    """Validate operation parameters and return a non-destructive before/after preview."""
    original = copy.deepcopy(request.values)
    total_rows = len(original)
    total_columns = len(original[0])
    start_cell = _parse_start_cell(request.source_address)

    has_header = (
        request.has_header if request.has_header is not None else _detect_header(original)
    )
    if has_header:
        headers = [
            str(cell).strip() if not _is_blank(cell) else f"Column {col_idx + 1}"
            for col_idx, cell in enumerate(original[0])
        ]
        data_start_offset = 1
    else:
        headers = [f"Column {col_idx + 1}" for col_idx in range(total_columns)]
        data_start_offset = 0

    target_cols = _resolve_target_columns(request.column_indices, total_columns)

    formula_cell_count = _count_formula_cells(request.formulas)
    contains_formulas = formula_cell_count > 0
    warnings: list[str] = []
    if contains_formulas:
        warnings.append(
            f"The selected range contains {formula_cell_count} formula "
            f"{'cell' if formula_cell_count == 1 else 'cells'}. "
            "The new 'Cleaned Data' worksheet will contain calculated values, not copied formulas."
        )

    cleaned: list[list[Any]] = copy.deepcopy(original)
    changes: list[CellChange] = []
    affected_row_numbers: set[int] = set()
    removed_row_numbers: list[int] = []
    summary = ""

    op = request.operation
    params = request.params or {}

    if op == "trim_whitespace":
        for abs_r in range(data_start_offset, total_rows):
            for c in sorted(target_cols):
                cell = original[abs_r][c]
                if isinstance(cell, str):
                    trimmed = cell.strip()
                    if trimmed != cell:
                        cleaned[abs_r][c] = trimmed
                        cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                        affected_row_numbers.add(row_num)
                        changes.append(
                            CellChange(
                                location=cell_ref,
                                row_number=row_num,
                                column_name=headers[c],
                                before=_preview_str(cell),
                                after=_preview_str(trimmed),
                            )
                        )
        summary = (
            f"Trimmed leading/trailing whitespace in {len(changes)} "
            f"{'cell' if len(changes) == 1 else 'cells'} across {len(affected_row_numbers)} "
            f"{'row' if len(affected_row_numbers) == 1 else 'rows'}."
        )

    elif op == "remove_duplicates":
        seen: set[tuple[str, ...]] = set()
        kept_rows: list[list[Any]] = original[:data_start_offset]
        for abs_r in range(data_start_offset, total_rows):
            row = original[abs_r]
            sig = _normalize_row_signature(row)
            _, row_num = _format_cell_ref(start_cell, abs_r, 0)
            if sig in seen:
                removed_row_numbers.append(row_num)
                affected_row_numbers.add(row_num)
            else:
                seen.add(row_num_sig := sig)
                _ = row_num_sig
                kept_rows.append(copy.deepcopy(row))
        cleaned = kept_rows
        summary = (
            f"Removed {len(removed_row_numbers)} duplicate "
            f"{'row' if len(removed_row_numbers) == 1 else 'rows'} "
            f"(kept first occurrence{', preserved header row' if has_header else ''})."
        )

    elif op == "find_replace":
        raw_search = params.get("search_value")
        raw_replace = params.get("replacement_value", "")
        match_mode = str(params.get("match_mode", "exact"))
        case_sensitive = bool(params.get("case_sensitive", False))

        if not isinstance(raw_search, str) or raw_search == "":
            raise CleanSheetError(
                code="MISSING_SEARCH_VALUE",
                message="Please provide a non-empty search_value for Find and Replace.",
                status_code=400,
            )
        if not isinstance(raw_replace, str):
            raise CleanSheetError(
                code="INVALID_REPLACEMENT_VALUE",
                message="replacement_value must be a string.",
                status_code=400,
            )

        for abs_r in range(data_start_offset, total_rows):
            for c in sorted(target_cols):
                cell = original[abs_r][c]
                if isinstance(cell, str):
                    updated = _apply_find_replace(
                        cell=cell,
                        search_value=raw_search,
                        replacement_value=raw_replace,
                        match_mode=match_mode,
                        case_sensitive=case_sensitive,
                    )
                    if updated != cell:
                        cleaned[abs_r][c] = updated
                        cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                        affected_row_numbers.add(row_num)
                        changes.append(
                            CellChange(
                                location=cell_ref,
                                row_number=row_num,
                                column_name=headers[c],
                                before=_preview_str(cell),
                                after=_preview_str(updated),
                            )
                        )
        summary = (
            f"Replaced '{raw_search}' with '{raw_replace}' ({match_mode} match) in "
            f"{len(changes)} {'cell' if len(changes) == 1 else 'cells'}."
        )

    elif op == "change_case":
        case_mode = str(params.get("case_mode", "")).strip().lower()
        if case_mode not in {"upper", "lower", "title"}:
            raise CleanSheetError(
                code="INVALID_CASE_MODE",
                message="case_mode must be one of: 'upper', 'lower', or 'title'.",
                status_code=400,
            )
        for abs_r in range(data_start_offset, total_rows):
            for c in sorted(target_cols):
                cell = original[abs_r][c]
                if isinstance(cell, str) and not _is_blank(cell):
                    updated = _apply_case_mode(cell, case_mode)
                    if updated != cell:
                        cleaned[abs_r][c] = updated
                        cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                        affected_row_numbers.add(row_num)
                        changes.append(
                            CellChange(
                                location=cell_ref,
                                row_number=row_num,
                                column_name=headers[c],
                                before=_preview_str(cell),
                                after=_preview_str(updated),
                            )
                        )
        mode_labels = {"upper": "UPPERCASE", "lower": "lowercase", "title": "Title Case"}
        summary = (
            f"Standardized text to {mode_labels[case_mode]} in {len(changes)} "
            f"{'cell' if len(changes) == 1 else 'cells'}."
        )

    elif op == "fill_missing":
        if "fill_value" not in params or params["fill_value"] is None:
            raise CleanSheetError(
                code="MISSING_FILL_VALUE",
                message="Please provide an explicit fill_value to replace blank cells.",
                status_code=400,
            )
        fill_value = params["fill_value"]
        if isinstance(fill_value, str) and fill_value.strip() == "":
            raise CleanSheetError(
                code="EMPTY_FILL_VALUE",
                message="fill_value must not be empty or whitespace-only.",
                status_code=400,
            )
        if not isinstance(fill_value, (str, int, float, bool)):
            raise CleanSheetError(
                code="INVALID_FILL_VALUE",
                message="fill_value must be text, a number, or a boolean.",
                status_code=400,
            )

        for abs_r in range(data_start_offset, total_rows):
            for c in sorted(target_cols):
                cell = original[abs_r][c]
                if _is_blank(cell):
                    cleaned[abs_r][c] = fill_value
                    cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                    affected_row_numbers.add(row_num)
                    changes.append(
                        CellChange(
                            location=cell_ref,
                            row_number=row_num,
                            column_name=headers[c],
                            before=_preview_str(cell),
                            after=_preview_str(fill_value),
                        )
                    )
        summary = (
            f"Filled {len(changes)} missing "
            f"{'cell' if len(changes) == 1 else 'cells'} with '{_preview_str(fill_value)}'."
        )

    else:
        raise CleanSheetError(
            code="UNSUPPORTED_OPERATION",
            message=f"Unsupported cleaning operation: {op}",
            status_code=400,
        )

    total_changes_count = len(changes)
    changes_truncated = total_changes_count > request.max_diffs

    if total_changes_count == 0 and len(removed_row_numbers) == 0:
        warnings.append("No cells or rows would be changed by this operation.")

    return CleanPreviewResponse(
        operation=op,
        summary=summary,
        has_header=has_header,
        headers=headers,
        original_values=original,
        cleaned_values=cleaned,
        changed_cell_count=total_changes_count,
        affected_rows_count=len(affected_row_numbers),
        removed_row_count=len(removed_row_numbers),
        removed_row_numbers=removed_row_numbers,
        contains_formulas=contains_formulas,
        formula_cell_count=formula_cell_count,
        warnings=warnings,
        changes=changes[: request.max_diffs],
        changes_truncated=changes_truncated,
        total_changes_count=total_changes_count,
    )
