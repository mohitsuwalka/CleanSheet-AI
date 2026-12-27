from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Header

from app.core.config import Settings, get_settings
from app.core.exceptions import CleanSheetError
from app.core.rate_limit import rate_limit_ai_plan, rate_limit_ai_test
from app.schemas.ai import (
    AIPlanRequest,
    AIPlanResponse,
    AIProvidersResponse,
    AIStatusResponse,
    AITestConnectionResponse,
    PipelinePreviewRequest,
    PipelinePreviewResponse,
    ProviderCatalogItem,
)
from app.services.ai.planner import generate_cleaning_plan
from app.services.ai.providers.base import (
    LLMProvider,
    PROVIDER_CATALOG,
    ProviderConfig,
    ProviderId,
)
from app.services.ai.providers.factory import SUPPORTED_PROVIDERS, build_provider
from app.services.cleaning_engine.pipeline import preview_pipeline

router = APIRouter()

MODEL_NAME_REGEX = re.compile(r"^[A-Za-z0-9._:/\-]{1,128}$")
MAX_API_KEY_LENGTH = 512

PRIVACY_NOTICE = (
    "Only column headers, row/column counts, up to 5 truncated sample rows, and your "
    "prompt are sent to the configured AI provider after your explicit consent."
)


def _validate_provider_header(raw_provider: str | None) -> ProviderId:
    if raw_provider is None or not raw_provider.strip():
        raise CleanSheetError(
            code="AI_PROVIDER_REQUIRED",
            message=(
                "Missing X-AI-Provider header. Select a provider "
                "(openai, gemini, anthropic, or local) and provide credentials."
            ),
            status_code=400,
        )
    provider_id = raw_provider.strip().lower()
    if provider_id not in SUPPORTED_PROVIDERS:
        raise CleanSheetError(
            code="AI_UNSUPPORTED_PROVIDER",
            message=(
                f"Unsupported AI provider '{provider_id}'. "
                "Expected one of: openai, gemini, anthropic, local."
            ),
            status_code=400,
        )
    return provider_id  # type: ignore[return-value]


def _validate_model_header(raw_model: str | None) -> str:
    if raw_model is None or not raw_model.strip():
        return ""
    model = raw_model.strip()
    if not MODEL_NAME_REGEX.match(model):
        raise CleanSheetError(
            code="AI_INVALID_MODEL",
            message="Invalid X-AI-Model header format.",
            status_code=400,
        )
    return model


def _validate_api_key_header(
    raw_key: str | None,
    provider_id: ProviderId,
) -> str:
    if provider_id == "local":
        return ""
    if raw_key is None or not raw_key.strip():
        raise CleanSheetError(
            code="AI_NOT_CONFIGURED",
            message=(
                f"Missing X-AI-API-Key header for provider '{provider_id}'. "
                "Enter your API key to connect."
            ),
            status_code=503,
        )
    key = raw_key.strip()
    if len(key) > MAX_API_KEY_LENGTH:
        raise CleanSheetError(
            code="AI_INVALID_API_KEY",
            message="API key header exceeds maximum allowed length.",
            status_code=400,
        )
    return key


def get_provider(
    x_ai_provider: str | None = Header(default=None, alias="X-AI-Provider"),
    x_ai_model: str | None = Header(default=None, alias="X-AI-Model"),
    x_ai_api_key: str | None = Header(default=None, alias="X-AI-API-Key"),
    settings: Settings = Depends(get_settings),
) -> LLMProvider:
    """Build a per-request LLMProvider from BYOK headers (never persisted or logged).

    Server-side `.env` fallback is DISABLED by default and only used when
    `ALLOW_SERVER_AI_FALLBACK=true` is explicitly configured on the server.
    """
    has_byok_header = any(
        val is not None and val.strip() != ""
        for val in (x_ai_provider, x_ai_model, x_ai_api_key)
    )

    if has_byok_header:
        provider_id = _validate_provider_header(x_ai_provider)
        model = _validate_model_header(x_ai_model)
        api_key = _validate_api_key_header(x_ai_api_key, provider_id)
        config = ProviderConfig(
            provider=provider_id,
            api_key=api_key,
            model=model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
        return build_provider(config)

    if settings.allow_server_ai_fallback and settings.ai_configured:
        raw_server_provider = (settings.llm_provider or "openai").strip().lower()
        server_provider: ProviderId = (
            raw_server_provider if raw_server_provider in SUPPORTED_PROVIDERS else "openai"  # type: ignore[assignment]
        )
        config = ProviderConfig(
            provider=server_provider,
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            base_url=settings.llm_base_url,
            timeout_seconds=settings.llm_timeout_seconds,
        )
        return build_provider(config)

    raise CleanSheetError(
        code="AI_NOT_CONFIGURED",
        message=(
            "No AI provider credentials provided. Supply X-AI-Provider and X-AI-API-Key "
            "headers (Connect Your Own AI) to use AI planning."
        ),
        status_code=503,
    )


@router.get(
    "/ai/providers",
    response_model=AIProvidersResponse,
    summary="List supported AI providers and public metadata (no secrets)",
)
async def list_ai_providers(
    settings: Settings = Depends(get_settings),
) -> AIProvidersResponse:
    providers = [ProviderCatalogItem(**item) for item in PROVIDER_CATALOG]  # type: ignore[arg-type]
    return AIProvidersResponse(
        providers=providers,
        server_fallback_enabled=settings.allow_server_ai_fallback,
        privacy_notice=PRIVACY_NOTICE,
    )


@router.get(
    "/ai/status",
    response_model=AIStatusResponse,
    summary="Check AI configuration status (never exposes secrets)",
)
async def get_ai_status(settings: Settings = Depends(get_settings)) -> AIStatusResponse:
    fallback_ready = settings.allow_server_ai_fallback and settings.ai_configured
    return AIStatusResponse(
        configured=fallback_ready,
        provider=settings.llm_provider,
        model=settings.llm_model,
        message=(
            f"Server fallback enabled for {settings.llm_provider} ({settings.llm_model})."
            if fallback_ready
            else "BYOK mode active. Connect your own API key (OpenAI, Gemini, or Claude) to use AI planning."
        ),
        privacy_notice=PRIVACY_NOTICE,
        byok_supported=True,
        server_fallback_enabled=settings.allow_server_ai_fallback,
    )


@router.post(
    "/ai/test",
    response_model=AITestConnectionResponse,
    summary="Test per-request BYOK AI provider credentials without persisting them",
)
async def test_ai_connection(
    _limit: None = Depends(rate_limit_ai_test),
    provider: LLMProvider = Depends(get_provider),
) -> AITestConnectionResponse:
    # Minimal, low-token JSON ping to confirm provider authentication & reachability.
    await provider.generate_json(
        system_prompt='Return strictly valid JSON: {"ok": true}',
        user_prompt="ping",
    )
    return AITestConnectionResponse(
        ok=True,
        provider=provider.provider_name,
        model=provider.model_name,
        message=f"Successfully connected to {provider.provider_name} ({provider.model_name}).",
    )


@router.post(
    "/ai/plan",
    response_model=AIPlanResponse,
    summary="Convert a natural-language prompt into validated declarative cleaning steps",
)
async def create_ai_plan(
    payload: AIPlanRequest,
    _limit: None = Depends(rate_limit_ai_plan),
    provider: LLMProvider = Depends(get_provider),
) -> AIPlanResponse:
    return await generate_cleaning_plan(payload, provider)


@router.post(
    "/clean/pipeline/preview",
    response_model=PipelinePreviewResponse,
    summary="Preview multiple accepted cleaning steps sequentially",
)
async def create_pipeline_preview(
    payload: PipelinePreviewRequest,
) -> PipelinePreviewResponse:
    return preview_pipeline(payload)
