"""Anthropic Claude Messages API provider adapter."""

from __future__ import annotations

import httpx

from app.core.exceptions import CleanSheetError
from app.services.ai.providers.base import (
    ProviderConfig,
    ensure_api_key,
    map_http_error,
    map_request_exception,
)

ANTHROPIC_VERSION = "2023-06-01"


class AnthropicProvider:
    """HTTP adapter for Anthropic Messages API returning structured JSON text."""

    def __init__(
        self,
        config: ProviderConfig,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = config.api_key.strip()
        self._provider = "anthropic"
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
        api_key = ensure_api_key(self._api_key, "Anthropic Claude")
        url = f"{self._base_url}/messages"
        headers = {
            "x-api-key": api_key,
            "anthropic-version": ANTHROPIC_VERSION,
            "Content-Type": "application/json",
        }
        payload = {
            "model": self._model,
            "max_tokens": 1024,
            "temperature": 0.0,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_prompt}],
        }

        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
            ) as client:
                response = await client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise map_request_exception(exc, "Anthropic Claude", api_key) from exc

        if response.status_code >= 400:
            raise map_http_error(response, "Anthropic Claude", api_key)

        try:
            data = response.json()
            blocks = data["content"]
            content = "".join(
                block.get("text", "")
                for block in blocks
                if isinstance(block, dict) and block.get("type") == "text"
            )
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise CleanSheetError(
                code="AI_INVALID_RESPONSE",
                message="Anthropic Claude returned an unexpected response format.",
                status_code=502,
            ) from exc

        if not isinstance(content, str) or not content.strip():
            raise CleanSheetError(
                code="AI_EMPTY_RESPONSE",
                message="Anthropic Claude returned an empty response.",
                status_code=502,
            )

        return content
