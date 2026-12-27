"""Provider factory for selecting the right LLM adapter cleanly."""

from __future__ import annotations

import httpx

from app.core.config import Settings
from app.core.exceptions import CleanSheetError
from app.services.ai.providers.anthropic import AnthropicProvider
from app.services.ai.providers.base import (
    LLMProvider,
    ProviderConfig,
    ProviderId,
)
from app.services.ai.providers.gemini import GeminiProvider
from app.services.ai.providers.local import LocalAIProvider
from app.services.ai.providers.openai import OpenAIProvider

SUPPORTED_PROVIDERS: frozenset[str] = frozenset(
    {"openai", "gemini", "anthropic", "local"}
)


def build_provider(
    config: ProviderConfig,
    transport: httpx.AsyncBaseTransport | None = None,
) -> LLMProvider:
    """Instantiate the matching LLMProvider adapter for a ProviderConfig."""
    provider_id = str(config.provider).strip().lower()
    if provider_id not in SUPPORTED_PROVIDERS:
        raise CleanSheetError(
            code="AI_UNSUPPORTED_PROVIDER",
            message=(
                f"Unsupported AI provider '{provider_id}'. "
                "Expected one of: openai, gemini, anthropic, local."
            ),
            status_code=400,
        )

    if provider_id == "openai":
        return OpenAIProvider(config, transport=transport)
    if provider_id == "gemini":
        return GeminiProvider(config, transport=transport)
    if provider_id == "anthropic":
        return AnthropicProvider(config, transport=transport)
    return LocalAIProvider(config, transport=transport)


def build_provider_from_settings(settings: Settings) -> LLMProvider:
    """Build a provider instance from backend Settings (backward-compatible default)."""
    raw_provider = (settings.llm_provider or "openai").strip().lower()
    provider_id: ProviderId = raw_provider if raw_provider in SUPPORTED_PROVIDERS else "openai"  # type: ignore[assignment]
    config = ProviderConfig(
        provider=provider_id,
        api_key=settings.llm_api_key,
        model=settings.llm_model,
        base_url=settings.llm_base_url,
        timeout_seconds=settings.llm_timeout_seconds,
    )
    return build_provider(config)
