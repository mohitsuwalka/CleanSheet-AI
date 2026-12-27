"""Structured AI cleaning planner.

Translates natural-language prompts into strictly validated, declarative
cleaning steps using only the 5 whitelisted deterministic operations:
    - trim_whitespace
    - remove_duplicates
    - find_replace
    - change_case
    - fill_missing

Never executes arbitrary AI-generated code, scripts, SQL, or formulas.
"""

from __future__ import annotations

import json
import re
from typing import Any

from pydantic import ValidationError

from app.core.exceptions import CleanSheetError
from app.schemas.ai import (
    AIPlanRequest,
    AIPlanResponse,
    AIPlannedStep,
)
from app.services.ai.provider import LLMProvider

ALLOWED_OPERATIONS = frozenset(
    {
        "trim_whitespace",
        "remove_duplicates",
        "find_replace",
        "change_case",
        "fill_missing",
    }
)

MAX_SAMPLE_CELL_CHARS = 40

SYSTEM_PROMPT = """You are CleanSheet AI's planning assistant.
Convert the user's natural-language data-cleaning request into a STRICT JSON object.
NEVER generate Python, JavaScript, SQL, shell commands, or Excel formulas.

You may ONLY use these exact operation names:
1. "trim_whitespace" — trims leading/trailing spaces on text values. params: {}
2. "remove_duplicates" — removes exact duplicate rows across ALL columns (keeps first occurrence). target_columns must be []. params: {}
3. "find_replace" — params: {"search_value": "<non-empty string>", "replacement_value": "<string>", "match_mode": "exact" | "contains", "case_sensitive": true | false}
4. "change_case" — params: {"case_mode": "upper" | "lower" | "title"}
5. "fill_missing" — params: {"fill_value": "<non-empty string or number>"}

Return ONLY valid JSON with this exact structure:
{
  "status": "ready" | "clarification_needed" | "unsupported",
  "summary": "Brief plain-language summary of the plan",
  "steps": [
    {
      "operation": "<one of the 5 allowed operations>",
      "target_columns": ["Column Name"],
      "params": {},
      "explanation": "What this step does",
      "reason": "Why this step matches the user's request",
      "warnings": [],
      "assumptions": []
    }
  ],
  "warnings": [],
  "clarification_questions": []
}

Rules:
- Order steps logically (e.g., trim_whitespace before remove_duplicates or change_case when combined).
- Use empty array [] for target_columns to target ALL columns.
- Column names in target_columns MUST exactly match one of the provided headers.
- If the request is ambiguous (e.g., missing replacement value for fill_missing or unclear target), set status to "clarification_needed", return empty steps [], and populate clarification_questions.
- If the request asks for unsupported operations (e.g., deleting arbitrary columns, running formulas/code, external API calls, plotting charts), set status to "unsupported", return empty steps [], and explain why in warnings.
- Never invent API keys, credentials, or data values not requested by the user."""


def _redact_sample_rows(sample_rows: list[list[Any]]) -> list[list[str]]:
    """Truncate sample cells to minimize data transmitted to the AI provider."""
    sanitized: list[list[str]] = []
    for row in sample_rows[:5]:
        sanitized_row: list[str] = []
        for cell in row:
            if cell is None:
                sanitized_row.append("")
            else:
                text = str(cell)
                if len(text) > MAX_SAMPLE_CELL_CHARS:
                    text = text[: MAX_SAMPLE_CELL_CHARS - 1] + "…"
                sanitized_row.append(text)
        sanitized.append(sanitized_row)
    return sanitized


def _build_user_prompt(request: AIPlanRequest) -> str:
    context = {
        "has_header": request.has_header,
        "row_count": request.row_count,
        "column_count": request.column_count,
        "headers": request.headers,
        "sample_rows": _redact_sample_rows(request.sample_rows),
    }
    return (
        f"Dataset metadata (minimal preview):\n{json.dumps(context, ensure_ascii=False)}\n\n"
        f"User cleaning request:\n{request.prompt}"
    )


def _validate_step_params(operation: str, params: dict[str, Any]) -> dict[str, Any]:
    """Validate and normalize parameters strictly for each whitelisted operation."""
    if not isinstance(params, dict):
        raise CleanSheetError(
            code="AI_INVALID_PARAMS",
            message=f"Parameters for '{operation}' must be a JSON object.",
            status_code=502,
        )

    if operation in {"trim_whitespace", "remove_duplicates"}:
        return {}

    if operation == "find_replace":
        search_value = params.get("search_value")
        replacement_value = params.get("replacement_value", "")
        match_mode = str(params.get("match_mode", "exact")).strip().lower()
        case_sensitive = bool(params.get("case_sensitive", False))

        if not isinstance(search_value, str) or search_value == "":
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message="find_replace step is missing a non-empty search_value.",
                status_code=502,
            )
        if not isinstance(replacement_value, str):
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message="find_replace replacement_value must be a string.",
                status_code=502,
            )
        if match_mode not in {"exact", "contains"}:
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message=f"Invalid match_mode '{match_mode}' for find_replace.",
                status_code=502,
            )
        return {
            "search_value": search_value,
            "replacement_value": replacement_value,
            "match_mode": match_mode,
            "case_sensitive": case_sensitive,
        }

    if operation == "change_case":
        case_mode = str(params.get("case_mode", "")).strip().lower()
        if case_mode not in {"upper", "lower", "title"}:
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message=f"Invalid case_mode '{case_mode}' for change_case.",
                status_code=502,
            )
        return {"case_mode": case_mode}

    if operation == "fill_missing":
        if "fill_value" not in params or params["fill_value"] is None:
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message="fill_missing step is missing an explicit fill_value.",
                status_code=502,
            )
        fill_value = params["fill_value"]
        if isinstance(fill_value, str) and fill_value.strip() == "":
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message="fill_missing fill_value must not be empty.",
                status_code=502,
            )
        if not isinstance(fill_value, (str, int, float, bool)):
            raise CleanSheetError(
                code="AI_INVALID_PARAMS",
                message="fill_missing fill_value must be text, a number, or a boolean.",
                status_code=502,
            )
        return {"fill_value": fill_value}

    raise CleanSheetError(
        code="AI_UNSUPPORTED_OPERATION",
        message=f"AI proposed an unsupported operation: '{operation}'.",
        status_code=502,
    )


def _resolve_columns(
    target_columns: list[str],
    headers: list[str],
) -> tuple[list[str], list[int] | None]:
    """Map header names to 0-based column indices, rejecting unknown names."""
    if not target_columns:
        return [], None

    header_lookup = {h.strip().lower(): (idx, h) for idx, h in enumerate(headers)}
    matched_names: list[str] = []
    matched_indices: list[int] = []
    unknown: list[str] = []

    for col in target_columns:
        if not isinstance(col, str):
            unknown.append(str(col))
            continue
        key = col.strip().lower()
        if key in header_lookup:
            idx, canonical_name = header_lookup[key]
            if idx not in matched_indices:
                matched_indices.append(idx)
                matched_names.append(canonical_name)
        else:
            unknown.append(col)

    if unknown:
        raise CleanSheetError(
            code="AI_UNKNOWN_COLUMN",
            message=f"AI referenced unknown column(s): {', '.join(unknown)}.",
            status_code=502,
        )

    return matched_names, sorted(matched_indices)


MARKDOWN_FENCE_REGEX = re.compile(
    r"^\s*```(?:json)?\s*\r?\n(.*?)\r?\n\s*```\s*$",
    re.DOTALL | re.IGNORECASE,
)


def _strip_markdown_fences(raw_text: str) -> str:
    """Safely remove surrounding ```json ... ``` markdown fences if present.

    Does not execute code or relax JSON/Pydantic schema validation.
    """
    match = MARKDOWN_FENCE_REGEX.match(raw_text)
    if match:
        return match.group(1).strip()
    return raw_text.strip()


def _parse_and_validate_plan(
    raw_json: str,
    request: AIPlanRequest,
    provider: LLMProvider,
) -> AIPlanResponse:
    """Strictly parse and validate raw JSON returned by the AI provider."""
    cleaned_json = _strip_markdown_fences(raw_json)
    try:
        payload = json.loads(cleaned_json)
    except json.JSONDecodeError as exc:
        raise CleanSheetError(
            code="AI_MALFORMED_JSON",
            message="AI provider returned malformed JSON that could not be validated.",
            status_code=502,
        ) from exc

    if not isinstance(payload, dict):
        raise CleanSheetError(
            code="AI_MALFORMED_JSON",
            message="AI response root must be a JSON object.",
            status_code=502,
        )

    status = str(payload.get("status", "")).strip().lower()
    if status not in {"ready", "clarification_needed", "unsupported"}:
        raise CleanSheetError(
            code="AI_INVALID_STATUS",
            message=f"AI returned invalid plan status: '{status}'.",
            status_code=502,
        )

    summary = str(payload.get("summary", "")).strip() or "No summary provided."
    warnings = [str(w) for w in payload.get("warnings", []) if w is not None] if isinstance(payload.get("warnings"), list) else []
    clarification_questions = (
        [str(q) for q in payload.get("clarification_questions", []) if q is not None]
        if isinstance(payload.get("clarification_questions"), list)
        else []
    )
    raw_steps = payload.get("steps", [])
    if not isinstance(raw_steps, list):
        raise CleanSheetError(
            code="AI_MALFORMED_STEPS",
            message="AI response field 'steps' must be a list.",
            status_code=502,
        )

    validated_steps: list[AIPlannedStep] = []
    if status == "ready":
        for idx, raw_step in enumerate(raw_steps, start=1):
            if not isinstance(raw_step, dict):
                raise CleanSheetError(
                    code="AI_MALFORMED_STEPS",
                    message=f"AI step {idx} must be a JSON object.",
                    status_code=502,
                )
            operation = raw_step.get("operation")
            if not isinstance(operation, str) or operation not in ALLOWED_OPERATIONS:
                raise CleanSheetError(
                    code="AI_UNSUPPORTED_OPERATION",
                    message=f"AI proposed disallowed operation '{operation}'. Only approved cleaning operations are permitted.",
                    status_code=502,
                )

            raw_params = raw_step.get("params") or {}
            clean_params = _validate_step_params(operation, raw_params)

            raw_cols = raw_step.get("target_columns") or []
            if not isinstance(raw_cols, list):
                raise CleanSheetError(
                    code="AI_MALFORMED_STEPS",
                    message=f"target_columns for step {idx} must be a list.",
                    status_code=502,
                )

            if operation == "remove_duplicates":
                target_columns: list[str] = []
                column_indices: list[int] | None = None
            else:
                target_columns, column_indices = _resolve_columns(raw_cols, request.headers)

            try:
                step = AIPlannedStep(
                    step_id=f"step-{idx}",
                    operation=operation,  # type: ignore[arg-type]
                    target_columns=target_columns,
                    column_indices=column_indices,
                    params=clean_params,
                    explanation=str(raw_step.get("explanation", "")).strip()
                    or f"Apply {operation.replace('_', ' ')}.",
                    reason=str(raw_step.get("reason", "")).strip()
                    or "Requested by user prompt.",
                    warnings=[str(w) for w in raw_step.get("warnings", []) if w is not None]
                    if isinstance(raw_step.get("warnings"), list)
                    else [],
                    assumptions=[str(a) for a in raw_step.get("assumptions", []) if a is not None]
                    if isinstance(raw_step.get("assumptions"), list)
                    else [],
                )
            except ValidationError as exc:
                raise CleanSheetError(
                    code="AI_STEP_VALIDATION_ERROR",
                    message=f"AI step {idx} failed schema validation.",
                    status_code=502,
                ) from exc

            validated_steps.append(step)

        if not validated_steps:
            status = "clarification_needed"
            if not clarification_questions:
                clarification_questions.append(
                    "Could you clarify which specific cleaning changes you want to make?"
                )

    return AIPlanResponse(
        status=status,  # type: ignore[arg-type]
        summary=summary,
        steps=validated_steps,
        warnings=warnings,
        clarification_questions=clarification_questions,
        provider=provider.provider_name,
        model=provider.model_name,
    )


async def generate_cleaning_plan(
    request: AIPlanRequest,
    provider: LLMProvider,
) -> AIPlanResponse:
    """Generate and strictly validate a structured cleaning plan from a natural-language prompt."""
    if not request.privacy_consent:
        raise CleanSheetError(
            code="PRIVACY_CONSENT_REQUIRED",
            message=(
                "Explicit user consent is required before sending worksheet headers and sample "
                "rows to the configured AI provider."
            ),
            status_code=400,
        )

    user_prompt = _build_user_prompt(request)
    raw_json = await provider.generate_json(SYSTEM_PROMPT, user_prompt)
    return _parse_and_validate_plan(raw_json, request, provider)
