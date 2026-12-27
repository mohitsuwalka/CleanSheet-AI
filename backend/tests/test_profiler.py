"""Tests for the deterministic data quality profiler and /api/v1/analyze endpoint."""

import unittest

from fastapi.testclient import TestClient

from app.main import app


class TestDataQualityProfiler(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_clean_dataset_scores_100(self) -> None:
        payload = {
            "sheet_name": "Customers",
            "source_address": "Customers!A1:D4",
            "values": [
                ["Name", "Email", "Age", "Status"],
                ["Alice Smith", "alice@example.com", 31, "Active"],
                ["Bob Jones", "bob@example.com", 28, "Pending"],
                ["Carol Lee", "carol@example.com", 35, "Active"],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["score"], 100.0)
        self.assertEqual(data["grade"], "Excellent")
        self.assertEqual(data["total_findings_count"], 0)
        self.assertTrue(data["summary"]["has_header"])
        self.assertEqual(data["summary"]["data_rows"], 3)
        self.assertEqual(data["summary"]["total_columns"], 4)
        self.assertEqual(data["summary"]["total_cells_analyzed"], 12)

    def test_duplicate_row_detection(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C4",
            "values": [
                ["Name", "City", "Score"],
                ["Alice", "Delhi", 90],
                ["Bob", "Mumbai", 85],
                ["Alice ", "Delhi", 90],  # duplicate after trimming whitespace
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["summary"]["duplicate_rows"], 1)
        dup_findings = [f for f in data["findings"] if f["issue_type"] == "duplicate_row"]
        self.assertEqual(len(dup_findings), 1)
        self.assertEqual(dup_findings[0]["row_number"], 4)
        self.assertEqual(dup_findings[0]["severity"], "error")

    def test_missing_and_whitespace_only_detection(self) -> None:
        payload = {
            "source_address": "Sheet1!B2:D5",
            "values": [
                ["Name", "Role", "Salary"],
                ["Alice", "", 50000],
                ["Bob", "   ", None],
                ["Carol", "Engineer", 75000],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["summary"]["empty_columns"], 0)
        self.assertEqual(data["summary"]["missing_cells"], 3)
        self.assertEqual(data["summary"]["whitespace_issues"], 0)
        locations = {f["location"] for f in data["findings"] if f["issue_type"] == "missing_value"}
        self.assertEqual(locations, {"C3", "C4", "D4"})

    def test_email_validation(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:B5",
            "values": [
                ["Name", "Email"],
                ["Alice", "alice@example.com"],
                ["Bob", "bob-at-example.com"],
                ["Carol", "carol@@example.com"],
                ["Dan", "dan@domain..com"],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["summary"]["invalid_emails"], 3)
        bad_refs = {f["location"] for f in data["findings"] if f["issue_type"] == "invalid_email"}
        self.assertEqual(bad_refs, {"B3", "B4", "B5"})

    def test_whitespace_detection(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:B3",
            "values": [
                ["Name", "City"],
                ["  Alice", "Jaipur"],
                ["Bob", "Delhi  "],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["summary"]["whitespace_issues"], 2)
        ws_refs = {f["location"] for f in data["findings"] if f["issue_type"] == "whitespace"}
        self.assertEqual(ws_refs, {"A2", "B3"})

    def test_empty_rows_and_columns_not_double_counted(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C5",
            "values": [
                ["Name", "Unused", "Score"],
                ["Alice", "", 95],
                ["", "", ""],
                ["Bob", None, 80],
                ["   ", "", ""],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["summary"]["empty_rows"], 2)
        self.assertEqual(data["summary"]["empty_columns"], 1)
        # Empty cells inside empty rows/columns should not be double-counted as missing_cells
        self.assertEqual(data["summary"]["missing_cells"], 0)

    def test_data_type_warnings_and_numeric_as_text(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C6",
            "values": [
                ["Item", "Quantity", "Code"],
                ["Pen", 10, "00123"],
                ["Book", 5, "00456"],
                ["Bag", 2, "00789"],
                ["Box", "N/A", "00999"],
                ["Lamp", "25", "01000"],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        # Numeric as text: "25" + five leading-zero codes
        self.assertEqual(data["summary"]["numeric_as_text"], 6)
        # Type mismatch in Quantity: "N/A" (text) vs 10, 5, 2 (number)
        mismatch = [f for f in data["findings"] if f["issue_type"] == "inconsistent_type"]
        self.assertEqual(len(mismatch), 1)
        self.assertEqual(mismatch[0]["location"], "B5")
        self.assertEqual(mismatch[0]["severity"], "warning")

    def test_inconsistent_text_casing(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:B5",
            "values": [
                ["Name", "Status"],
                ["Alice", "Active"],
                ["Bob", "Active"],
                ["Carol", "active"],
                ["Dan", "ACTIVE"],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["summary"]["inconsistent_casing"], 2)
        casing_refs = {
            f["location"] for f in data["findings"] if f["issue_type"] == "inconsistent_casing"
        }
        self.assertEqual(casing_refs, {"B4", "B5"})

    def test_no_header_dataset(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:B2",
            "values": [
                [10, 20],
                [30, 40],
            ],
        }
        response = self.client.post("/api/v1/analyze", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertFalse(data["summary"]["has_header"])
        self.assertEqual(data["summary"]["headers"], ["Column 1", "Column 2"])
        self.assertEqual(data["summary"]["data_rows"], 2)
        self.assertEqual(data["score"], 100.0)

    def test_malformed_inputs_rejected(self) -> None:
        bad_payloads = [
            {"values": []},  # empty dataset
            {"values": [["a", "b"], ["only-one"]]},  # jagged rows
            {"values": [[]]},  # zero columns
            {"values": "not-a-list"},  # wrong type
        ]
        for payload in bad_payloads:
            response = self.client.post("/api/v1/analyze", json=payload)
            self.assertEqual(response.status_code, 422, f"Expected 422 for {payload}")


if __name__ == "__main__":
    unittest.main()
