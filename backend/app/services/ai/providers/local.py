"""Local AI adapter foundation for future Ollama / LM Studio integration.

Uses an OpenAI-compatible local Chat Completions endpoint without requiring a
cloud API key. Intended for future Local AI mode.
"""

from __future__ import annotations

import httpx

from app.core.exceptions import CleanSheetError
from app.services.ai.providers.base import (
    ProviderConfig,
    map_http_error,
    map_request_exception,
)


class LocalAIProvider:
    """Adapter for local OpenAI-compatible servers (e.g., Ollama, LM Studio)."""

    def __init__(
        self,
        config: ProviderConfig,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._provider = "local"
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
        url = f"{self._base_url}/chat/completions"
        headers = {"Content-Type": "application/json"}
        payload = {
            "model": self._model,
            "temperature": 0.0,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }

        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
            ) as client:
                response = await client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise map_request_exception(exc, "Local AI") from exc

        if response.status_code >= 400:
            raise map_http_error(response, "Local AI")

        try:
            data = response.json()
            content = data["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise CleanSheetError(
                code="AI_INVALID_RESPONSE",
                message="Local AI returned an unexpected response format.",
                status_code=502,
            ) from exc

        if not isinstance(content, str) or not content.strip():
            raise CleanSheetError(
                code="AI_EMPTY_RESPONSE",
                message="Local AI returned an empty response.",
                status_code=502,
            )

        return content
