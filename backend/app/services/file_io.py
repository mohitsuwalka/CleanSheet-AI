"""Secure Excel (.xlsx) and CSV (.csv) parsing and export helpers.

Security controls:
- Strict 10 MB upload cap (plus ASGI request-body limit in main.py before
  Starlette's multipart parser spools the request).
- Path traversal sanitization on uploaded filenames and ZIP entry names.
- Never trusts MIME type alone: verifies file extension, ZIP magic bytes,
  ZIP structure (blocks zip-slip, encrypted entries, and macros/vbaProject.bin),
  and actual streamed decompressed bytes (50 MB cap, stops immediately on overflow).
- Rejects binary files disguised as CSV (null-byte check + strict UTF-8 decoding).
- Application-level parsing and export use BytesIO and retain no persistent
  uploaded files on disk. (Note: FastAPI/Starlette's UploadFile may transiently
  spool multipart request data >1 MB to OS temporary storage before closing.)
- Forces plain-string cell type (`data_type = "s"`) on exported string values
  so untrusted text starting with `=`, `+`, `-`, or `@` never becomes an active
  Excel formula.
- Never executes macros, embedded scripts, or formulas.
"""

from __future__ import annotations

import csv
import io
import math
import re
import zipfile
import zlib
from datetime import date, datetime
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException

from app.core.exceptions import CleanSheetError
from app.schemas.files import ParsedSheetData, ParsedWorkbookResponse
from app.schemas.limits import MAX_COLUMNS, MAX_ROWS, MAX_TOTAL_CELLS, validate_tabular_values

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_UNCOMPRESSED_ZIP_BYTES = 50 * 1024 * 1024  # 50 MB zip-bomb guard
MAX_ZIP_ENTRIES = 1_000
ZIP_MAGIC_BYTES = b"PK\x03\x04"
EXCEL_SHEET_NAME_MAX_LEN = 31

SAFE_STEM_REGEX = re.compile(r"[^A-Za-z0-9_\- ]+")


def sanitize_filename(raw_name: str | None) -> str:
    """Return a safe basename stripped of directory components."""
    if not raw_name:
        return "uploaded_file"
    # Normalize Windows and POSIX separators before taking basename
    normalized = raw_name.replace("\\", "/")
    base = Path(normalized).name.strip()
    return base or "uploaded_file"


def build_export_filename(original_name: str | None) -> str:
    """Create a safe download filename ending in _cleaned.xlsx."""
    base = sanitize_filename(original_name)
    stem = Path(base).stem
    safe_stem = SAFE_STEM_REGEX.sub("_", stem).strip(" _")[:60] or "workbook"
    return f"{safe_stem}_cleaned.xlsx"


def _validate_extension(safe_name: str) -> str:
    ext = Path(safe_name).suffix.lower()
    if ext not in {".xlsx", ".csv"}:
        raise CleanSheetError(
            code="UNSUPPORTED_FILE_TYPE",
            message=(
                f"Unsupported file type '{ext or '(none)'}'. "
                "Only .xlsx and .csv files are allowed (macro-enabled .xlsm is rejected)."
            ),
            status_code=400,
        )
    return ext.lstrip(".")


DECOMPRESS_CHUNK_BYTES = 64 * 1024  # 64 KB streaming chunk for ZIP validation
FORMULA_PREFIX_CHARS = ("=", "+", "-", "@")


def _validate_xlsx_archive(raw_bytes: bytes) -> None:
    """Inspect .xlsx ZIP magic bytes, entries, encryption, and actual decompressed size."""
    if len(raw_bytes) < 4 or not raw_bytes.startswith(ZIP_MAGIC_BYTES):
        raise CleanSheetError(
            code="INVALID_XLSX_FILE",
            message="The uploaded file is not a valid .xlsx Excel workbook.",
            status_code=400,
        )

    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
            infos = zf.infolist()
            if len(infos) > MAX_ZIP_ENTRIES:
                raise CleanSheetError(
                    code="XLSX_TOO_COMPLEX",
                    message="The uploaded workbook contains too many archive entries.",
                    status_code=400,
                )

            total_header_size = 0
            total_actual_size = 0

            for info in infos:
                name = info.filename.replace("\\", "/")
                if name.startswith("/") or ".." in name.split("/"):
                    raise CleanSheetError(
                        code="UNSAFE_ARCHIVE",
                        message="The uploaded workbook contains unsafe archive paths.",
                        status_code=400,
                    )
                if info.flag_bits & 0x1:
                    raise CleanSheetError(
                        code="ENCRYPTED_XLSX",
                        message="Encrypted or password-protected .xlsx workbooks are not supported.",
                        status_code=400,
                    )
                if "vbaproject.bin" in name.lower():
                    raise CleanSheetError(
                        code="MACROS_NOT_ALLOWED",
                        message="Workbooks containing VBA macros are not permitted.",
                        status_code=400,
                    )

                total_header_size += info.file_size
                if total_header_size > MAX_UNCOMPRESSED_ZIP_BYTES:
                    raise CleanSheetError(
                        code="XLSX_TOO_LARGE",
                        message="The uploaded workbook expands beyond safe processing limits.",
                        status_code=400,
                    )

                # Stream actual decompressed bytes so spoofed ZipInfo.file_size
                # metadata cannot bypass the 50 MB uncompressed limit.
                with zf.open(info, "r") as entry_stream:
                    while True:
                        chunk = entry_stream.read(DECOMPRESS_CHUNK_BYTES)
                        if not chunk:
                            break
                        total_actual_size += len(chunk)
                        if total_actual_size > MAX_UNCOMPRESSED_ZIP_BYTES:
                            raise CleanSheetError(
                                code="XLSX_TOO_LARGE",
                                message="The uploaded workbook expands beyond safe processing limits.",
                                status_code=400,
                            )
    except CleanSheetError:
        raise
    except (zipfile.BadZipFile, zlib.error, RuntimeError, EOFError, OSError) as exc:
        raise CleanSheetError(
            code="INVALID_XLSX_FILE",
            message="The uploaded .xlsx file is corrupted or unreadable.",
            status_code=400,
        ) from exc


def _normalize_cell_value(value: Any) -> str | int | float | bool:
    if value is None:
        return ""
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return ""
        return value
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def _format_a1_address(sheet_name: str, row_count: int, col_count: int) -> str:
    quoted = f"'{sheet_name}'" if (" " in sheet_name or "!" in sheet_name) else sheet_name
    if row_count == 0 or col_count == 0:
        return f"{quoted}!A1"
    end_col = get_column_letter(col_count)
    return f"{quoted}!A1:{end_col}{row_count}"


def _build_sheet_data(
    name: str,
    values: list[list[str | int | float | bool]],
    formulas: list[list[str | int | float | bool]],
    number_formats: list[list[str]],
) -> ParsedSheetData:
    row_count = len(values)
    col_count = len(values[0]) if row_count > 0 else 0

    if row_count == 0 or col_count == 0:
        return ParsedSheetData(
            name=name,
            address=_format_a1_address(name, 0, 0),
            row_count=0,
            column_count=0,
            values=[],
            text=[],
            formulas=[],
            number_format=[],
            non_empty_cell_count=0,
            is_empty=True,
            contains_formulas=False,
            formula_cell_count=0,
        )

    text_matrix = [["" if v == "" else str(v) for v in row] for row in values]
    non_empty = sum(1 for row in values for v in row if str(v).strip() != "")
    formula_count = sum(
        1 for row in formulas for f in row if isinstance(f, str) and f.startswith("=")
    )

    return ParsedSheetData(
        name=name,
        address=_format_a1_address(name, row_count, col_count),
        row_count=row_count,
        column_count=col_count,
        values=values,
        text=text_matrix,
        formulas=formulas,
        number_format=number_formats,
        non_empty_cell_count=non_empty,
        is_empty=non_empty == 0,
        contains_formulas=formula_count > 0,
        formula_cell_count=formula_count,
    )


def _enforce_grid_limits(row_count: int, col_count: int, sheet_name: str) -> None:
    if row_count > MAX_ROWS:
        raise CleanSheetError(
            code="SHEET_TOO_MANY_ROWS",
            message=(
                f"Worksheet '{sheet_name}' has {row_count:,} rows "
                f"(maximum supported is {MAX_ROWS:,})."
            ),
            status_code=422,
        )
    if col_count > MAX_COLUMNS:
        raise CleanSheetError(
            code="SHEET_TOO_MANY_COLUMNS",
            message=(
                f"Worksheet '{sheet_name}' has {col_count:,} columns "
                f"(maximum supported is {MAX_COLUMNS:,})."
            ),
            status_code=422,
        )
    if row_count * col_count > MAX_TOTAL_CELLS:
        raise CleanSheetError(
            code="SHEET_TOO_MANY_CELLS",
            message=(
                f"Worksheet '{sheet_name}' has {row_count * col_count:,} cells "
                f"(maximum supported is {MAX_TOTAL_CELLS:,})."
            ),
            status_code=422,
        )


def _parse_xlsx(raw_bytes: bytes, safe_name: str) -> ParsedWorkbookResponse:
    _validate_xlsx_archive(raw_bytes)

    wb_values = None
    wb_formulas = None
    try:
        wb_values = load_workbook(io.BytesIO(raw_bytes), data_only=True, keep_vba=False)
        wb_formulas = load_workbook(io.BytesIO(raw_bytes), data_only=False, keep_vba=False)

        sheets: list[ParsedSheetData] = []
        for sheet_name in wb_values.sheetnames:
            ws_val = wb_values[sheet_name]
            ws_frm = wb_formulas[sheet_name]

            max_r = ws_val.max_row or 0
            max_c = ws_val.max_column or 0
            _enforce_grid_limits(max_r, max_c, sheet_name)

            values: list[list[str | int | float | bool]] = []
            formulas: list[list[str | int | float | bool]] = []
            formats: list[list[str]] = []

            for r in range(1, max_r + 1):
                v_row: list[str | int | float | bool] = []
                f_row: list[str | int | float | bool] = []
                nf_row: list[str] = []
                for c in range(1, max_c + 1):
                    cell_v = ws_val.cell(row=r, column=c)
                    cell_f = ws_frm.cell(row=r, column=c)
                    norm_v = _normalize_cell_value(cell_v.value)
                    norm_f = _normalize_cell_value(cell_f.value)
                    # If formula cache is absent (data_only=True returned None), show formula string safely
                    if norm_v == "" and isinstance(norm_f, str) and norm_f.startswith("="):
                        norm_v = ""
                    v_row.append(norm_v)
                    f_row.append(norm_f)
                    nf_row.append(str(cell_v.number_format or "General"))
                values.append(v_row)
                formulas.append(f_row)
                formats.append(nf_row)

            sheets.append(_build_sheet_data(sheet_name, values, formulas, formats))

        return ParsedWorkbookResponse(
            file_name=safe_name,
            file_type="xlsx",
            sheet_names=[s.name for s in sheets],
            sheets=sheets,
        )
    except CleanSheetError:
        raise
    except (InvalidFileException, KeyError, ValueError, OSError) as exc:
        raise CleanSheetError(
            code="INVALID_XLSX_FILE",
            message="Unable to read the uploaded .xlsx workbook. Ensure it is not password-protected or corrupted.",
            status_code=400,
        ) from exc
    finally:
        if wb_values is not None:
            wb_values.close()
        if wb_formulas is not None:
            wb_formulas.close()


def _parse_csv(raw_bytes: bytes, safe_name: str) -> ParsedWorkbookResponse:
    if b"\x00" in raw_bytes:
        raise CleanSheetError(
            code="INVALID_CSV_FILE",
            message="The uploaded .csv file appears to contain binary data.",
            status_code=400,
        )

    try:
        decoded = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise CleanSheetError(
            code="INVALID_CSV_ENCODING",
            message="Unable to decode CSV file. Save the file as UTF-8 encoded CSV and try again.",
            status_code=400,
        ) from exc

    try:
        raw_rows = list(csv.reader(io.StringIO(decoded)))
    except csv.Error as exc:
        raise CleanSheetError(
            code="INVALID_CSV_FILE",
            message="The uploaded .csv file is malformed and could not be parsed.",
            status_code=400,
        ) from exc

    sheet_name = Path(safe_name).stem[:EXCEL_SHEET_NAME_MAX_LEN] or "CSV Data"
    if not raw_rows:
        sheet = _build_sheet_data(sheet_name, [], [], [])
        return ParsedWorkbookResponse(
            file_name=safe_name,
            file_type="csv",
            sheet_names=[sheet_name],
            sheets=[sheet],
        )

    max_cols = max((len(row) for row in raw_rows), default=0)
    _enforce_grid_limits(len(raw_rows), max_cols, sheet_name)

    values: list[list[str | int | float | bool]] = [
        [cell for cell in row] + [""] * (max_cols - len(row))
        for row in raw_rows
    ]
    formats = [["General" for _ in range(max_cols)] for _ in raw_rows]
    # CSV files never contain live Excel formulas; neutralize formula display strictly as data
    formulas: list[list[str | int | float | bool]] = [list(row) for row in values]

    sheet = _build_sheet_data(sheet_name, values, formulas, formats)
    return ParsedWorkbookResponse(
        file_name=safe_name,
        file_type="csv",
        sheet_names=[sheet_name],
        sheets=[sheet],
    )


def parse_uploaded_file(raw_bytes: bytes, raw_filename: str | None) -> ParsedWorkbookResponse:
    """Validate and parse an uploaded .xlsx or .csv file strictly in memory."""
    if not raw_bytes:
        raise CleanSheetError(
            code="EMPTY_FILE",
            message="The uploaded file is empty.",
            status_code=400,
        )
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise CleanSheetError(
            code="FILE_TOO_LARGE",
            message="Uploaded file exceeds the 10 MB maximum size limit.",
            status_code=413,
        )

    safe_name = sanitize_filename(raw_filename)
    file_type = _validate_extension(safe_name)

    if file_type == "xlsx":
        return _parse_xlsx(raw_bytes, safe_name)
    return _parse_csv(raw_bytes, safe_name)


def _unique_sheet_name(existing_names: list[str], preferred: str) -> str:
    existing_lower = {n.lower() for n in existing_names}
    base = (preferred.strip() or "Cleaned Data")[:EXCEL_SHEET_NAME_MAX_LEN]
    if base.lower() not in existing_lower:
        return base
    for suffix in range(2, 1000):
        suffix_str = f" {suffix}"
        candidate = f"{base[: EXCEL_SHEET_NAME_MAX_LEN - len(suffix_str)]}{suffix_str}"
        if candidate.lower() not in existing_lower:
            return candidate
    return "Cleaned Output"


def _autofit_columns(ws: Any, values: list[list[Any]]) -> None:
    if not values:
        return
    col_count = len(values[0])
    for c_idx in range(col_count):
        max_len = 10
        for row in values[:200]:
            cell_len = len(str(row[c_idx])) if row[c_idx] is not None else 0
            if cell_len > max_len:
                max_len = cell_len
        ws.column_dimensions[get_column_letter(c_idx + 1)].width = min(max_len + 3, 45)


def export_cleaned_xlsx(
    cleaned_values: list[list[Any]],
    preferred_sheet_name: str = "Cleaned Data",
    original_xlsx_bytes: bytes | None = None,
) -> bytes:
    """Create a cleaned .xlsx workbook in memory, preserving other worksheets when provided."""
    try:
        validate_tabular_values(cleaned_values)
    except ValueError as exc:
        raise CleanSheetError(
            code="INVALID_CLEANED_DATA",
            message=str(exc),
            status_code=422,
        ) from exc

    wb: Workbook | None = None
    try:
        if original_xlsx_bytes is not None:
            if len(original_xlsx_bytes) > MAX_UPLOAD_BYTES:
                raise CleanSheetError(
                    code="FILE_TOO_LARGE",
                    message="Original workbook exceeds the 10 MB maximum size limit.",
                    status_code=413,
                )
            _validate_xlsx_archive(original_xlsx_bytes)
            wb = load_workbook(io.BytesIO(original_xlsx_bytes), keep_vba=False)
            target_name = _unique_sheet_name(wb.sheetnames, preferred_sheet_name)
            ws = wb.create_sheet(title=target_name)
        else:
            wb = Workbook()
            ws = wb.active
            ws.title = _unique_sheet_name([], preferred_sheet_name)

        for r_idx, row in enumerate(cleaned_values, start=1):
            for c_idx, val in enumerate(row, start=1):
                cell = ws.cell(row=r_idx, column=c_idx, value=val)
                if isinstance(val, str):
                    # Explicitly force literal string storage so untrusted text
                    # beginning with '=', '+', '-', or '@' never becomes an active formula.
                    cell.data_type = "s"
                    if val.startswith(FORMULA_PREFIX_CHARS):
                        cell.number_format = "@"

        _autofit_columns(ws, cleaned_values)

        output = io.BytesIO()
        wb.save(output)
        return output.getvalue()
    finally:
        if wb is not None:
            wb.close()
