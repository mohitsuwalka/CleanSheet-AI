"""Sequential multi-step cleaning pipeline.

Directly reuses preview_cleaning() from cleaner.py so no cleaning logic
is ever duplicated between Manual and AI workflows.
"""

from __future__ import annotations

import copy
from typing import Any

from app.schemas.ai import (
    PipelinePreviewRequest,
    PipelinePreviewResponse,
    PipelineStepSummary,
)
from app.schemas.cleaning import CellChange, CleanPreviewRequest
from app.schemas.quality import (
    AnalyzeRequest,
    QualityCategoryDelta,
    QualityComparison,
)
from app.services.cleaning_engine.cleaner import (
    _count_formula_cells,
    _preview_str,
    preview_cleaning,
)
from app.services.cleaning_engine.profiler import (
    _detect_header,
    _format_cell_ref,
    _is_blank,
    _parse_start_cell,
    profile_dataset,
)


def _category_delta(
    category: str,
    label: str,
    before_count: int,
    after_count: int,
) -> QualityCategoryDelta:
    delta = after_count - before_count
    status = "improved" if delta < 0 else "worse" if delta > 0 else "unchanged"
    return QualityCategoryDelta(
        category=category,
        label=label,
        before_count=before_count,
        after_count=after_count,
        delta=delta,
        status=status,
    )


def _build_quality_comparison(
    original_values: list[list[Any]],
    cleaned_values: list[list[Any]],
    *,
    sheet_name: str | None,
    source_address: str | None,
    has_header: bool,
) -> QualityComparison | None:
    """Compare original vs. final cleaned quality scores using profile_dataset().

    Uses formulas=None for both profiles so scoring semantics match identically
    (exported cleaned output stores calculated values, not live formulas, and
    row counts may shift after duplicate removal). Original pipeline formula
    metadata and warnings are preserved separately on PipelinePreviewResponse.

    Returns None when either dataset has no data rows to profile.
    """
    min_rows = 2 if has_header else 1
    if len(original_values) < min_rows or len(cleaned_values) < min_rows:
        return None
    if len(original_values[0]) == 0 or len(cleaned_values[0]) == 0:
        return None

    before_report = profile_dataset(
        AnalyzeRequest(
            sheet_name=sheet_name,
            source_address=source_address,
            values=copy.deepcopy(original_values),
            formulas=None,
            has_header=has_header,
            max_findings=1,
        )
    )
    after_report = profile_dataset(
        AnalyzeRequest(
            sheet_name=sheet_name,
            source_address=source_address,
            values=copy.deepcopy(cleaned_values),
            formulas=None,
            has_header=has_header,
            max_findings=1,
        )
    )

    score_delta = round(after_report.score - before_report.score, 1)
    status = (
        "improved"
        if score_delta > 0
        else "decreased"
        if score_delta < 0
        else "unchanged"
    )

    bs = before_report.summary
    as_ = after_report.summary
    category_deltas = [
        _category_delta("duplicate_rows", "Duplicate rows", bs.duplicate_rows, as_.duplicate_rows),
        _category_delta("missing_cells", "Missing cells", bs.missing_cells, as_.missing_cells),
        _category_delta("invalid_emails", "Invalid emails", bs.invalid_emails, as_.invalid_emails),
        _category_delta("whitespace_issues", "Whitespace issues", bs.whitespace_issues, as_.whitespace_issues),
        _category_delta("inconsistent_casing", "Inconsistent casing", bs.inconsistent_casing, as_.inconsistent_casing),
        _category_delta(
            "empty_rows_and_columns",
            "Empty rows & columns",
            bs.empty_rows + bs.empty_columns,
            as_.empty_rows + as_.empty_columns,
        ),
        _category_delta("data_type_warnings", "Data type warnings", bs.data_type_warnings, as_.data_type_warnings),
    ]

    return QualityComparison(
        before_score=before_report.score,
        after_score=after_report.score,
        score_delta=score_delta,
        before_grade=before_report.grade,
        after_grade=after_report.grade,
        status=status,
        category_deltas=category_deltas,
    )


def preview_pipeline(request: PipelinePreviewRequest) -> PipelinePreviewResponse:
    """Run accepted cleaning steps sequentially on an in-memory copy of the dataset."""
    original = copy.deepcopy(request.values)
    current_values: list[list[Any]] = copy.deepcopy(request.values)
    current_formulas = request.formulas

    start_cell = _parse_start_cell(request.source_address)
    has_header = (
        request.has_header if request.has_header is not None else _detect_header(original)
    )
    total_columns = len(original[0])
    if has_header:
        headers = [
            str(cell).strip() if not _is_blank(cell) else f"Column {col_idx + 1}"
            for col_idx, cell in enumerate(original[0])
        ]
        data_start_offset = 1
    else:
        headers = [f"Column {col_idx + 1}" for col_idx in range(total_columns)]
        data_start_offset = 0

    formula_cell_count = _count_formula_cells(request.formulas)
    contains_formulas = formula_cell_count > 0

    step_summaries: list[PipelineStepSummary] = []
    warnings: list[str] = []
    if contains_formulas:
        warnings.append(
            f"The selected range contains {formula_cell_count} formula "
            f"{'cell' if formula_cell_count == 1 else 'cells'}. "
            "The new 'Cleaned Data' worksheet will contain calculated values, not copied formulas."
        )

    total_removed_rows = 0
    all_removed_row_numbers: list[int] = []
    duplicate_step_seen = False

    for step in request.steps:
        step_request = CleanPreviewRequest(
            sheet_name=request.sheet_name,
            source_address=request.source_address,
            values=current_values,
            formulas=current_formulas,
            has_header=has_header,
            operation=step.operation,
            column_indices=step.column_indices,
            params=step.params,
            max_diffs=request.max_diffs,
        )
        step_result = preview_cleaning(step_request)
        current_values = step_result.cleaned_values

        step_summaries.append(
            PipelineStepSummary(
                step_id=step.step_id,
                operation=step.operation,
                summary=step_result.summary,
                changed_cell_count=step_result.changed_cell_count,
                removed_row_count=step_result.removed_row_count,
                warnings=[
                    w for w in step_result.warnings if "formula" not in w.lower()
                ],
            )
        )

        if step.operation == "remove_duplicates":
            duplicate_step_seen = True
            total_removed_rows += step_result.removed_row_count
            all_removed_row_numbers.extend(step_result.removed_row_numbers)

    # Compute final diff between original and cleaned when row count is unchanged
    changes: list[CellChange] = []
    affected_rows: set[int] = set(all_removed_row_numbers)

    if len(current_values) == len(original):
        for abs_r in range(data_start_offset, len(original)):
            for c in range(total_columns):
                before_val = original[abs_r][c]
                after_val = current_values[abs_r][c]
                if before_val != after_val:
                    cell_ref, row_num = _format_cell_ref(start_cell, abs_r, c)
                    affected_rows.add(row_num)
                    changes.append(
                        CellChange(
                            location=cell_ref,
                            row_number=row_num,
                            column_name=headers[c],
                            before=_preview_str(before_val),
                            after=_preview_str(after_val),
                        )
                    )
        changed_cell_count = len(changes)
    else:
        # Row count changed due to remove_duplicates: aggregate per-step cell edits
        changed_cell_count = sum(s.changed_cell_count for s in step_summaries)
        if duplicate_step_seen and total_removed_rows > 0:
            warnings.append(
                "Row count changed after removing duplicates; review the After tab to inspect "
                "the exact final dataset that will be written."
            )

    if changed_cell_count == 0 and total_removed_rows == 0:
        warnings.append("No cells or rows would be changed by the accepted steps.")

    summary = (
        f"Executed {len(step_summaries)} accepted "
        f"{'step' if len(step_summaries) == 1 else 'steps'}: "
        f"{changed_cell_count} cell {'edit' if changed_cell_count == 1 else 'edits'}, "
        f"{total_removed_rows} duplicate {'row' if total_removed_rows == 1 else 'rows'} removed."
    )

    total_changes_count = len(changes)
    changes_truncated = total_changes_count > request.max_diffs

    quality_comparison = _build_quality_comparison(
        original,
        current_values,
        sheet_name=request.sheet_name,
        source_address=request.source_address,
        has_header=has_header,
    )

    return PipelinePreviewResponse(
        summary=summary,
        has_header=has_header,
        headers=headers,
        original_values=original,
        cleaned_values=current_values,
        step_summaries=step_summaries,
        changed_cell_count=changed_cell_count,
        affected_rows_count=len(affected_rows),
        removed_row_count=total_removed_rows,
        removed_row_numbers=all_removed_row_numbers,
        contains_formulas=contains_formulas,
        formula_cell_count=formula_cell_count,
        warnings=warnings,
        changes=changes[: request.max_diffs],
        changes_truncated=changes_truncated,
        total_changes_count=total_changes_count,
        quality_comparison=quality_comparison,
    )
