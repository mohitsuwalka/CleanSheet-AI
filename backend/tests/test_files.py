"""Tests for secure .xlsx / .csv file upload parsing and .xlsx export."""

import asyncio
import io
import json
import struct
import unittest
import zipfile

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.core.rate_limit import rate_limiter
from app.main import FileUploadBodyLimitMiddleware, app
from app.services.file_io import MAX_UNCOMPRESSED_ZIP_BYTES, MAX_UPLOAD_BYTES


def _build_xlsx_bytes(sheets: dict[str, list[list[object]]]) -> bytes:
    wb = Workbook()
    first = True
    for name, rows in sheets.items():
        ws = wb.active if first else wb.create_sheet(title=name)
        ws.title = name
        first = False
        for r_idx, row in enumerate(rows, start=1):
            for c_idx, val in enumerate(row, start=1):
                ws.cell(row=r_idx, column=c_idx, value=val)
    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


class TestFileUploadAndExport(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def setUp(self) -> None:
        rate_limiter.reset()

    def tearDown(self) -> None:
        rate_limiter.reset()

    def test_valid_multisheet_xlsx_upload_and_formula_detection(self) -> None:
        xlsx = _build_xlsx_bytes(
            {
                "Customers": [
                    ["Name", "City", "Score"],
                    ["  Alice  ", "jaipur", 10],
                    ["Bob", "Delhi", "=C2*2"],
                ],
                "EmptySheet": [],
            }
        )
        res = self.client.post(
            "/api/v1/files/parse",
            files={
                "file": (
                    "sample.xlsx",
                    xlsx,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["file_name"], "sample.xlsx")
        self.assertEqual(body["file_type"], "xlsx")
        self.assertEqual(body["sheet_names"], ["Customers", "EmptySheet"])

        customers = body["sheets"][0]
        self.assertEqual(customers["row_count"], 3)
        self.assertEqual(customers["column_count"], 3)
        self.assertTrue(customers["contains_formulas"])
        self.assertEqual(customers["formula_cell_count"], 1)

        empty = body["sheets"][1]
        self.assertTrue(empty["is_empty"])

    def test_valid_csv_upload_with_bom_and_ragged_rows(self) -> None:
        csv_bytes = "\ufeffName,City\nAlice,Jaipur\nBob\n".encode("utf-8")
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("customers.csv", csv_bytes, "text/csv")},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["file_type"], "csv")
        sheet = body["sheets"][0]
        self.assertEqual(sheet["row_count"], 3)
        self.assertEqual(sheet["column_count"], 2)
        self.assertEqual(sheet["values"][0], ["Name", "City"])
        self.assertEqual(sheet["values"][2], ["Bob", ""])

    def test_path_traversal_filename_sanitized(self) -> None:
        csv_bytes = b"Name,City\nAlice,Jaipur\n"
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("../../etc/passwd/data.csv", csv_bytes, "text/csv")},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["file_name"], "data.csv")

    def test_unsupported_extensions_rejected(self) -> None:
        for name in ("macro.xlsm", "script.exe", "notes.txt"):
            res = self.client.post(
                "/api/v1/files/parse",
                files={"file": (name, b"dummy content", "application/octet-stream")},
            )
            self.assertEqual(res.status_code, 400, f"Expected 400 for {name}")
            self.assertEqual(res.json()["code"], "UNSUPPORTED_FILE_TYPE")

    def test_fake_xlsx_bad_magic_bytes_rejected(self) -> None:
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("fake.xlsx", b"not a zip file", "application/octet-stream")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "INVALID_XLSX_FILE")

    def test_xlsx_with_vba_macros_rejected(self) -> None:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("xl/vbaProject.bin", b"fake macro binary")
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("disguised.xlsx", buf.getvalue(), "application/octet-stream")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "MACROS_NOT_ALLOWED")

    def test_xlsx_with_zip_slip_rejected(self) -> None:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("../../evil.txt", b"escape")
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("evil.xlsx", buf.getvalue(), "application/octet-stream")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "UNSAFE_ARCHIVE")

    def test_binary_disguised_as_csv_rejected(self) -> None:
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("bad.csv", b"hello\x00world", "text/csv")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "INVALID_CSV_FILE")

    def test_empty_file_rejected(self) -> None:
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("empty.csv", b"", "text/csv")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "EMPTY_FILE")

    def test_oversized_file_rejected_with_413(self) -> None:
        big = b"a" * (MAX_UPLOAD_BYTES + 1)
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("huge.csv", big, "text/csv")},
        )
        self.assertEqual(res.status_code, 413)
        self.assertEqual(res.json()["code"], "FILE_TOO_LARGE")

    def test_export_preserves_other_worksheets_and_never_overwrites_original(self) -> None:
        original_xlsx = _build_xlsx_bytes(
            {
                "Original": [["Name", "City"], ["  Alice  ", "jaipur"]],
                "Reference": [["Code", "Label"], ["JP", "Jaipur"]],
            }
        )
        cleaned = [["Name", "City"], ["Alice", "Jaipur"]]

        res = self.client.post(
            "/api/v1/files/export",
            data={
                "cleaned_values_json": json.dumps(cleaned),
                "sheet_name": "Cleaned Data",
                "original_filename": "customers.xlsx",
            },
            files={
                "original_file": (
                    "customers.xlsx",
                    original_xlsx,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("customers_cleaned.xlsx", res.headers.get("content-disposition", ""))

        wb = load_workbook(io.BytesIO(res.content))
        try:
            self.assertEqual(wb.sheetnames, ["Original", "Reference", "Cleaned Data"])
            # Original sheet remains untouched
            self.assertEqual(wb["Original"]["A2"].value, "  Alice  ")
            # Reference sheet preserved
            self.assertEqual(wb["Reference"]["B2"].value, "Jaipur")
            # Cleaned Data sheet contains approved values
            self.assertEqual(wb["Cleaned Data"]["A2"].value, "Alice")
            self.assertEqual(wb["Cleaned Data"]["B2"].value, "Jaipur")
        finally:
            wb.close()

    def test_formula_injection_exported_as_literal_strings(self) -> None:
        payload_rows = [
            ["FormulaLikeText", "Value"],
            ['=HYPERLINK("https://evil.example","Click")', "=1+1"],
            ["+SUM(A1:A2)", "@SUM(A1:A2)"],
        ]
        res = self.client.post(
            "/api/v1/files/export",
            data={
                "cleaned_values_json": json.dumps(payload_rows),
                "sheet_name": "Cleaned Data",
                "original_filename": "untrusted.csv",
            },
        )
        self.assertEqual(res.status_code, 200)

        wb = load_workbook(io.BytesIO(res.content), data_only=False)
        try:
            ws = wb["Cleaned Data"]
            for ref, expected_text in [
                ("A2", '=HYPERLINK("https://evil.example","Click")'),
                ("B2", "=1+1"),
                ("A3", "+SUM(A1:A2)"),
                ("B3", "@SUM(A1:A2)"),
            ]:
                cell = ws[ref]
                self.assertEqual(cell.data_type, "s", f"{ref} must be stored as string, not formula")
                self.assertEqual(cell.value, expected_text)
        finally:
            wb.close()

    def test_zip_actual_decompressed_size_exceeding_limit_rejected(self) -> None:
        # 51 MB of zeros compresses to only ~50 KB in ZIP
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("xl/big.xml", b"\x00" * (MAX_UNCOMPRESSED_ZIP_BYTES + 1024 * 1024))
        raw = buf.getvalue()
        self.assertLess(len(raw), MAX_UPLOAD_BYTES)

        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("bomb.xlsx", raw, "application/octet-stream")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "XLSX_TOO_LARGE")

    def test_zip_encrypted_entry_rejected(self) -> None:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("xl/workbook.xml", b"<workbook/>")
        # Set general-purpose bit 0 (encrypted flag) in both local header and central dir
        data = bytearray(buf.getvalue())
        local_flags = struct.unpack_from("<H", data, 6)[0]
        struct.pack_into("<H", data, 6, local_flags | 0x1)

        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("encrypted.xlsx", bytes(data), "application/octet-stream")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn(res.json()["code"], {"ENCRYPTED_XLSX", "INVALID_XLSX_FILE"})

    def test_corrupted_zip_rejected(self) -> None:
        corrupt = b"PK\x03\x04" + b"\xff" * 64
        res = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("corrupt.xlsx", corrupt, "application/octet-stream")},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "INVALID_XLSX_FILE")

    def test_asgi_body_limit_blocks_chunked_request_without_content_length(self) -> None:
        sent_messages: list[dict] = []
        chunks = [b"a" * (6 * 1024 * 1024), b"b" * (6 * 1024 * 1024)]
        idx = 0

        async def dummy_app(scope, receive, send):
            while True:
                msg = await receive()
                if not msg.get("more_body", False):
                    break

        async def fake_receive():
            nonlocal idx
            body = chunks[idx]
            idx += 1
            return {"type": "http.request", "body": body, "more_body": idx < len(chunks)}

        async def fake_send(message):
            sent_messages.append(message)

        middleware = FileUploadBodyLimitMiddleware(dummy_app)
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/files/parse",
            "headers": [],  # NO Content-Length header
        }
        asyncio.run(middleware(scope, fake_receive, fake_send))
        self.assertGreaterEqual(len(sent_messages), 2)
        self.assertEqual(sent_messages[0]["status"], 413)
        payload = json.loads(sent_messages[1]["body"].decode("utf-8"))
        self.assertEqual(payload["code"], "REQUEST_TOO_LARGE")

    def test_file_parse_and_export_have_independent_rate_limits(self) -> None:
        csv_bytes = b"Name,City\nAlice,Jaipur\n"
        for i in range(20):
            res = self.client.post(
                "/api/v1/files/parse",
                files={"file": ("ok.csv", csv_bytes, "text/csv")},
            )
            self.assertEqual(res.status_code, 200, f"Parse request {i + 1} failed")
        blocked_parse = self.client.post(
            "/api/v1/files/parse",
            files={"file": ("ok.csv", csv_bytes, "text/csv")},
        )
        self.assertEqual(blocked_parse.status_code, 429)
        self.assertEqual(blocked_parse.json()["code"], "RATE_LIMIT_EXCEEDED")
        self.assertIsNotNone(blocked_parse.headers.get("retry-after"))

        # Export bucket must remain independently available for 20 requests
        cleaned = [["Name", "City"], ["Alice", "Jaipur"]]
        for i in range(20):
            res = self.client.post(
                "/api/v1/files/export",
                data={"cleaned_values_json": json.dumps(cleaned)},
            )
            self.assertEqual(res.status_code, 200, f"Export request {i + 1} failed")
        blocked_export = self.client.post(
            "/api/v1/files/export",
            data={"cleaned_values_json": json.dumps(cleaned)},
        )
        self.assertEqual(blocked_export.status_code, 429)
        self.assertIsNotNone(blocked_export.headers.get("retry-after"))


if __name__ == "__main__":
    unittest.main()
