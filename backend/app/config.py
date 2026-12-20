import base64
import hashlib
import logging
import secrets
from pathlib import Path
from typing import Annotated, Optional
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

logger = logging.getLogger("endeavor.config")

BACKEND_DIR = Path(__file__).resolve().parent.parent


def _normalize_database_url(raw: str) -> str:
    """Normalize cloud PostgreSQL URLs to SQLAlchemy's psycopg3 driver."""
    url = raw.strip()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


def _resolve_backend_path(raw: str) -> Path:
    path = Path(raw)
    return path if path.is_absolute() else (BACKEND_DIR / path)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    database_url: str = Field(default="sqlite:///./endeavor.db")
    auto_migrate: bool = Field(default=True)

    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"]
    )
    forwarded_allow_ips: str = Field(default="127.0.0.1")

    session_secret: Optional[SecretStr] = Field(default=None)
    token_encryption_key: Optional[SecretStr] = Field(default=None)
    session_cookie_name: str = Field(default="endeavor_session")
    session_max_age_seconds: int = Field(default=60 * 60 * 24 * 90, ge=60)
    session_ephemeral_max_age_seconds: int = Field(default=60 * 60 * 24, ge=60)
    session_renew_after_seconds: int = Field(default=60 * 60 * 24, ge=60)
    invite_code: Optional[SecretStr] = Field(default=None)

    google_credentials_file: str = Field(default="credentials.json")
    google_credentials_json: Optional[SecretStr] = Field(default=None)
    google_redirect_uri: Optional[str] = Field(default=None)
    google_drive_redirect_uri: Optional[str] = Field(default=None)

    frontend_url: str = Field(default="/")
    frontend_dist_dir: Optional[str] = Field(default=None)

    @field_validator("database_url", mode="before")
    @classmethod
    def _clean_database_url(cls, value: str) -> str:
        return _normalize_database_url(str(value or "sqlite:///./endeavor.db"))

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value: object) -> list[str]:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        if isinstance(value, list):
            return [str(origin).strip() for origin in value if str(origin).strip()]
        return ["http://localhost:5173", "http://127.0.0.1:5173"]

    @field_validator(
        "session_secret",
        "token_encryption_key",
        "invite_code",
        "google_credentials_json",
        mode="before",
    )
    @classmethod
    def _empty_secret_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator(
        "google_redirect_uri",
        "google_drive_redirect_uri",
        "frontend_dist_dir",
        mode="before",
    )
    @classmethod
    def _empty_str_to_none(cls, value: object) -> Optional[str]:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned if cleaned else None

    @field_validator("frontend_url", mode="before")
    @classmethod
    def _clean_frontend_url(cls, value: object) -> str:
        cleaned = str(value or "/").strip()
        return cleaned if cleaned else "/"

    @model_validator(mode="after")
    def _validate_session_ttls(self) -> "Settings":
        if self.session_ephemeral_max_age_seconds > self.session_max_age_seconds:
            raise ValueError(
                "session_ephemeral_max_age_seconds must be <= session_max_age_seconds"
            )
        if self.session_renew_after_seconds >= self.session_max_age_seconds:
            raise ValueError(
                "session_renew_after_seconds must be < session_max_age_seconds"
            )
        return self

    @property
    def resolved_google_credentials_file(self) -> Path:
        return _resolve_backend_path(self.google_credentials_file)

    @property
    def resolved_google_drive_redirect_uri(self) -> Optional[str]:
        if self.google_drive_redirect_uri:
            return self.google_drive_redirect_uri
        if self.google_redirect_uri:
            parts = urlsplit(self.google_redirect_uri)
            if parts.scheme and parts.netloc:
                return f"{parts.scheme}://{parts.netloc}/api/journal/auth/callback"
        return None

    @property
    def resolved_frontend_dist_dir(self) -> Path:
        if self.frontend_dist_dir:
            return Path(self.frontend_dist_dir).resolve()
        return (BACKEND_DIR.parent / "frontend" / "dist").resolve()


settings = Settings()

_runtime_session_secret: Optional[str] = None


def get_session_secret(*, persist_if_missing: bool = False) -> str:
    """Resolve the active session secret (persisting locally only when requested at startup)."""
    global _runtime_session_secret
    if settings.session_secret is not None:
        _runtime_session_secret = settings.session_secret.get_secret_value()
        return _runtime_session_secret

    if _runtime_session_secret is not None and not persist_if_missing:
        return _runtime_session_secret

    secret_file = BACKEND_DIR / ".session_secret"
    if secret_file.exists():
        try:
            stored = secret_file.read_text(encoding="utf-8").strip()
            if stored:
                if persist_if_missing:
                    logger.warning(
                        "SESSION_SECRET env var is not set; using local %s. "
                        "In cloud/container production (e.g., Render/Docker), ephemeral filesystems "
                        "lose .session_secret on restart and log out all users—set SESSION_SECRET in env.",
                        secret_file.name,
                    )
                _runtime_session_secret = stored
                return stored
        except OSError:
            pass

    generated = _runtime_session_secret or secrets.token_urlsafe(48)
    if persist_if_missing:
        try:
            secret_file.write_text(generated, encoding="utf-8")
            logger.warning(
                "SESSION_SECRET env var is not set; initialized local %s. "
                "Set SESSION_SECRET in production so restarts/redeploys do not invalidate mobile sessions.",
                secret_file.name,
            )
        except OSError:
            logger.warning(
                "SESSION_SECRET env var is not set and filesystem is read-only; using ephemeral secret. "
                "All sessions will be invalidated on server restart—set SESSION_SECRET in env!"
            )
    _runtime_session_secret = generated
    return generated


def get_token_fernet_key() -> bytes:
    """Return a valid 32-byte url-safe base64 Fernet key for encrypting OAuth tokens."""
    if settings.token_encryption_key is not None:
        raw = settings.token_encryption_key.get_secret_value().strip()
        try:
            decoded = base64.urlsafe_b64decode(raw.encode("utf-8"))
            if len(decoded) == 32:
                return raw.encode("utf-8")
        except Exception:
            pass
        return base64.urlsafe_b64encode(hashlib.sha256(raw.encode("utf-8")).digest())

    secret = get_session_secret()
    return base64.urlsafe_b64encode(
        hashlib.sha256(f"endeavor-token-key:{secret}".encode("utf-8")).digest()
    )
