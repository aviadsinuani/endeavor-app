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
OAUTH_STATE_MAX_AGE_SECONDS = 600  # 10 minutes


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
    return request.url.scheme == "https"


def require_user_id(user: User) -> int:
    if user.id is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User record is missing primary key",
        )
    return user.id


def create_session_token(user: User) -> str:
    uid = require_user_id(user)
    return _get_session_serializer().dumps({"uid": uid, "tv": user.token_version})


def decode_session_token(token: Optional[str]) -> Optional[tuple[int, int]]:
    if not token:
        return None
    try:
        payload = _get_session_serializer().loads(
            token, max_age=settings.session_max_age_seconds
        )
        if (
            isinstance(payload, dict)
            and isinstance(payload.get("uid"), int)
            and isinstance(payload.get("tv"), int)
        ):
            return payload["uid"], payload["tv"]
        return None
    except (BadSignature, SignatureExpired):
        return None


def set_session_cookie(response: Response, request: Request, user: User) -> None:
    response.set_cookie(
        key=settings.session_cookie_name,
        value=create_session_token(user),
        max_age=settings.session_max_age_seconds,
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


def get_optional_user(
    request: Request,
    session: Session = Depends(get_session),
) -> Optional[User]:
    decoded = decode_session_token(request.cookies.get(settings.session_cookie_name))
    if decoded is None:
        return None
    uid, token_version = decoded
    user = session.get(User, uid)
    if user is None or user.token_version != token_version:
        return None
    return user


def get_current_user(
    user: Optional[User] = Depends(get_optional_user),
) -> User:
    if user is None or user.id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"X-App-Auth-Required": "1"},
        )
    return user


def set_oauth_state_cookie(
    response: Response,
    request: Request,
    *,
    user_id: int,
    state: str,
    code_verifier: Optional[str],
) -> None:
    value = _get_oauth_serializer().dumps(
        {"uid": user_id, "state": state, "code_verifier": code_verifier}
    )
    response.set_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        value=value,
        max_age=OAUTH_STATE_MAX_AGE_SECONDS,
        httponly=True,
        samesite="lax",
        secure=is_secure_request(request),
        path="/",
    )


def read_oauth_state_cookie(request: Request) -> Optional[dict[str, Any]]:
    raw = request.cookies.get(OAUTH_STATE_COOKIE_NAME)
    if not raw:
        return None
    try:
        data = _get_oauth_serializer().loads(raw, max_age=OAUTH_STATE_MAX_AGE_SECONDS)
        return data if isinstance(data, dict) else None
    except (BadSignature, SignatureExpired):
        return None


def clear_oauth_state_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=is_secure_request(request),
        path="/",
    )
