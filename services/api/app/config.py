"""Application settings. All secrets come from the environment; nothing is hardcoded."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]
API_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(REPO_ROOT / ".env"),), env_file_encoding="utf-8", extra="ignore"
    )

    env: str = Field(default="dev", alias="APP_ENV")
    database_url: str = Field(default=f"sqlite:///{REPO_ROOT / 'var' / 'civicverse.db'}", alias="DATABASE_URL")
    upload_dir: str = Field(default=str(REPO_ROOT / "var" / "uploads"), alias="UPLOAD_DIR")
    fixtures_dir: str = Field(default=str(REPO_ROOT / "fixtures"), alias="FIXTURES_DIR")
    public_app_origin: str = Field(default="http://localhost:5175", alias="PUBLIC_APP_ORIGIN")
    extra_allowed_origins: str = Field(default="http://127.0.0.1:5175", alias="EXTRA_ALLOWED_ORIGINS")
    cookie_secure: bool = Field(default=False, alias="COOKIE_SECURE")
    session_ttl_hours: int = Field(default=12, alias="SESSION_TTL_HOURS")
    demo_mode: bool = Field(default=True, alias="DEMO_MODE")
    default_town: str = Field(default="st-jacobs", alias="DEFAULT_TOWN")

    # AI provider (OpenAI-compatible). Key is backend-only.
    ai_mode: str = Field(default="disabled", alias="AI_MODE")  # live | demo | disabled
    ai_base_url: str = Field(default="", alias="AI_BASE_URL")
    ai_api_key: str = Field(default="", alias="AI_API_KEY", repr=False)
    ai_model: str = Field(default="", alias="AI_MODEL")
    ai_max_tokens: int = Field(default=1800, alias="AI_MAX_TOKENS")
    ai_timeout_seconds: float = Field(default=40.0, alias="AI_TIMEOUT_SECONDS")
    ai_max_requests_per_session: int = Field(default=25, alias="AI_MAX_REQUESTS_PER_SESSION")
    ai_max_concurrent: int = Field(default=2, alias="AI_MAX_CONCURRENT")
    # Interactive calls (concierge, category suggestion) use a short timeout and no retries.
    ai_interactive_timeout_seconds: float = Field(default=12.0, alias="AI_INTERACTIVE_TIMEOUT_SECONDS")
    # Optional fallback OpenAI-compatible provider, tried once when the primary fails.
    ai_fallback_base_url: str = Field(default="", alias="AI_FALLBACK_BASE_URL")
    ai_fallback_api_key: str = Field(default="", alias="AI_FALLBACK_API_KEY", repr=False)
    ai_fallback_model: str = Field(default="", alias="AI_FALLBACK_MODEL")
    # Backup model on the PRIMARY base URL and key, tried last (reported as "fallback"). Keeps failover working when
    # the separate fallback provider has no credit or is down.
    ai_backup_model: str = Field(default="", alias="AI_BACKUP_MODEL")
    # Sent as reasoning_effort to the primary provider ("" = omit); dropped automatically if the provider rejects it.
    ai_reasoning_effort: str = Field(default="low", alias="AI_REASONING_EFFORT")
    ai_fallback_reasoning_effort: str = Field(default="", alias="AI_FALLBACK_REASONING_EFFORT")
    # Seconds between background health probes of the primary endpoint (0 = off). See providers.ai.EndpointMonitor.
    ai_health_probe_seconds: float = Field(default=20.0, alias="AI_HEALTH_PROBE_SECONDS")

    # Upload limits
    max_upload_bytes: int = Field(default=8 * 1024 * 1024, alias="MAX_UPLOAD_BYTES")
    max_image_pixels: int = Field(default=24_000_000, alias="MAX_IMAGE_PIXELS")
    max_image_edge: int = Field(default=2048, alias="MAX_IMAGE_EDGE")

    # Rate limits (per user / per IP, in-process)
    issues_per_hour: int = Field(default=12, alias="ISSUES_PER_HOUR")
    uploads_per_hour: int = Field(default=30, alias="UPLOADS_PER_HOUR")
    sse_max_per_user: int = Field(default=4, alias="SSE_MAX_PER_USER")
    sse_max_total: int = Field(default=200, alias="SSE_MAX_TOTAL")
    sse_heartbeat_seconds: float = Field(default=15.0, alias="SSE_HEARTBEAT_SECONDS")

    @property
    def allowed_origins(self) -> set[str]:
        extra = {o.strip() for o in self.extra_allowed_origins.split(",") if o.strip()}
        return {self.public_app_origin.rstrip("/")} | extra

    @property
    def ai_configured(self) -> bool:
        return self.ai_mode == "live" and bool(self.ai_base_url and self.ai_api_key and self.ai_model)

    @property
    def ai_backup_configured(self) -> bool:
        return self.ai_configured and bool(self.ai_backup_model) and self.ai_backup_model != self.ai_model

    @property
    def ai_fallback_configured(self) -> bool:
        return self.ai_mode == "live" and bool(self.ai_fallback_base_url and self.ai_fallback_api_key
                                               and self.ai_fallback_model)


@lru_cache
def get_settings() -> Settings:
    return Settings()
