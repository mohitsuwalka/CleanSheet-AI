"""Tests for lightweight in-memory API rate limiting on AI endpoints."""

import json
import unittest

from fastapi.testclient import TestClient

from app.api.v1.endpoints.ai import get_provider
from app.core.config import Settings, get_settings
from app.core.rate_limit import rate_limiter
from app.main import app


class FakeProvider:
    @property
    def provider_name(self) -> str:
        return "openai"

    @property
    def model_name(self) -> str:
        return "gpt-4o-mini"

    async def generate_json(self, system_prompt: str, user_prompt: str) -> str:
        _ = (system_prompt, user_prompt)
        return json.dumps(
            {
                "status": "ready",
                "summary": "Trim spaces",
                "steps": [
                    {
                        "operation": "trim_whitespace",
                        "target_columns": ["City"],
                        "params": {},
                        "explanation": "Trim City",
                        "reason": "Test",
                    }
                ],
            }
        )


class TestAIRateLimiting(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def setUp(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides[get_provider] = lambda: FakeProvider()

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        rate_limiter.reset()

    def _plan_payload(self) -> dict:
        return {
            "prompt": "Trim spaces in City",
            "headers": ["Name", "City"],
            "sample_rows": [["Alice", " Jaipur "]],
            "row_count": 1,
            "column_count": 2,
            "has_header": True,
            "privacy_consent": True,
        }

    def test_ai_test_allows_limit_then_returns_429_with_retry_after(self) -> None:
        fake_key = "sk-rate-limit-secret-12345"
        headers = {"X-AI-Provider": "openai", "X-AI-API-Key": fake_key}

        for i in range(10):
            res = self.client.post("/api/v1/ai/test", headers=headers)
            self.assertEqual(res.status_code, 200, f"Request {i + 1} should succeed")

        blocked = self.client.post("/api/v1/ai/test", headers=headers)
        self.assertEqual(blocked.status_code, 429)
        self.assertEqual(blocked.json()["code"], "RATE_LIMIT_EXCEEDED")
        self.assertNotIn(fake_key, blocked.text)
        retry_after = blocked.headers.get("retry-after")
        self.assertIsNotNone(retry_after)
        self.assertGreaterEqual(int(retry_after), 1)

    def test_ai_test_and_ai_plan_have_independent_limits(self) -> None:
        # Exhaust /api/v1/ai/test
        for _ in range(10):
            res = self.client.post("/api/v1/ai/test")
            self.assertEqual(res.status_code, 200)
        self.assertEqual(self.client.post("/api/v1/ai/test").status_code, 429)

        # /api/v1/ai/plan must still allow 10 requests independently
        for i in range(10):
            res = self.client.post("/api/v1/ai/plan", json=self._plan_payload())
            self.assertEqual(res.status_code, 200, f"Plan request {i + 1} should succeed")
        self.assertEqual(
            self.client.post("/api/v1/ai/plan", json=self._plan_payload()).status_code,
            429,
        )

    def test_spoofed_x_forwarded_for_ignored_by_default(self) -> None:
        app.dependency_overrides[get_settings] = lambda: Settings(
            trust_proxy_headers=False,
            ai_test_rate_limit_per_minute=2,
        )
        r1 = self.client.post("/api/v1/ai/test", headers={"X-Forwarded-For": "1.1.1.1"})
        r2 = self.client.post("/api/v1/ai/test", headers={"X-Forwarded-For": "2.2.2.2"})
        r3 = self.client.post("/api/v1/ai/test", headers={"X-Forwarded-For": "3.3.3.3"})
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r3.status_code, 429)

    def test_trusted_proxy_headers_uses_forwarded_ip_when_enabled(self) -> None:
        app.dependency_overrides[get_settings] = lambda: Settings(
            trust_proxy_headers=True,
            ai_test_rate_limit_per_minute=1,
        )
        r1 = self.client.post("/api/v1/ai/test", headers={"X-Forwarded-For": "10.0.0.1"})
        r2 = self.client.post("/api/v1/ai/test", headers={"X-Forwarded-For": "10.0.0.2"})
        r3 = self.client.post("/api/v1/ai/test", headers={"X-Forwarded-For": "10.0.0.1"})
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r3.status_code, 429)


if __name__ == "__main__":
    unittest.main()
