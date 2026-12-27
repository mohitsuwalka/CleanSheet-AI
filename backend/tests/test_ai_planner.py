"""Automated tests for AI planning and multi-step pipeline preview (mocked provider)."""

import json
import unittest

from fastapi.testclient import TestClient

from app.api.v1.endpoints.ai import get_provider
from app.core.config import Settings
from app.core.exceptions import CleanSheetError
from app.core.rate_limit import rate_limiter
from app.main import app
from app.services.ai.provider import OpenAICompatibleProvider


class MockLLMProvider:
    """Deterministic fake LLM provider for offline automated testing."""

    def __init__(self, response_text: str = "", error: Exception | None = None) -> None:
        self._response_text = response_text
        self._error = error

    @property
    def provider_name(self) -> str:
        return "mock-openai"

    @property
    def model_name(self) -> str:
        return "mock-model"

    async def generate_json(self, _system_prompt: str, _user_prompt: str) -> str:
        if self._error is not None:
            raise self._error
        return self._response_text


class TestAIPlannerAndPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        rate_limiter.reset()

    def _base_plan_request(self, prompt: str = "Trim spaces in City", consent: bool = True) -> dict:
        return {
            "prompt": prompt,
            "headers": ["Name", "City", "Email"],
            "sample_rows": [["  Alice  ", "jaipur", ""]],
            "row_count": 4,
            "column_count": 3,
            "has_header": True,
            "privacy_consent": consent,
        }

    def test_ai_status_never_exposes_api_key(self) -> None:
        res = self.client.get("/api/v1/ai/status")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertIn("configured", body)
        self.assertIn("provider", body)
        self.assertIn("model", body)
        self.assertNotIn("api_key", body)
        self.assertNotIn("llm_api_key", body)

    def test_privacy_consent_required(self) -> None:
        mock = MockLLMProvider(response_text="{}")
        app.dependency_overrides[get_provider] = lambda: mock

        res = self.client.post(
            "/api/v1/ai/plan",
            json=self._base_plan_request(consent=False),
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "PRIVACY_CONSENT_REQUIRED")

    def test_valid_single_operation_plan(self) -> None:
        plan_json = json.dumps(
            {
                "status": "ready",
                "summary": "Trim whitespace in City column.",
                "steps": [
                    {
                        "operation": "trim_whitespace",
                        "target_columns": ["City"],
                        "params": {},
                        "explanation": "Removes leading and trailing spaces from City.",
                        "reason": "User requested trimming spaces in City.",
                        "warnings": [],
                        "assumptions": [],
                    }
                ],
                "warnings": [],
                "clarification_questions": [],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(plan_json)

        res = self.client.post("/api/v1/ai/plan", json=self._base_plan_request())
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "ready")
        self.assertEqual(len(data["steps"]), 1)
        self.assertEqual(data["steps"][0]["operation"], "trim_whitespace")
        self.assertEqual(data["steps"][0]["column_indices"], [1])

    def test_valid_multi_operation_plan(self) -> None:
        plan_json = json.dumps(
            {
                "status": "ready",
                "summary": "Trim, deduplicate, title-case City, and fill missing Email.",
                "steps": [
                    {
                        "operation": "trim_whitespace",
                        "target_columns": [],
                        "params": {},
                        "explanation": "Trim whitespace across all text columns.",
                        "reason": "Ensures clean matching before deduplication.",
                    },
                    {
                        "operation": "remove_duplicates",
                        "target_columns": [],
                        "params": {},
                        "explanation": "Remove exact duplicate rows.",
                        "reason": "User asked to remove duplicates.",
                    },
                    {
                        "operation": "change_case",
                        "target_columns": ["City"],
                        "params": {"case_mode": "title"},
                        "explanation": "Convert City values to Title Case.",
                        "reason": "Standardize city names.",
                    },
                    {
                        "operation": "fill_missing",
                        "target_columns": ["Email"],
                        "params": {"fill_value": "Not Provided"},
                        "explanation": "Fill blank Email cells.",
                        "reason": "User asked to fill missing emails.",
                    },
                ],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(plan_json)

        res = self.client.post(
            "/api/v1/ai/plan",
            json=self._base_plan_request("Remove duplicates, trim spaces, title case City, fill missing emails with Not Provided"),
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["steps"]), 4)
        self.assertEqual([s["operation"] for s in data["steps"]], [
            "trim_whitespace",
            "remove_duplicates",
            "change_case",
            "fill_missing",
        ])

    def test_disallowed_operation_rejected(self) -> None:
        bad_plan = json.dumps(
            {
                "status": "ready",
                "summary": "Run arbitrary script.",
                "steps": [
                    {
                        "operation": "execute_python",
                        "target_columns": [],
                        "params": {"code": "import os"},
                        "explanation": "Unsafe",
                        "reason": "Unsafe",
                    }
                ],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(bad_plan)

        res = self.client.post("/api/v1/ai/plan", json=self._base_plan_request())
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["code"], "AI_UNSUPPORTED_OPERATION")

    def test_unknown_column_rejected(self) -> None:
        bad_col_plan = json.dumps(
            {
                "status": "ready",
                "summary": "Change case of missing column.",
                "steps": [
                    {
                        "operation": "change_case",
                        "target_columns": ["NonExistentCol"],
                        "params": {"case_mode": "upper"},
                        "explanation": "Convert case.",
                        "reason": "Test.",
                    }
                ],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(bad_col_plan)

        res = self.client.post("/api/v1/ai/plan", json=self._base_plan_request())
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["code"], "AI_UNKNOWN_COLUMN")

    def test_malformed_json_rejected(self) -> None:
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider("not-valid-json{{{")

        res = self.client.post("/api/v1/ai/plan", json=self._base_plan_request())
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["code"], "AI_MALFORMED_JSON")

    def test_unsupported_request_handled_safely(self) -> None:
        plan_json = json.dumps(
            {
                "status": "unsupported",
                "summary": "Creating charts is not supported in this version.",
                "steps": [],
                "warnings": ["Only declarative data-cleaning operations are supported."],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(plan_json)

        res = self.client.post(
            "/api/v1/ai/plan",
            json=self._base_plan_request("Build a pivot chart of revenue"),
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "unsupported")
        self.assertEqual(data["steps"], [])

    def test_ambiguous_request_asks_clarification(self) -> None:
        plan_json = json.dumps(
            {
                "status": "clarification_needed",
                "summary": "Need replacement value for missing emails.",
                "steps": [],
                "clarification_questions": ["What value should replace missing Email cells?"],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(plan_json)

        res = self.client.post(
            "/api/v1/ai/plan",
            json=self._base_plan_request("Fix the blank emails"),
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "clarification_needed")
        self.assertEqual(len(data["clarification_questions"]), 1)

    def test_missing_api_credentials_returns_503(self) -> None:
        unconfigured = Settings(llm_api_key="")
        app.dependency_overrides[get_provider] = lambda: OpenAICompatibleProvider(unconfigured)

        res = self.client.post("/api/v1/ai/plan", json=self._base_plan_request())
        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.json()["code"], "AI_NOT_CONFIGURED")

    def test_provider_timeout_handled(self) -> None:
        timeout_err = CleanSheetError(
            code="AI_TIMEOUT",
            message="The AI provider request timed out. Please try again.",
            status_code=504,
        )
        app.dependency_overrides[get_provider] = lambda: MockLLMProvider(error=timeout_err)

        res = self.client.post("/api/v1/ai/plan", json=self._base_plan_request())
        self.assertEqual(res.status_code, 504)
        self.assertEqual(res.json()["code"], "AI_TIMEOUT")

    def test_multi_step_pipeline_preview_and_formula_warning(self) -> None:
        payload = {
            "source_address": "Sheet1!A1:C5",
            "values": [
                ["Name", "City", "Email"],
                ["  alice smith  ", "jaipur", ""],
                ["alice smith", "jaipur", ""],
                ["Bob", "delhi", "bob@example.com"],
                ["Carol", "JAIPUR", "carol@example.com"],
            ],
            "formulas": [
                ["Name", "City", "Email"],
                ["  alice smith  ", "jaipur", "=IF(1=1,\"\",\"\")"],
                ["alice smith", "jaipur", ""],
                ["Bob", "delhi", "bob@example.com"],
                ["Carol", "JAIPUR", "carol@example.com"],
            ],
            "steps": [
                {"step_id": "step-1", "operation": "trim_whitespace", "column_indices": None, "params": {}},
                {"step_id": "step-2", "operation": "remove_duplicates", "column_indices": None, "params": {}},
                {"step_id": "step-3", "operation": "change_case", "column_indices": [1], "params": {"case_mode": "title"}},
                {"step_id": "step-4", "operation": "fill_missing", "column_indices": [2], "params": {"fill_value": "Not Provided"}},
            ],
        }
        res = self.client.post("/api/v1/clean/pipeline/preview", json=payload)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertEqual(data["removed_row_count"], 1)
        self.assertTrue(data["contains_formulas"])
        self.assertEqual(data["formula_cell_count"], 1)
        self.assertEqual(len(data["cleaned_values"]), 4)
        self.assertEqual(data["cleaned_values"][0], ["Name", "City", "Email"])
        self.assertEqual(data["cleaned_values"][1], ["alice smith", "Jaipur", "Not Provided"])
        self.assertEqual(data["cleaned_values"][2], ["Bob", "Delhi", "bob@example.com"])
        self.assertEqual(data["cleaned_values"][3], ["Carol", "Jaipur", "carol@example.com"])
        self.assertTrue(any("formula" in w.lower() for w in data["warnings"]))


if __name__ == "__main__":
    unittest.main()
