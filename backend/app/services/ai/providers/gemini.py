"""Google Gemini REST API provider adapter.

Security rule:
- Always authenticates via the `x-goog-api-key` HTTP header.
- NEVER passes the API key as a URL query parameter (`?key=...`).
"""

from __future__ import annotations

import httpx

from app.core.exceptions import CleanSheetError
from app.services.ai.providers.base import (
    ProviderConfig,
    ensure_api_key,
    map_http_error,
    map_request_exception,
)


class GeminiProvider:
    """HTTP adapter for Google Gemini generateContent REST API returning JSON."""

    def __init__(
        self,
        config: ProviderConfig,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = config.api_key.strip()
        self._provider = "gemini"
        self._model = config.resolved_model()
        self._base_url = config.resolved_base_url()
        self._timeout = config.timeout_seconds
        self._transport = transport

    @property
    def provider_name(self) -> str:
        return self._provider

    @property
    def model_name(self) -> str:
        return self._model

    async def generate_json(self, system_prompt: str, user_prompt: str) -> str:
        api_key = ensure_api_key(self._api_key, "Google Gemini")
        url = f"{self._base_url}/models/{self._model}:generateContent"
        headers = {
            "x-goog-api-key": api_key,
            "Content-Type": "application/json",
        }
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": 0.0,
                "responseMimeType": "application/json",
            },
        }

        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
            ) as client:
                response = await client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise map_request_exception(exc, "Google Gemini", api_key) from exc

        if response.status_code >= 400:
            raise map_http_error(response, "Google Gemini", api_key, model=self._model)

        try:
            data = response.json()
            parts = data["candidates"][0]["content"]["parts"]
            content = "".join(
                part.get("text", "") for part in parts if isinstance(part, dict)
            )
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise CleanSheetError(
                code="AI_INVALID_RESPONSE",
                message="Google Gemini returned an unexpected response format.",
                status_code=502,
            ) from exc

        if not isinstance(content, str) or not content.strip():
            raise CleanSheetError(
                code="AI_EMPTY_RESPONSE",
                message="Google Gemini returned an empty response.",
                status_code=502,
            )

        return content
