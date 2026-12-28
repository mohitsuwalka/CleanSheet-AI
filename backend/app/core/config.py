from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    app_name: str = "CleanSheet AI API"
    app_version: str = "0.1.0"
    app_env: str = "development"
    debug: bool = False

    host: str = "127.0.0.1"
    port: int = 8000

    cors_origins: str = "http://localhost:3000,https://localhost:3000,http://127.0.0.1:3000"

    # Backend-only LLM configuration (never sent to frontend)
    # Server-side .env fallback is DISABLED by default for BYOK security.
    allow_server_ai_fallback: bool = False
    llm_provider: str = "openai"
    llm_api_key: str = ""
    llm_model: str = "gpt-4o-mini"
    llm_base_url: str = "https://api.openai.com/v1"
    llm_timeout_seconds: float = 30.0

    # In-memory API rate limiting (single backend instance only; resets on restart).
    ai_test_rate_limit_per_minute: int = 10
    ai_plan_rate_limit_per_minute: int = 10
    file_parse_rate_limit_per_minute: int = 20
    file_export_rate_limit_per_minute: int = 20
    rate_limit_window_seconds: int = 60
    trust_proxy_headers: bool = False

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        if self.is_production and "*" in origins:
            raise ValueError("Wildcard '*' CORS_ORIGINS is not allowed in production.")
        return origins

    @property
    def ai_configured(self) -> bool:
        return bool(self.llm_api_key.strip())


@lru_cache
def get_settings() -> Settings:
    return Settings()
