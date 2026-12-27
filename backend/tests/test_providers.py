"""Mocked HTTP tests for the modular LLM provider adapters and fence stripping.

Uses httpx.MockTransport so no real API key or network access is ever required.
"""

from __future__ import annotations

import asyncio
import json
import unittest

import httpx

from app.core.exceptions import CleanSheetError
from app.schemas.ai import AIPlanRequest
from app.services.ai.planner import _parse_and_validate_plan, _strip_markdown_fences
from app.services.ai.providers import (
    AnthropicProvider,
    GeminiProvider,
    LocalAIProvider,
    OpenAIProvider,
    ProviderConfig,
    build_provider,
)
from app.services.ai.providers.base import map_http_error, redact_secret

FAKE_KEY = "sk-test-secret-do-not-leak-987654"


def _run(coro):
    return asyncio.run(coro)


class TestProviderFactory(unittest.TestCase):
    def test_factory_selects_expected_adapter(self) -> None:
        self.assertIsInstance(
            build_provider(ProviderConfig(provider="openai", api_key=FAKE_KEY)),
            OpenAIProvider,
        )
        self.assertIsInstance(
            build_provider(ProviderConfig(provider="gemini", api_key=FAKE_KEY)),
            GeminiProvider,
        )
        self.assertIsInstance(
            build_provider(ProviderConfig(provider="anthropic", api_key=FAKE_KEY)),
            AnthropicProvider,
        )
        self.assertIsInstance(
            build_provider(ProviderConfig(provider="local")),
            LocalAIProvider,
        )

    def test_factory_rejects_unknown_provider(self) -> None:
        cfg = ProviderConfig(provider="unknown_vendor")  # type: ignore[arg-type]
        with self.assertRaises(CleanSheetError) as ctx:
            build_provider(cfg)
        self.assertEqual(ctx.exception.code, "AI_UNSUPPORTED_PROVIDER")
        self.assertEqual(ctx.exception.status_code, 400)


class TestKeyRedaction(unittest.TestCase):
    def test_provider_config_repr_hides_api_key(self) -> None:
        cfg = ProviderConfig(provider="openai", api_key=FAKE_KEY)
        self.assertNotIn(FAKE_KEY, repr(cfg))

    def test_error_mapping_and_redaction_never_leak_key(self) -> None:
        leaked = f"Invalid key {FAKE_KEY} supplied"
        self.assertNotIn(FAKE_KEY, redact_secret(leaked, FAKE_KEY))
        self.assertIn("[REDACTED]", redact_secret(leaked, FAKE_KEY))

        response = httpx.Response(401, text=f"Unauthorized: {FAKE_KEY}")
        err = map_http_error(response, "OpenAI", FAKE_KEY)
        self.assertEqual(err.code, "AI_AUTH_ERROR")
        self.assertNotIn(FAKE_KEY, err.message)


class TestOpenAIProvider(unittest.TestCase):
    def test_success_and_auth_header(self) -> None:
        seen_auth: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen_auth.append(request.headers.get("Authorization", ""))
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {"message": {"content": '{"status":"ready","steps":[]}'}}
                    ]
                },
            )

        provider = OpenAIProvider(
            ProviderConfig(provider="openai", api_key=FAKE_KEY),
            transport=httpx.MockTransport(handler),
        )
        result = _run(provider.generate_json("sys", "usr"))
        self.assertEqual(result, '{"status":"ready","steps":[]}')
        self.assertEqual(seen_auth, [f"Bearer {FAKE_KEY}"])

    def test_error_statuses_timeout_and_invalid_body(self) -> None:
        for status, expected_code in [(401, "AI_AUTH_ERROR"), (403, "AI_AUTH_ERROR"), (429, "AI_RATE_LIMIT")]:
            provider = OpenAIProvider(
                ProviderConfig(provider="openai", api_key=FAKE_KEY),
                transport=httpx.MockTransport(lambda _r, s=status: httpx.Response(s, text=f"err {FAKE_KEY}")),
            )
            with self.assertRaises(CleanSheetError) as ctx:
                _run(provider.generate_json("sys", "usr"))
            self.assertEqual(ctx.exception.code, expected_code)
            self.assertNotIn(FAKE_KEY, ctx.exception.message)

        def timeout_handler(_r: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timed out")

        provider_to = OpenAIProvider(
            ProviderConfig(provider="openai", api_key=FAKE_KEY),
            transport=httpx.MockTransport(timeout_handler),
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _run(provider_to.generate_json("sys", "usr"))
        self.assertEqual(ctx.exception.code, "AI_TIMEOUT")

        provider_bad = OpenAIProvider(
            ProviderConfig(provider="openai", api_key=FAKE_KEY),
            transport=httpx.MockTransport(lambda _r: httpx.Response(200, json={"unexpected": True})),
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _run(provider_bad.generate_json("sys", "usr"))
        self.assertEqual(ctx.exception.code, "AI_INVALID_RESPONSE")


class TestGeminiProvider(unittest.TestCase):
    def test_success_uses_header_not_query_param(self) -> None:
        seen_header: list[str] = []
        seen_url: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen_header.append(request.headers.get("x-goog-api-key", ""))
            seen_url.append(str(request.url))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [{"text": '{"status":"ready","steps":[]}'}]
                            }
                        }
                    ]
                },
            )

        provider = GeminiProvider(
            ProviderConfig(provider="gemini", api_key=FAKE_KEY),
            transport=httpx.MockTransport(handler),
        )
        result = _run(provider.generate_json("sys", "usr"))
        self.assertEqual(result, '{"status":"ready","steps":[]}')
        self.assertEqual(seen_header, [FAKE_KEY])
        self.assertEqual(
            seen_url[0],
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
        )
        self.assertNotIn(FAKE_KEY, seen_url[0])

    def test_error_statuses_timeout_and_invalid_body(self) -> None:
        for status, expected_code in [
            (401, "AI_AUTH_ERROR"),
            (403, "AI_AUTH_ERROR"),
            (404, "AI_MODEL_NOT_FOUND"),
            (429, "AI_RATE_LIMIT"),
        ]:
            provider = GeminiProvider(
                ProviderConfig(provider="gemini", api_key=FAKE_KEY),
                transport=httpx.MockTransport(lambda _r, s=status: httpx.Response(s, text=f"err {FAKE_KEY}")),
            )
            with self.assertRaises(CleanSheetError) as ctx:
                _run(provider.generate_json("sys", "usr"))
            self.assertEqual(ctx.exception.code, expected_code)
            self.assertNotIn(FAKE_KEY, ctx.exception.message)
            if status == 404:
                self.assertIn("retired", ctx.exception.message.lower())
                self.assertIn("gemini-3.5-flash-lite", ctx.exception.message)

        def timeout_handler(_r: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timed out")

        provider_to = GeminiProvider(
            ProviderConfig(provider="gemini", api_key=FAKE_KEY),
            transport=httpx.MockTransport(timeout_handler),
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _run(provider_to.generate_json("sys", "usr"))
        self.assertEqual(ctx.exception.code, "AI_TIMEOUT")

        provider_bad = GeminiProvider(
            ProviderConfig(provider="gemini", api_key=FAKE_KEY),
            transport=httpx.MockTransport(lambda _r: httpx.Response(200, text="not-json")),
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _run(provider_bad.generate_json("sys", "usr"))
        self.assertEqual(ctx.exception.code, "AI_INVALID_RESPONSE")


class TestAnthropicProvider(unittest.TestCase):
    def test_success_and_headers(self) -> None:
        seen_headers: dict[str, str] = {}

        def handler(request: httpx.Request) -> httpx.Response:
            seen_headers["x-api-key"] = request.headers.get("x-api-key", "")
            seen_headers["anthropic-version"] = request.headers.get("anthropic-version", "")
            return httpx.Response(
                200,
                json={
                    "content": [
                        {"type": "text", "text": '```json\n{"status":"ready","steps":[]}\n```'}
                    ]
                },
            )

        provider = AnthropicProvider(
            ProviderConfig(provider="anthropic", api_key=FAKE_KEY),
            transport=httpx.MockTransport(handler),
        )
        result = _run(provider.generate_json("sys", "usr"))
        self.assertIn('"status":"ready"', result)
        self.assertEqual(seen_headers["x-api-key"], FAKE_KEY)
        self.assertEqual(seen_headers["anthropic-version"], "2023-06-01")

    def test_error_statuses_timeout_and_invalid_body(self) -> None:
        for status, expected_code in [(401, "AI_AUTH_ERROR"), (403, "AI_AUTH_ERROR"), (429, "AI_RATE_LIMIT")]:
            provider = AnthropicProvider(
                ProviderConfig(provider="anthropic", api_key=FAKE_KEY),
                transport=httpx.MockTransport(lambda _r, s=status: httpx.Response(s, text=f"err {FAKE_KEY}")),
            )
            with self.assertRaises(CleanSheetError) as ctx:
                _run(provider.generate_json("sys", "usr"))
            self.assertEqual(ctx.exception.code, expected_code)
            self.assertNotIn(FAKE_KEY, ctx.exception.message)

        def timeout_handler(_r: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timed out")

        provider_to = AnthropicProvider(
            ProviderConfig(provider="anthropic", api_key=FAKE_KEY),
            transport=httpx.MockTransport(timeout_handler),
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _run(provider_to.generate_json("sys", "usr"))
        self.assertEqual(ctx.exception.code, "AI_TIMEOUT")

        provider_bad = AnthropicProvider(
            ProviderConfig(provider="anthropic", api_key=FAKE_KEY),
            transport=httpx.MockTransport(lambda _r: httpx.Response(200, json={"content": []})),
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _run(provider_bad.generate_json("sys", "usr"))
        self.assertEqual(ctx.exception.code, "AI_EMPTY_RESPONSE")


class TestLocalAIProviderAndFenceStripping(unittest.TestCase):
    def test_local_ai_requires_no_api_key(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            self.assertIsNone(request.headers.get("Authorization"))
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": '{"status":"ready","steps":[]}'}}]},
            )

        provider = LocalAIProvider(
            ProviderConfig(provider="local"),
            transport=httpx.MockTransport(handler),
        )
        result = _run(provider.generate_json("sys", "usr"))
        self.assertEqual(result, '{"status":"ready","steps":[]}')

    def test_markdown_fence_stripping_keeps_strict_validation(self) -> None:
        fenced_valid = (
            "```json\n"
            + json.dumps(
                {
                    "status": "ready",
                    "summary": "Trim spaces",
                    "steps": [
                        {
                            "operation": "trim_whitespace",
                            "target_columns": ["City"],
                            "params": {},
                            "explanation": "Trim City",
                            "reason": "User asked",
                        }
                    ],
                }
            )
            + "\n```"
        )
        self.assertTrue(_strip_markdown_fences(fenced_valid).startswith("{"))

        req = AIPlanRequest(
            prompt="Trim City",
            headers=["Name", "City"],
            sample_rows=[["Alice", " Jaipur "]],
            row_count=1,
            column_count=2,
            has_header=True,
            privacy_consent=True,
        )
        provider = OpenAIProvider(ProviderConfig(provider="openai", api_key=FAKE_KEY))
        parsed = _parse_and_validate_plan(fenced_valid, req, provider)
        self.assertEqual(parsed.status, "ready")
        self.assertEqual(parsed.steps[0].operation, "trim_whitespace")

        # Fenced disallowed operation must still be rejected
        fenced_bad = (
            "```json\n"
            + json.dumps(
                {
                    "status": "ready",
                    "summary": "Bad",
                    "steps": [
                        {
                            "operation": "run_shell",
                            "target_columns": [],
                            "params": {},
                            "explanation": "x",
                            "reason": "y",
                        }
                    ],
                }
            )
            + "\n```"
        )
        with self.assertRaises(CleanSheetError) as ctx:
            _parse_and_validate_plan(fenced_bad, req, provider)
        self.assertEqual(ctx.exception.code, "AI_UNSUPPORTED_OPERATION")


if __name__ == "__main__":
    unittest.main()
