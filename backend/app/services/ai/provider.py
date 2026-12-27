"""Backward-compatible wrapper around the modular `providers` package.

Existing imports (`LLMProvider`, `OpenAICompatibleProvider`, `get_llm_provider`)
continue to work unchanged while new code can import directly from
`app.services.ai.providers`.
"""

from __future__ import annotations

from app.core.config import Settings
from app.services.ai.providers.base import LLMProvider, ProviderConfig
from app.services.ai.providers.factory import build_provider_from_settings
from app.services.ai.providers.openai import OpenAIProvider


class OpenAICompatibleProvider(OpenAIProvider):
    """Backward-compatible OpenAI adapter initialized directly from Settings."""

    def __init__(self, settings: Settings) -> None:
        config = ProviderConfig(
            provider="openai",
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            base_url=settings.llm_base_url,
            timeout_seconds=settings.llm_timeout_seconds,
        )
        super().__init__(config)


def get_llm_provider(settings: Settings) -> LLMProvider:
    """Instantiate the configured backend LLM provider from Settings."""
    return build_provider_from_settings(settings)


__all__ = ["LLMProvider", "OpenAICompatibleProvider", "get_llm_provider"]
