"""Tests for the deterministic manual cleaning preview engine and /api/v1/clean/preview."""

import unittest

from fastapi.testclient import TestClient

from app.main import app


class TestManualCleaningPreview(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_trim_whitespace_preserves_internal_spaces_and_numbers(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C3",
            "operation": "trim_whitespace",
            "values": [
                ["Name", "Note", "Count"],
                ["  Alice   Smith  ", "ok", 5],
                ["Bob", "  hi there  ", 10],
            ],
        }
        res = self.client.post("/api/v1/clean/preview", json=payload)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertEqual(data["changed_cell_count"], 2)
        self.assertEqual(data["cleaned_values"][1][0], "Alice   Smith")
        self.assertEqual(data["cleaned_values"][2][1], "hi there")
        self.assertEqual(data["cleaned_values"][1][2], 5)
        # Original input returned unmodified
        self.assertEqual(data["original_values"][1][0], "  Alice   Smith  ")

    def test_remove_duplicates_keeps_first_and_preserves_header(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C5",
            "operation": "remove_duplicates",
            "values": [
                ["Name", "City", "Score"],
                ["Alice", "Delhi", 90],
                ["Bob", "Mumbai", 85],
                ["Alice ", "Delhi", 90],
                ["Alice", "Delhi", 90],
            ],
        }
        res = self.client.post("/api/v1/clean/preview", json=payload)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertTrue(data["has_header"])
        self.assertEqual(data["removed_row_count"], 2)
        self.assertEqual(data["removed_row_numbers"], [4, 5])
        self.assertEqual(len(data["cleaned_values"]), 3)
        self.assertEqual(data["cleaned_values"][0], ["Name", "City", "Score"])
        self.assertEqual(data["cleaned_values"][1], ["Alice", "Delhi", 90])

    def test_find_replace_exact_and_contains(self) -> None:
        base_values = [
            ["City", "Label"],
            ["NYC", "NYC Office"],
            ["nyc", "East nyc"],
            ["Delhi", "Delhi Office"],
        ]

        exact_res = self.client.post(
            "/api/v1/clean/preview",
            json={
                "source_address": "Sheet1!A1:B4",
                "operation": "find_replace",
                "values": base_values,
                "params": {
                    "search_value": "NYC",
                    "replacement_value": "New York",
                    "match_mode": "exact",
                    "case_sensitive": False,
                },
            },
        )
        self.assertEqual(exact_res.status_code, 200)
        exact_data = exact_res.json()
        self.assertEqual(exact_data["changed_cell_count"], 2)
        self.assertEqual(exact_data["cleaned_values"][1][0], "New York")
        self.assertEqual(exact_data["cleaned_values"][2][0], "New York")
        self.assertEqual(exact_data["cleaned_values"][1][1], "NYC Office")

        contains_res = self.client.post(
            "/api/v1/clean/preview",
            json={
                "source_address": "Sheet1!A1:B4",
                "operation": "find_replace",
                "values": base_values,
                "params": {
                    "search_value": "nyc",
                    "replacement_value": "New York",
                    "match_mode": "contains",
                    "case_sensitive": False,
                },
            },
        )
        self.assertEqual(contains_res.status_code, 200)
        contains_data = contains_res.json()
        self.assertEqual(contains_data["changed_cell_count"], 4)
        self.assertEqual(contains_data["cleaned_values"][1][1], "New York Office")
        self.assertEqual(contains_data["cleaned_values"][2][1], "East New York")

    def test_change_case_all_modes_and_column_scope(self) -> None:
        base_values = [
            ["Name", "Status"],
            ["alice smith", "active"],
            ["BOB JONES", "PENDING"],
        ]
        expected = {
            "upper": ("ALICE SMITH", "active"),
            "lower": ("alice smith", "active"),
            "title": ("Alice Smith", "active"),
        }
        for mode, (name_exp, status_exp) in expected.items():
            res = self.client.post(
                "/api/v1/clean/preview",
                json={
                    "source_address": "Sheet1!A1:B3",
                    "operation": "change_case",
                    "values": base_values,
                    "column_indices": [0],
                    "params": {"case_mode": mode},
                },
            )
            self.assertEqual(res.status_code, 200)
            data = res.json()
            self.assertEqual(data["cleaned_values"][1][0], name_exp)
            self.assertEqual(data["cleaned_values"][1][1], status_exp)

    def test_fill_missing_values_with_column_scope(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C3",
            "operation": "fill_missing",
            "column_indices": [1],
            "values": [
                ["Name", "Status", "Note"],
                ["Alice", "", ""],
                ["Bob", "   ", None],
            ],
            "params": {"fill_value": "Unknown"},
        }
        res = self.client.post("/api/v1/clean/preview", json=payload)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertEqual(data["changed_cell_count"], 2)
        self.assertEqual(data["cleaned_values"][1][1], "Unknown")
        self.assertEqual(data["cleaned_values"][2][1], "Unknown")
        # Column 2 (Note) was not targeted and remains empty
        self.assertEqual(data["cleaned_values"][1][2], "")
        self.assertIsNone(data["cleaned_values"][2][2])

    def test_formula_warning_included(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:B3",
            "operation": "trim_whitespace",
            "values": [
                ["Name", "Total"],
                ["  Alice  ", 100],
                ["Bob", 200],
            ],
            "formulas": [
                ["Name", "Total"],
                ["  Alice  ", "=SUM(C2:D2)"],
                ["Bob", 200],
            ],
        }
        res = self.client.post("/api/v1/clean/preview", json=payload)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertTrue(data["contains_formulas"])
        self.assertEqual(data["formula_cell_count"], 1)
        self.assertTrue(any("formula" in w.lower() for w in data["warnings"]))

    def test_malformed_and_invalid_requests(self) -> None:
        # Unsupported operation -> 422
        res_op = self.client.post(
            "/api/v1/clean/preview",
            json={"operation": "eval_python", "values": [["a"]]},
        )
        self.assertEqual(res_op.status_code, 422)

        # Empty values -> 422
        res_empty = self.client.post(
            "/api/v1/clean/preview",
            json={"operation": "trim_whitespace", "values": []},
        )
        self.assertEqual(res_empty.status_code, 422)

        # Missing search_value -> 400
        res_search = self.client.post(
            "/api/v1/clean/preview",
            json={
                "operation": "find_replace",
                "values": [["Name"], ["Alice"]],
                "params": {"search_value": ""},
            },
        )
        self.assertEqual(res_search.status_code, 400)

        # Missing fill_value -> 400
        res_fill = self.client.post(
            "/api/v1/clean/preview",
            json={
                "operation": "fill_missing",
                "values": [["Name"], [""]],
                "params": {},
            },
        )
        self.assertEqual(res_fill.status_code, 400)

        # Invalid column index -> 400
        res_col = self.client.post(
            "/api/v1/clean/preview",
            json={
                "operation": "trim_whitespace",
                "values": [["Name"], ["Alice"]],
                "column_indices": [5],
            },
        )
        self.assertEqual(res_col.status_code, 400)

        # Invalid case mode -> 400
        res_case = self.client.post(
            "/api/v1/clean/preview",
            json={
                "operation": "change_case",
                "values": [["Name"], ["Alice"]],
                "params": {"case_mode": "spongebob"},
            },
        )
        self.assertEqual(res_case.status_code, 400)


if __name__ == "__main__":
    unittest.main()
