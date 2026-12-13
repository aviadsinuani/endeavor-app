from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import hmac
from typing import Any, Optional

from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from pwdlib import PasswordHash
from sqlmodel import Session

from .config import (
    get_session_secret,
    get_token_fernet_key,
    settings,
)
from .database import get_session
from .models import User

_password_hasher = PasswordHash.recommended()

OAUTH_STATE_COOKIE_NAME = "endeavor_oauth_state"
DRIVE_OAUTH_STATE_COOKIE_NAME = "endeavor_drive_oauth_state"
OAUTH_STATE_MAX_AGE_SECONDS = 600  # 10 minutes


@dataclass(frozen=True, slots=True)
class SessionInfo:
    user_id: int
    token_version: int
    remember_me: bool
    issued_at: datetime


@lru_cache(maxsize=1)
def get_dummy_password_hash() -> str:
    """Lazy-computed Argon2id hash to equalize timing when login email is not found."""
    return _password_hasher.hash("endeavor-timing-oracle-guard-dummy")


@lru_cache(maxsize=1)
def _get_session_serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(get_session_secret(), salt="endeavor-session-v2")


@lru_cache(maxsize=1)
def _get_oauth_serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(get_session_secret(), salt="endeavor-google-oauth-v2")


@lru_cache(maxsize=1)
def _get_fernet() -> Fernet:
    return Fernet(get_token_fernet_key())


def clear_crypto_caches() -> None:
    _get_session_serializer.cache_clear()
    _get_oauth_serializer.cache_clear()
    _get_fernet.cache_clear()


def hash_password(plain_password: str) -> str:
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return _password_hasher.verify(plain_password, password_hash)
    except Exception:
        return False


def is_invite_required() -> bool:
    return settings.invite_code is not None


def verify_invite_code(candidate: Optional[str]) -> bool:
    if settings.invite_code is None:
        return True
    if not candidate:
        return False
    expected = settings.invite_code.get_secret_value()
    return hmac.compare_digest(
        candidate.strip().encode("utf-8"), expected.encode("utf-8")
    )


def encrypt_secret(plaintext: str) -> str:
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    try:
        return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError(
            "Stored OAuth token could not be decrypted; please reconnect."
        ) from exc


def is_secure_request(request: Request) -> bool:
    forwarded_proto = (
        request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    )
    if forwarded_proto:
        return forwarded_proto == "https"
    return request.url.scheme == "https" or request.scope.get("scheme") == "https"


def require_user_id(user: User) -> int:
    if user.id is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User record is missing primary key",
        )
    return user.id


def create_session_token(user: User, *, remember_me: bool = True) -> str:
    uid = require_user_id(user)
    return _get_session_serializer().dumps(
        {"uid": uid, "tv": user.token_version, "rm": remember_me}
    )


def decode_session_token(token: Optional[str]) -> Optional[SessionInfo]:
    if not token:
        return None
    try:
        payload, issued_at = _get_session_serializer().loads(
            token,
            max_age=settings.session_max_age_seconds,
            return_timestamp=True,
        )
    except (BadSignature, SignatureExpired):
        return None

    if not (
        isinstance(payload, dict)
        and type(payload.get("uid")) is int
        and type(payload.get("tv")) is int
    ):
        return None

    # Backward-compatible: tokens issued before "rm" default to remembered=True
    remember_me = bool(payload.get("rm", True))

    if issued_at.tzinfo is None:
        issued_at = issued_at.replace(tzinfo=timezone.utc)

    # Enforce shorter server-side TTL for non-remembered browser session cookies
    if not remember_me:
        age_seconds = (datetime.now(timezone.utc) - issued_at).total_seconds()
        if age_seconds > settings.session_ephemeral_max_age_seconds:
            return None

    return SessionInfo(
        user_id=payload["uid"],
        token_version=payload["tv"],
        remember_me=remember_me,
        issued_at=issued_at,
    )


def should_renew_session(info: SessionInfo) -> bool:
    if not info.remember_me:
        return False
    age_seconds = (datetime.now(timezone.utc) - info.issued_at).total_seconds()
    return age_seconds >= settings.session_renew_after_seconds


def set_session_cookie(
    response: Response,
    request: Request,
    user: User,
    *,
    remember_me: bool = True,
) -> None:
    token = create_session_token(user, remember_me=remember_me)
    if remember_me:
        max_age: Optional[int] = settings.session_max_age_seconds
        expires: Optional[datetime] = datetime.now(timezone.utc) + timedelta(
            seconds=settings.session_max_age_seconds
        )
    else:
        max_age = None
        expires = None

    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=max_age,
        expires=expires,
        httponly=True,
        samesite="lax",
        secure=is_secure_request(request),
        path="/",
    )


def clear_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key=settings.session_cookie_name,
        httponly=True,
        samesite="lax",
        secure=is_secure_request(request),
        path="/",
    )


def get_optional_session(
    request: Request,
    session: Session = Depends(get_session),
) -> Optional[tuple[User, SessionInfo]]:
    info = decode_session_token(request.cookies.get(settings.session_cookie_name))
    if info is None:
        return None
    user = session.get(User, info.user_id)
    if user is None or user.token_version != info.token_version:
        return None
    return user, info


def get_optional_user(
    current: Optional[tuple[User, SessionInfo]] = Depends(get_optional_session),
) -> Optional[User]:
    return current[0] if current is not None else None


def get_current_session(
    current: Optional[tuple[User, SessionInfo]] = Depends(get_optional_session),
) -> tuple[User, SessionInfo]:
    if current is None or current[0].id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"X-App-Auth-Required": "1"},
        )
    return current


def get_current_user(
    current: tuple[User, SessionInfo] = Depends(get_current_session),
) -> User:
    return current[0]


def set_oauth_state_cookie(
    response: Response,
    request: Request,
    *,
    user_id: int,
    state: str,
    code_verifier: Optional[str],
    provider: str = "google_calendar",
    cookie_name: str = OAUTH_STATE_COOKIE_NAME,
) -> None:
    value = _get_oauth_serializer().dumps(
        {
            "uid": user_id,
            "state": state,
            "code_verifier": code_verifier,
            "provider": provider,
        }
    )
    response.set_cookie(
        key=cookie_name,
        value=value,
        max_age=OAUTH_STATE_MAX_AGE_SECONDS,
        httponly=True,
        samesite="lax",
        secure=is_secure_request(request),
        path="/",
    )


def read_oauth_state_cookie(
    request: Request,
    *,
    cookie_name: str = OAUTH_STATE_COOKIE_NAME,
) -> Optional[dict[str, Any]]:
    raw = request.cookies.get(cookie_name)
    if not raw:
        return None
    try:
        data = _get_oauth_serializer().loads(raw, max_age=OAUTH_STATE_MAX_AGE_SECONDS)
        return data if isinstance(data, dict) else None
    except (BadSignature, SignatureExpired):
        return None


def clear_oauth_state_cookie(
    response: Response,
    request: Request,
    *,
    cookie_name: str = OAUTH_STATE_COOKIE_NAME,
) -> None:
    response.delete_cookie(
        key=cookie_name,
        httponly=True,
        samesite="lax",
        secure=is_secure_request(request),
        path="/",
    )
