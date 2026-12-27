"""Automated tests for Phase 2 BYOK backend endpoints and security guarantees."""

import json
import unittest

from fastapi.testclient import TestClient

from app.api.v1.endpoints.ai import get_provider
from app.core.config import Settings, get_settings
from app.core.exceptions import CleanSheetError
from app.core.rate_limit import rate_limiter
from app.main import app

FAKE_KEY = "sk-byok-secret-never-leak-123456"


class MockBYOKProvider:
    def __init__(self, provider: str = "openai", model: str = "gpt-4o-mini", response: str = '{"ok": true}', error: Exception | None = None) -> None:
        self._provider = provider
        self._model = model
        self._response = response
        self._error = error

    @property
    def provider_name(self) -> str:
        return self._provider

    @property
    def model_name(self) -> str:
        return self._model

    async def generate_json(self, system_prompt: str, user_prompt: str) -> str:
        _ = (system_prompt, user_prompt)
        if self._error is not None:
            raise self._error
        return self._response


class TestBYOKAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        rate_limiter.reset()

    def _plan_payload(self, consent: bool = True) -> dict:
        return {
            "prompt": "Trim spaces in City",
            "headers": ["Name", "City"],
            "sample_rows": [["Alice", " Jaipur "]],
            "row_count": 1,
            "column_count": 2,
            "has_header": True,
            "privacy_consent": consent,
        }

    def test_provider_catalog_returns_all_four_without_secrets(self) -> None:
        res = self.client.get("/api/v1/ai/providers")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        ids = [p["id"] for p in body["providers"]]
        self.assertEqual(ids, ["openai", "gemini", "anthropic", "local"])
        self.assertFalse(body["server_fallback_enabled"])
        gemini_entry = next(p for p in body["providers"] if p["id"] == "gemini")
        self.assertEqual(gemini_entry["default_model"], "gemini-3.5-flash-lite")
        self.assertNotIn("gemini-2.0-flash", gemini_entry["suggested_models"])
        for item in body["providers"]:
            self.assertNotIn("api_key", item)
            self.assertIn("requires_api_key", item)

    def test_ai_test_success(self) -> None:
        app.dependency_overrides[get_provider] = lambda: MockBYOKProvider(
            provider="gemini", model="gemini-3.5-flash-lite"
        )
        res = self.client.post(
            "/api/v1/ai/test",
            headers={
                "X-AI-Provider": "gemini",
                "X-AI-Model": "gemini-3.5-flash-lite",
                "X-AI-API-Key": FAKE_KEY,
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["provider"], "gemini")
        self.assertEqual(body["model"], "gemini-3.5-flash-lite")
        self.assertNotIn(FAKE_KEY, json.dumps(body))

    def test_ai_test_invalid_key_redacted(self) -> None:
        err = CleanSheetError(
            code="AI_AUTH_ERROR",
            message="OpenAI rejected the provided API credentials.",
            status_code=502,
        )
        app.dependency_overrides[get_provider] = lambda: MockBYOKProvider(error=err)
        res = self.client.post(
            "/api/v1/ai/test",
            headers={"X-AI-Provider": "openai", "X-AI-API-Key": FAKE_KEY},
        )
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["code"], "AI_AUTH_ERROR")
        self.assertNotIn(FAKE_KEY, res.text)

    def test_unsupported_provider_rejected(self) -> None:
        res = self.client.post(
            "/api/v1/ai/test",
            headers={"X-AI-Provider": "mystery_ai", "X-AI-API-Key": FAKE_KEY},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "AI_UNSUPPORTED_PROVIDER")
        self.assertNotIn(FAKE_KEY, res.text)

    def test_invalid_model_header_rejected(self) -> None:
        res = self.client.post(
            "/api/v1/ai/test",
            headers={
                "X-AI-Provider": "openai",
                "X-AI-Model": "bad model; rm -rf /",
                "X-AI-API-Key": FAKE_KEY,
            },
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "AI_INVALID_MODEL")

    def test_missing_credentials_returns_503_even_if_env_key_set(self) -> None:
        # Even when server env has a key, fallback is disabled by default!
        settings_with_key = Settings(
            llm_api_key="sk-server-env-key-999",
            allow_server_ai_fallback=False,
        )
        app.dependency_overrides[get_settings] = lambda: settings_with_key

        res = self.client.post("/api/v1/ai/plan", json=self._plan_payload())
        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.json()["code"], "AI_NOT_CONFIGURED")
        self.assertNotIn("sk-server-env-key-999", res.text)

    def test_missing_api_key_header_for_cloud_provider_returns_503(self) -> None:
        res = self.client.post(
            "/api/v1/ai/test",
            headers={"X-AI-Provider": "anthropic"},
        )
        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.json()["code"], "AI_NOT_CONFIGURED")

    def test_local_ai_allowed_without_api_key_header(self) -> None:
        # Verify real get_provider dependency accepts local without X-AI-API-Key
        from app.api.v1.endpoints.ai import get_provider as real_get_provider

        provider = real_get_provider(
            x_ai_provider="local",
            x_ai_model="llama3.2",
            x_ai_api_key=None,
            settings=Settings(allow_server_ai_fallback=False),
        )
        self.assertEqual(provider.provider_name, "local")
        self.assertEqual(provider.model_name, "llama3.2")

    def test_byok_plan_success_and_privacy_consent_enforced(self) -> None:
        plan_json = json.dumps(
            {
                "status": "ready",
                "summary": "Trim City column.",
                "steps": [
                    {
                        "operation": "trim_whitespace",
                        "target_columns": ["City"],
                        "params": {},
                        "explanation": "Trim spaces in City.",
                        "reason": "Requested by user.",
                    }
                ],
            }
        )
        app.dependency_overrides[get_provider] = lambda: MockBYOKProvider(
            provider="anthropic",
            model="claude-3-5-haiku-latest",
            response=plan_json,
        )

        # Consent false -> 400
        denied = self.client.post(
            "/api/v1/ai/plan",
            headers={"X-AI-Provider": "anthropic", "X-AI-API-Key": FAKE_KEY},
            json=self._plan_payload(consent=False),
        )
        self.assertEqual(denied.status_code, 400)
        self.assertEqual(denied.json()["code"], "PRIVACY_CONSENT_REQUIRED")

        # Consent true -> 200
        ok = self.client.post(
            "/api/v1/ai/plan",
            headers={"X-AI-Provider": "anthropic", "X-AI-API-Key": FAKE_KEY},
            json=self._plan_payload(consent=True),
        )
        self.assertEqual(ok.status_code, 200)
        data = ok.json()
        self.assertEqual(data["status"], "ready")
        self.assertEqual(data["provider"], "anthropic")
        self.assertNotIn(FAKE_KEY, json.dumps(data))

    def test_cors_preflight_allows_byok_headers(self) -> None:
        res = self.client.options(
            "/api/v1/ai/test",
            headers={
                "Origin": "https://localhost:3000",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "X-AI-Provider,X-AI-Model,X-AI-API-Key",
            },
        )
        self.assertEqual(res.status_code, 200)
        allow_headers = res.headers.get("access-control-allow-headers", "").lower()
        self.assertIn("x-ai-provider", allow_headers)
        self.assertIn("x-ai-model", allow_headers)
        self.assertIn("x-ai-api-key", allow_headers)


if __name__ == "__main__":
    unittest.main()
