"""Deterministic, read-only data quality profiler.

Host-agnostic: works identically for Excel ranges and future web file uploads.
Never modifies input data and never executes arbitrary code or formulas.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from typing import Any

from app.schemas.quality import (
    AnalyzeRequest,
    QualityFinding,
    QualityReport,
    QualitySummary,
    ScoreBreakdownItem,
)

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
EMAIL_HEADER_REGEX = re.compile(r"\b(e-?mail|mail)\b", re.IGNORECASE)
A1_ADDRESS_REGEX = re.compile(r"(?:.*!)?\$?([A-Za-z]+)\$?(\d+)(?::\$?[A-Za-z]+\$?\d+)?$")
NUMERIC_TEXT_REGEX = re.compile(r"^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$")
ISO_OR_SLASH_DATE_REGEX = re.compile(r"^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$")

MAX_VALUE_PREVIEW = 80


def _col_letters_to_index(letters: str) -> int:
    """Convert Excel column letters (A, B, ..., AA) to 1-based column index."""
    result = 0
    for ch in letters.upper():
        result = result * 26 + (ord(ch) - ord("A") + 1)
    return result


def _index_to_col_letters(index: int) -> str:
    """Convert 1-based column index to Excel column letters."""
    chars: list[str] = []
    n = index
    while n > 0:
        n, rem = divmod(n - 1, 26)
        chars.append(chr(ord("A") + rem))
    return "".join(reversed(chars))


def _parse_start_cell(source_address: str | None) -> tuple[int, int] | None:
    """Return (start_col_1based, start_row_1based) from an A1 range string."""
    if not source_address:
        return None
    # Handle multi-area addresses by taking the first area
    first_area = source_address.split(",")[0].strip()
    match = A1_ADDRESS_REGEX.match(first_area)
    if not match:
        return None
    return _col_letters_to_index(match.group(1)), int(match.group(2))


def _format_cell_ref(
    start_cell: tuple[int, int] | None,
    row_offset: int,
    col_offset: int,
) -> tuple[str, int]:
    """Return (display_location, row_number) using original Excel coordinates when known."""
    if start_cell is not None:
        start_col, start_row = start_cell
        excel_row = start_row + row_offset
        excel_col = _index_to_col_letters(start_col + col_offset)
        return f"{excel_col}{excel_row}", excel_row
    row_num = row_offset + 1
    return f"R{row_num}C{col_offset + 1}", row_num


def _is_blank(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return value.strip() == ""
    return False


def _preview_value(value: Any) -> str:
    if value is None:
        return ""
    text = str(value)
    if len(text) > MAX_VALUE_PREVIEW:
        return text[: MAX_VALUE_PREVIEW - 1] + "…"
    return text


def _is_formula_cell(formulas: list[list[Any]] | None, row_idx: int, col_idx: int) -> bool:
    if not formulas or row_idx >= len(formulas):
        return False
    row = formulas[row_idx]
    if col_idx >= len(row):
        return False
    val = row[col_idx]
    return isinstance(val, str) and val.startswith("=")


def _looks_like_email_value(text: str) -> bool:
    stripped = text.strip()
    return "@" in stripped and " " not in stripped and len(stripped) >= 3


def _is_numeric_text(value: str) -> bool:
    stripped = value.strip()
    if not stripped or stripped.startswith("="):
        return False
    return bool(NUMERIC_TEXT_REGEX.match(stripped))


def _has_leading_zero_code(value: str) -> bool:
    stripped = value.strip().lstrip("+-")
    return len(stripped) > 1 and stripped.startswith("0") and stripped.isdigit()


def _detect_header(values: list[list[Any]]) -> bool:
    """Heuristically determine whether row 0 represents column headers."""
    if len(values) < 2:
        return False

    first_row = values[0]
    non_empty = [cell for cell in first_row if not _is_blank(cell)]
    if not non_empty:
        return False

    # Header cells should all be strings and not look like raw data values
    for cell in non_empty:
        if not isinstance(cell, str):
            return False
        stripped = cell.strip()
        if _is_numeric_text(stripped) or EMAIL_REGEX.match(stripped):
            return False
        if ISO_OR_SLASH_DATE_REGEX.match(stripped):
            return False

    normalized = [str(cell).strip().lower() for cell in non_empty]
    uniqueness_ratio = len(set(normalized)) / len(normalized)
    if uniqueness_ratio < 0.75:
        return False

    # Confirm body rows contain data values (or distinct casing/types)
    body_rows = values[1:]
    has_non_string_body = any(
        isinstance(cell, (int, float, bool)) for row in body_rows for cell in row
    )
    has_email_body = any(
        isinstance(cell, str) and EMAIL_REGEX.match(cell.strip())
        for row in body_rows
        for cell in row
    )
    if has_non_string_body or has_email_body:
        return True

    # Even for all-text tables, treat distinct non-blank row 0 as header if body has data
    body_has_data = any(not _is_blank(cell) for row in body_rows for cell in row)
    return body_has_data and uniqueness_ratio == 1.0


def _classify_cell_type(value: Any) -> str | None:
    if _is_blank(value):
        return None
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        if _is_numeric_text(value):
            return "numeric_text"
        return "text"
    return "other"


def _normalize_row_signature(row: list[Any]) -> tuple[str, ...]:
    signature: list[str] = []
    for cell in row:
        if _is_blank(cell):
            signature.append("")
        elif isinstance(cell, bool):
            signature.append(f"bool:{cell}")
        elif isinstance(cell, (int, float)):
            signature.append(f"num:{float(cell)}")
        else:
            signature.append(f"str:{str(cell).strip()}")
    return tuple(signature)


def _grade_for_score(score: float) -> str:
    if score >= 90:
        return "Excellent"
    if score >= 75:
        return "Good"
    if score >= 50:
        return "Fair"
    return "Needs Attention"


def profile_dataset(request: AnalyzeRequest) -> QualityReport:
    """Analyze a tabular dataset and return a transparent, read-only quality report."""
    values = request.values
    formulas = request.formulas
    total_rows = len(values)
    total_columns = len(values[0])
    start_cell = _parse_start_cell(request.source_address)

    has_header = (
        request.has_header if request.has_header is not None else _detect_header(values)
    )

    if has_header:
        headers = [
            str(cell).strip() if not _is_blank(cell) else f"Column {col_idx + 1}"
            for col_idx, cell in enumerate(values[0])
        ]
        data_start_offset = 1
    else:
        headers = [f"Column {col_idx + 1}" for col_idx in range(total_columns)]
        data_start_offset = 0

    data_rows = values[data_start_offset:]
    data_row_count = len(data_rows)
    total_cells_analyzed = data_row_count * total_columns

    findings: list[QualityFinding] = []

    # 1. Identify empty rows and empty columns first (avoid double-counting missing cells)
    empty_row_indices: set[int] = set()
    for rel_r, row in enumerate(data_rows):
        if all(_is_blank(cell) for cell in row):
            empty_row_indices.add(rel_r)
            abs_r = rel_r + data_start_offset
            _, row_num = _format_cell_ref(start_cell, abs_r, 0)
            findings.append(
                QualityFinding(
                    issue_type="empty_row",
                    severity="error",
                    location=f"Row {row_num}",
                    row_number=row_num,
                    column_name=None,
                    original_value="",
                    explanation=f"Row {row_num} contains no values across all {total_columns} columns.",
                    suggested_correction="Remove this blank row or populate the missing record.",
                )
            )

    empty_col_indices: set[int] = set()
    for c in range(total_columns):
        if data_row_count > 0 and all(_is_blank(data_rows[rel_r][c]) for rel_r in range(data_row_count)):
            empty_col_indices.add(c)
            col_label = (
                _index_to_col_letters(start_cell[0] + c)
                if start_cell is not None
                else f"Col {c + 1}"
            )
            findings.append(
                QualityFinding(
                    issue_type="empty_column",
                    severity="error",
                    location=f"Col {col_label}",
                    row_number=None,
                    column_name=headers[c],
                    original_value="",
                    explanation=f"Column '{headers[c]}' has no non-empty data cells.",
                    suggested_correction="Remove this unused column or verify the selected range.",
                )
            )

    # 2. Duplicate rows (excluding completely empty rows)
    seen_rows: dict[tuple[str, ...], int] = {}
    duplicate_rows_count = 0
    for rel_r, row in enumerate(data_rows):
        if rel_r in empty_row_indices:
            continue
        sig = _normalize_row_signature(row)
        abs_r = rel_r + data_start_offset
        _, row_num = _format_cell_ref(start_cell, abs_r, 0)
        if sig in seen_rows:
            duplicate_rows_count += 1
            first_row_num = seen_rows[sig]
            findings.append(
                QualityFinding(
                    issue_type="duplicate_row",
                    severity="error",
                    location=f"Row {row_num}",
                    row_number=row_num,
                    column_name=None,
                    original_value=_preview_value(" | ".join(str(c) for c in row if not _is_blank(c))),
                    explanation=f"Row {row_num} duplicates row {first_row_num} (after trimming whitespace).",
                    suggested_correction=f"Review and remove duplicate row {row_num} if it is unintentional.",
                )
            )
        else:
            seen_rows[sig] = row_num

    # 3. Cell-level checks: missing, whitespace, email, numeric-as-text
    missing_cells_count = 0
    invalid_emails_count = 0
    email_cells_checked = 0
    whitespace_issues_count = 0
    numeric_as_text_count = 0

    for rel_r, row in enumerate(data_rows):
        if rel_r in empty_row_indices:
            continue
        abs_r = rel_r + data_start_offset
        for c, cell in enumerate(row):
            if c in empty_col_indices:
                continue
            cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
            col_name = headers[c]

            if _is_blank(cell):
                missing_cells_count += 1
                is_ws_only = isinstance(cell, str) and len(cell) > 0
                findings.append(
                    QualityFinding(
                        issue_type="missing_value",
                        severity="error",
                        location=cell_ref,
                        row_number=row_num,
                        column_name=col_name,
                        original_value=_preview_value(cell) if is_ws_only else "",
                        explanation=(
                            "Cell contains only whitespace characters."
                            if is_ws_only
                            else "Cell is empty or missing a value."
                        ),
                        suggested_correction="Enter the missing value or mark it explicitly as N/A.",
                    )
                )
                continue

            if isinstance(cell, str):
                stripped = cell.strip()

                # Leading / trailing whitespace
                if cell != stripped:
                    whitespace_issues_count += 1
                    findings.append(
                        QualityFinding(
                            issue_type="whitespace",
                            severity="error",
                            location=cell_ref,
                            row_number=row_num,
                            column_name=col_name,
                            original_value=f'"{_preview_value(cell)}"',
                            explanation="Text contains leading or trailing whitespace.",
                            suggested_correction=f'Trim whitespace to "{_preview_value(stripped)}".',
                        )
                    )

                # Invalid email check (by header hint or '@' content)
                is_email_col = bool(EMAIL_HEADER_REGEX.search(col_name))
                is_formula = _is_formula_cell(formulas, abs_r, c)
                if not is_formula and (is_email_col or _looks_like_email_value(stripped)):
                    email_cells_checked += 1
                    if not EMAIL_REGEX.match(stripped) or ".." in stripped:
                        invalid_emails_count += 1
                        findings.append(
                            QualityFinding(
                                issue_type="invalid_email",
                                severity="error",
                                location=cell_ref,
                                row_number=row_num,
                                column_name=col_name,
                                original_value=_preview_value(stripped),
                                explanation="Value does not match a valid email address format.",
                                suggested_correction="Verify and correct the email address (e.g., name@domain.com).",
                            )
                        )

                # Numeric value stored as text (potential issue)
                if not is_formula and _is_numeric_text(stripped):
                    numeric_as_text_count += 1
                    leading_zero = _has_leading_zero_code(stripped)
                    findings.append(
                        QualityFinding(
                            issue_type="numeric_as_text",
                            severity="warning",
                            location=cell_ref,
                            row_number=row_num,
                            column_name=col_name,
                            original_value=_preview_value(stripped),
                            explanation=(
                                "Numeric string with leading zeros is stored as text (may be an intentional ID/ZIP code)."
                                if leading_zero
                                else "Numeric value is stored as text, which can break sorting and calculations."
                            ),
                            suggested_correction=(
                                "Keep as text if this is a code/ID; otherwise convert to a number."
                                if leading_zero
                                else f"Convert '{_preview_value(stripped)}' to a numeric value."
                            ),
                        )
                    )

    # 4. Column-level checks: inconsistent data types & inconsistent casing
    inconsistent_type_count = 0
    inconsistent_casing_count = 0

    for c in range(total_columns):
        if c in empty_col_indices:
            continue
        col_name = headers[c]

        type_counts: Counter[str] = Counter()
        typed_cells: list[tuple[int, Any, str]] = []
        casing_groups: dict[str, list[tuple[int, str]]] = defaultdict(list)

        for rel_r in range(data_row_count):
            if rel_r in empty_row_indices:
                continue
            abs_r = rel_r + data_start_offset
            cell = data_rows[rel_r][c]
            cell_type = _classify_cell_type(cell)
            if cell_type is None:
                continue

            # Fold numeric_text into a separate bucket so it's only flagged as type mismatch
            # when true numbers and non-numeric text coexist, or flagged individually above.
            if cell_type != "numeric_text":
                type_counts[cell_type] += 1
                typed_cells.append((abs_r, cell, cell_type))

            if isinstance(cell, str):
                stripped = cell.strip()
                if stripped and not EMAIL_REGEX.match(stripped) and not _is_numeric_text(stripped):
                    casing_groups[stripped.lower()].append((abs_r, stripped))

        # Inconsistent data types (only if a clear majority type exists)
        total_typed = sum(type_counts.values())
        if len(type_counts) >= 2 and total_typed >= 2:
            majority_type, majority_count = type_counts.most_common(1)[0]
            if majority_count / total_typed >= 0.6:
                for abs_r, cell, cell_type in typed_cells:
                    if cell_type != majority_type:
                        inconsistent_type_count += 1
                        cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                        findings.append(
                            QualityFinding(
                                issue_type="inconsistent_type",
                                severity="warning",
                                location=cell_ref,
                                row_number=row_num,
                                column_name=col_name,
                                original_value=_preview_value(cell),
                                explanation=(
                                    f"Column '{col_name}' is mostly {majority_type} "
                                    f"({majority_count}/{total_typed}), but this cell is {cell_type}."
                                ),
                                suggested_correction=f"Verify whether this value should be converted to {majority_type}.",
                            )
                        )

        # Inconsistent text casing (same trimmed value appears in 2+ distinct casings)
        for _lower_key, occurrences in casing_groups.items():
            variant_counts = Counter(val for _, val in occurrences)
            if len(variant_counts) < 2:
                continue
            preferred_form, _ = variant_counts.most_common(1)[0]
            for abs_r, val in occurrences:
                if val != preferred_form:
                    inconsistent_casing_count += 1
                    cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                    findings.append(
                        QualityFinding(
                            issue_type="inconsistent_casing",
                            severity="warning",
                            location=cell_ref,
                            row_number=row_num,
                            column_name=col_name,
                            original_value=_preview_value(val),
                            explanation=(
                                f"Same text appears in multiple casings in column '{col_name}' "
                                f"(most common: '{preferred_form}')."
                            ),
                            suggested_correction=f"Standardize casing to '{preferred_form}'.",
                        )
                    )

    # 5. Transparent rate-based Data Quality Score (0–100)
    missing_penalty = min(
        30.0,
        round((missing_cells_count / max(1, total_cells_analyzed)) * 100.0, 2),
    )
    duplicate_penalty = min(
        25.0,
        round((duplicate_rows_count / max(1, data_row_count)) * 100.0, 2),
    )
    email_penalty = (
        min(
            20.0,
            round((invalid_emails_count / max(1, email_cells_checked)) * 100.0 * 0.8, 2),
        )
        if email_cells_checked > 0
        else 0.0
    )
    whitespace_penalty = min(
        10.0,
        round((whitespace_issues_count / max(1, total_cells_analyzed)) * 100.0 * 0.5, 2),
    )
    empty_structure_penalty = min(
        10.0,
        round(
            (
                (len(empty_row_indices) / max(1, data_row_count))
                + (len(empty_col_indices) / max(1, total_columns))
            )
            * 10.0,
            2,
        ),
    )
    warning_total = inconsistent_type_count + numeric_as_text_count + inconsistent_casing_count
    warning_penalty = min(
        15.0,
        round((warning_total / max(1, total_cells_analyzed)) * 100.0 * 0.4, 2),
    )

    score_breakdown = [
        ScoreBreakdownItem(
            category="Missing cells",
            severity="error",
            count=missing_cells_count,
            penalty=missing_penalty,
            max_penalty=30.0,
            basis="missing_cells / total_cells × 100 (capped at 30)",
        ),
        ScoreBreakdownItem(
            category="Duplicate rows",
            severity="error",
            count=duplicate_rows_count,
            penalty=duplicate_penalty,
            max_penalty=25.0,
            basis="duplicate_rows / data_rows × 100 (capped at 25)",
        ),
        ScoreBreakdownItem(
            category="Invalid emails",
            severity="error",
            count=invalid_emails_count,
            penalty=email_penalty,
            max_penalty=20.0,
            basis="invalid_emails / email_cells_checked × 80 (capped at 20)",
        ),
        ScoreBreakdownItem(
            category="Whitespace issues",
            severity="error",
            count=whitespace_issues_count,
            penalty=whitespace_penalty,
            max_penalty=10.0,
            basis="whitespace_issues / total_cells × 50 (capped at 10)",
        ),
        ScoreBreakdownItem(
            category="Empty rows & columns",
            severity="error",
            count=len(empty_row_indices) + len(empty_col_indices),
            penalty=empty_structure_penalty,
            max_penalty=10.0,
            basis="(empty_rows / data_rows + empty_cols / total_cols) × 10 (capped at 10)",
        ),
        ScoreBreakdownItem(
            category="Potential warnings (casing & types)",
            severity="warning",
            count=warning_total,
            penalty=warning_penalty,
            max_penalty=15.0,
            basis="warnings / total_cells × 40 (capped at 15)",
        ),
    ]

    total_penalty = sum(item.penalty for item in score_breakdown)
    score = round(max(0.0, min(100.0, 100.0 - total_penalty)), 1)

    definite_total = (
        duplicate_rows_count
        + missing_cells_count
        + invalid_emails_count
        + whitespace_issues_count
        + len(empty_row_indices)
        + len(empty_col_indices)
    )

    total_findings_count = len(findings)
    findings_truncated = total_findings_count > request.max_findings
    returned_findings = findings[: request.max_findings]

    summary = QualitySummary(
        total_rows=total_rows,
        data_rows=data_row_count,
        total_columns=total_columns,
        total_cells_analyzed=total_cells_analyzed,
        has_header=has_header,
        headers=headers,
        duplicate_rows=duplicate_rows_count,
        missing_cells=missing_cells_count,
        invalid_emails=invalid_emails_count,
        whitespace_issues=whitespace_issues_count,
        inconsistent_casing=inconsistent_casing_count,
        empty_rows=len(empty_row_indices),
        empty_columns=len(empty_col_indices),
        data_type_warnings=inconsistent_type_count + numeric_as_text_count,
        numeric_as_text=numeric_as_text_count,
        definite_issues_total=definite_total,
        potential_issues_total=warning_total,
    )

    return QualityReport(
        score=score,
        grade=_grade_for_score(score),
        scoring_methodology=(
            "Starts at 100 and subtracts capped, rate-based penalties for each category of "
            "definite issue (missing cells, duplicate rows, invalid emails, whitespace, empty "
            "rows/columns) and potential warning (inconsistent types, numeric text, casing)."
        ),
        score_breakdown=score_breakdown,
        summary=summary,
        findings=returned_findings,
        findings_truncated=findings_truncated,
        total_findings_count=total_findings_count,
    )
