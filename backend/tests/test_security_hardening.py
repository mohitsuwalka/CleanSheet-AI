"""Security hardening tests for request size limits and catch-all 500 error handling."""

import unittest

from fastapi.testclient import TestClient

from app.main import app, create_app
from app.schemas.limits import MAX_COLUMNS, MAX_ROWS, MAX_TOTAL_CELLS


class TestRequestSizeLimits(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def _endpoints_and_base_payloads(self) -> list[tuple[str, dict]]:
        return [
            ("/api/v1/analyze", {}),
            ("/api/v1/clean/preview", {"operation": "trim_whitespace"}),
            (
                "/api/v1/clean/pipeline/preview",
                {
                    "steps": [
                        {
                            "step_id": "step-1",
                            "operation": "trim_whitespace",
                            "column_indices": None,
                            "params": {},
                        }
                    ]
                },
            ),
        ]

    def test_oversized_rows_rejected_with_422(self) -> None:
        oversized_rows = [["x"] for _ in range(MAX_ROWS + 1)]
        for url, extra in self._endpoints_and_base_payloads():
            res = self.client.post(url, json={**extra, "values": oversized_rows})
            self.assertEqual(res.status_code, 422, f"{url} should reject > {MAX_ROWS} rows")
            self.assertIn("rows", res.text.lower())

    def test_oversized_columns_rejected_with_422(self) -> None:
        oversized_cols = [["x" for _ in range(MAX_COLUMNS + 1)]]
        for url, extra in self._endpoints_and_base_payloads():
            res = self.client.post(url, json={**extra, "values": oversized_cols})
            self.assertEqual(res.status_code, 422, f"{url} should reject > {MAX_COLUMNS} columns")
            self.assertIn("columns", res.text.lower())

    def test_oversized_total_cells_rejected_with_422(self) -> None:
        # 2,000 rows x 60 cols = 120,000 cells (exceeds 100,000 cell cap while under row/col caps)
        rows = 2_000
        cols = 60
        self.assertLessEqual(rows, MAX_ROWS)
        self.assertLessEqual(cols, MAX_COLUMNS)
        self.assertGreater(rows * cols, MAX_TOTAL_CELLS)

        oversized_cells = [[1 for _ in range(cols)] for _ in range(rows)]
        for url, extra in self._endpoints_and_base_payloads():
            res = self.client.post(url, json={**extra, "values": oversized_cells})
            self.assertEqual(res.status_code, 422, f"{url} should reject > {MAX_TOTAL_CELLS} cells")
            self.assertIn("cells", res.text.lower())

    def test_malformed_payloads_rejected_with_422(self) -> None:
        malformed_cases = [
            [],
            [[]],
            [["a", "b"], ["c"]],
            ["not-a-row"],
        ]
        for url, extra in self._endpoints_and_base_payloads():
            for bad_values in malformed_cases:
                res = self.client.post(url, json={**extra, "values": bad_values})
                self.assertEqual(res.status_code, 422, f"{url} should reject {bad_values}")


class TestGlobalExceptionHandler(unittest.TestCase):
    def test_unexpected_exception_returns_generic_500_without_leaks(self) -> None:
        test_app = create_app()
        fake_secret = "sk-should-never-appear-in-500-response"
        sensitive_cell = "CONFIDENTIAL_SSN_123-45-6789"

        @test_app.get("/_test_boom")
        async def boom() -> None:
            raise RuntimeError(f"Crash with {fake_secret} and {sensitive_cell}")

        client = TestClient(test_app, raise_server_exceptions=False)
        res = client.get(
            "/_test_boom",
            headers={"X-AI-API-Key": fake_secret},
        )
        self.assertEqual(res.status_code, 500)
        self.assertEqual(
            res.json(),
            {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected server error occurred.",
            },
        )
        self.assertNotIn(fake_secret, res.text)
        self.assertNotIn(sensitive_cell, res.text)
        self.assertNotIn("Traceback", res.text)
        self.assertNotIn("RuntimeError", res.text)


if __name__ == "__main__":
    unittest.main()
