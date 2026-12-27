"""Shared contracts, configuration, and safe error handling for LLM providers.

Security rules:
- API keys are marked repr=False so credentials never appear in tracebacks or logs.
- Raw provider error bodies and authorization headers are never logged or returned.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Protocol

import httpx

from app.core.exceptions import CleanSheetError

ProviderId = Literal["openai", "gemini", "anthropic", "local"]

DEFAULT_MODELS: dict[ProviderId, str] = {
    "openai": "gpt-4o-mini",
    "gemini": "gemini-3.5-flash-lite",
    "anthropic": "claude-3-5-haiku-latest",
    "local": "llama3.2",
}

DEFAULT_BASE_URLS: dict[ProviderId, str] = {
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
    "anthropic": "https://api.anthropic.com/v1",
    "local": "http://127.0.0.1:11434/v1",
}

PROVIDER_CATALOG: tuple[dict[str, object], ...] = (
    {
        "id": "openai",
        "name": "OpenAI",
        "default_model": "gpt-4o-mini",
        "suggested_models": ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
        "requires_api_key": True,
        "status": "available",
        "billing_note": "Requires an OpenAI Platform API key (ChatGPT Plus/Pro subscriptions do not include API access).",
    },
    {
        "id": "gemini",
        "name": "Google Gemini",
        "default_model": "gemini-3.5-flash-lite",
        "suggested_models": ["gemini-3.5-flash-lite", "gemini-3.6-flash"],
        "requires_api_key": True,
        "status": "available",
        "billing_note": "Requires a Google AI Studio / Gemini API key.",
    },
    {
        "id": "anthropic",
        "name": "Anthropic Claude",
        "default_model": "claude-3-5-haiku-latest",
        "suggested_models": ["claude-3-5-haiku-latest", "claude-3-5-sonnet-latest"],
        "requires_api_key": True,
        "status": "available",
        "billing_note": "Requires an Anthropic Console API key (Claude Pro subscriptions do not include API access).",
    },
    {
        "id": "local",
        "name": "Local AI (Ollama / LM Studio)",
        "default_model": "llama3.2",
        "suggested_models": ["llama3.2", "mistral", "qwen2.5"],
        "requires_api_key": False,
        "status": "coming_soon",
        "billing_note": "Runs on your own machine with no cloud API key required (future release).",
    },
)


class LLMProvider(Protocol):
    """Protocol implemented by all AI planner providers and test mocks."""

    @property
    def provider_name(self) -> str: ...

    @property
    def model_name(self) -> str: ...

    async def generate_json(self, system_prompt: str, user_prompt: str) -> str: ...


@dataclass(frozen=True)
class ProviderConfig:
    """Per-request or server-default LLM provider configuration.

    `api_key` uses `repr=False` to prevent accidental exposure in logs or tracebacks.
    """

    provider: ProviderId = "openai"
    api_key: str = field(default="", repr=False)
    model: str = ""
    base_url: str = ""
    timeout_seconds: float = 30.0

    def resolved_model(self) -> str:
        return self.model.strip() or DEFAULT_MODELS[self.provider]

    def resolved_base_url(self) -> str:
        return (self.base_url.strip() or DEFAULT_BASE_URLS[self.provider]).rstrip("/")


def redact_secret(text: str, secret: str) -> str:
    """Defensively scrub a secret value from any error message string."""
    cleaned_secret = secret.strip()
    if not cleaned_secret:
        return text
    return text.replace(cleaned_secret, "[REDACTED]")


def ensure_api_key(api_key: str, provider_label: str) -> str:
    """Validate that a cloud provider API key is present before making a request."""
    key = api_key.strip()
    if not key:
        raise CleanSheetError(
            code="AI_NOT_CONFIGURED",
            message=(
                f"{provider_label} API key is not configured. "
                "Provide a valid API key to use AI planning."
            ),
            status_code=503,
        )
    return key


def map_http_error(
    response: httpx.Response,
    provider_label: str,
    api_key: str = "",
    model: str = "",
) -> CleanSheetError:
    """Translate HTTP error status codes into safe, non-leaking CleanSheetError instances."""
    status = response.status_code
    if status in (401, 403):
        msg = f"{provider_label} rejected the provided API credentials."
        return CleanSheetError(
            code="AI_AUTH_ERROR",
            message=redact_secret(msg, api_key),
            status_code=502,
        )
    if status == 404:
        model_label = f" '{model}'" if model.strip() else ""
        msg = (
            f"The requested {provider_label} model{model_label} was not found or has been "
            "retired (HTTP 404). Please select a currently supported model and try again."
        )
        return CleanSheetError(
            code="AI_MODEL_NOT_FOUND",
            message=redact_secret(msg, api_key),
            status_code=502,
        )
    if status == 429:
        msg = f"{provider_label} rate limit was exceeded. Please wait and try again."
        return CleanSheetError(
            code="AI_RATE_LIMIT",
            message=redact_secret(msg, api_key),
            status_code=429,
        )
    msg = f"{provider_label} returned an error (HTTP {status})."
    return CleanSheetError(
        code="AI_PROVIDER_ERROR",
        message=redact_secret(msg, api_key),
        status_code=502,
    )


def map_request_exception(
    exc: Exception,
    provider_label: str,
    api_key: str = "",
) -> CleanSheetError:
    """Translate httpx transport exceptions into safe CleanSheetError instances."""
    if isinstance(exc, httpx.TimeoutException):
        return CleanSheetError(
            code="AI_TIMEOUT",
            message=redact_secret(
                f"The {provider_label} request timed out. Please try again.",
                api_key,
            ),
            status_code=504,
        )
    return CleanSheetError(
        code="AI_NETWORK_ERROR",
        message=redact_secret(
            f"Unable to reach {provider_label}. Check network connectivity and provider settings.",
            api_key,
        ),
        status_code=502,
    )
