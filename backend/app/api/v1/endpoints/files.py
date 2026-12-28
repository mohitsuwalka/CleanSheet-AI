"""Standalone Excel (.xlsx) and CSV (.csv) upload and export endpoints.

Note on temporary storage:
    Application-level parsing and export operate on BytesIO and retain no
    persistent uploaded files after the request finishes. However,
    FastAPI/Starlette's UploadFile uses SpooledTemporaryFile, which may
    transiently spool multipart uploads larger than 1 MB to OS temporary
    storage before being closed in `finally`.
"""

from __future__ import annotations

import io
import json

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import StreamingResponse

from app.core.exceptions import CleanSheetError
from app.core.rate_limit import rate_limit_file_export, rate_limit_file_parse
from app.schemas.files import ParsedWorkbookResponse
from app.services.file_io import (
    MAX_UPLOAD_BYTES,
    build_export_filename,
    export_cleaned_xlsx,
    parse_uploaded_file,
)

router = APIRouter()

XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


async def _read_upload_bounded(upload: UploadFile) -> bytes:
    """Read at most MAX_UPLOAD_BYTES + 1 bytes to reject oversized uploads safely."""
    data = await upload.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise CleanSheetError(
            code="FILE_TOO_LARGE",
            message="Uploaded file exceeds the 10 MB maximum size limit.",
            status_code=413,
        )
    return data


@router.post(
    "/files/parse",
    response_model=ParsedWorkbookResponse,
    summary="Validate and parse an uploaded .xlsx or .csv file",
)
async def upload_and_parse_file(
    _limit: None = Depends(rate_limit_file_parse),
    file: UploadFile = File(...),
) -> ParsedWorkbookResponse:
    raw_bytes = await _read_upload_bounded(file)
    try:
        return parse_uploaded_file(raw_bytes, file.filename)
    finally:
        await file.close()


@router.post(
    "/files/export",
    summary="Export approved cleaned data as a new .xlsx workbook",
)
async def export_cleaned_file(
    _limit: None = Depends(rate_limit_file_export),
    cleaned_values_json: str = Form(...),
    sheet_name: str = Form(default="Cleaned Data"),
    original_filename: str = Form(default="workbook"),
    original_file: UploadFile | None = File(default=None),
) -> StreamingResponse:
    try:
        cleaned_values = json.loads(cleaned_values_json)
    except json.JSONDecodeError as exc:
        raise CleanSheetError(
            code="INVALID_JSON",
            message="cleaned_values_json must be valid JSON.",
            status_code=400,
        ) from exc

    if not isinstance(cleaned_values, list):
        raise CleanSheetError(
            code="INVALID_CLEANED_DATA",
            message="cleaned_values_json must represent a 2D array of rows.",
            status_code=422,
        )

    original_bytes: bytes | None = None
    if original_file is not None and original_file.filename:
        try:
            if original_file.filename.lower().endswith(".xlsx"):
                original_bytes = await _read_upload_bounded(original_file)
        finally:
            await original_file.close()

    xlsx_bytes = export_cleaned_xlsx(
        cleaned_values=cleaned_values,
        preferred_sheet_name=sheet_name,
        original_xlsx_bytes=original_bytes,
    )
    download_name = build_export_filename(original_filename)

    return StreamingResponse(
        io.BytesIO(xlsx_bytes),
        media_type=XLSX_MEDIA_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{download_name}"',
        },
    )
