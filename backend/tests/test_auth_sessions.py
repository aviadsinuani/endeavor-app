from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import event
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.auth import (
    _get_session_serializer,
    decode_session_token,
)
from app.config import Settings, settings
from app.database import get_session
from app.main import app
from app.rate_limit import limiter


@pytest.fixture()
def client_factory():
    """Create isolated TestClients backed by a shared in-memory SQLite DB."""
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(test_engine, "connect")
    def _enable_fk(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    SQLModel.metadata.create_all(test_engine)

    def _override_session():
        with Session(test_engine) as session:
            yield session

    app.dependency_overrides[get_session] = _override_session
    limiter.reset()

    clients: list[TestClient] = []

    def _make_client() -> TestClient:
        c = TestClient(app)
        clients.append(c)
        return c

    try:
        yield _make_client
    finally:
        for c in clients:
            c.close()
        app.dependency_overrides.clear()
        test_engine.dispose()


def test_remember_me_persistent_and_ephemeral_cookies(client_factory):
    remembered = client_factory()
    ephemeral = client_factory()

    # Register with remember_me=True -> persistent cookie with Max-Age & Expires
    reg = remembered.post(
        "/api/auth/register",
        json={
            "email": "alice@example.com",
            "display_name": "Alice",
            "password": "password123",
            "remember_me": True,
        },
    )
    assert reg.status_code == 201
    sc_rem = reg.headers["set-cookie"].lower()
    assert f"max-age={settings.session_max_age_seconds}" in sc_rem
    assert "expires=" in sc_rem
    assert "httponly" in sc_rem
    assert "samesite=lax" in sc_rem

    # Login with remember_me=False -> session-only cookie (no Max-Age / Expires)
    login = ephemeral.post(
        "/api/auth/login",
        json={
            "email": "alice@example.com",
            "password": "password123",
            "remember_me": False,
        },
    )
    assert login.status_code == 200
    sc_sess = login.headers["set-cookie"].lower()
    assert "max-age=" not in sc_sess
    assert "expires=" not in sc_sess
    assert "httponly" in sc_sess

    # Ephemeral token works now, but expires server-side once older than session_ephemeral_max_age_seconds
    assert ephemeral.get("/api/auth/me").json()["authenticated"] is True
    past_ttl = datetime.now(timezone.utc) + timedelta(
        seconds=settings.session_ephemeral_max_age_seconds + 60
    )
    with patch("app.auth.datetime") as mock_dt:
        mock_dt.now.return_value = past_ttl
        assert ephemeral.get("/api/auth/me").json()["authenticated"] is False


def test_sliding_renewal_only_for_remembered_sessions(client_factory):
    remembered = client_factory()
    ephemeral = client_factory()

    assert (
        remembered.post(
            "/api/auth/register",
            json={
                "email": "renew@example.com",
                "display_name": "Renew",
                "password": "password123",
                "remember_me": True,
            },
        ).status_code
        == 201
    )
    assert (
        ephemeral.post(
            "/api/auth/login",
            json={
                "email": "renew@example.com",
                "password": "password123",
                "remember_me": False,
            },
        ).status_code
        == 200
    )

    # Immediately after login, /api/auth/me does NOT needlessly reissue cookie
    fresh_me = remembered.get("/api/auth/me")
    assert fresh_me.status_code == 200
    assert "set-cookie" not in fresh_me.headers

    # Once older than session_renew_after_seconds, remembered session IS renewed
    after_renew_window = datetime.now(timezone.utc) + timedelta(
        seconds=settings.session_renew_after_seconds + 60
    )
    with patch("app.auth.datetime") as mock_dt:
        mock_dt.now.return_value = after_renew_window
        renewed = remembered.get("/api/auth/me")
        assert renewed.status_code == 200
        assert renewed.json()["authenticated"] is True
        sc = renewed.headers.get("set-cookie", "").lower()
        assert f"{settings.session_cookie_name}=" in sc
        assert f"max-age={settings.session_max_age_seconds}" in sc
        assert "expires=" in sc

    # Non-remembered session is NEVER renewed even right before ephemeral expiry
    near_ephemeral_end = datetime.now(timezone.utc) + timedelta(
        seconds=max(1, settings.session_ephemeral_max_age_seconds - 60)
    )
    with patch("app.auth.datetime") as mock_dt:
        mock_dt.now.return_value = near_ephemeral_end
        ephemeral_me = ephemeral.get("/api/auth/me")
        assert ephemeral_me.status_code == 200
        assert ephemeral_me.json()["authenticated"] is True
        assert "set-cookie" not in ephemeral_me.headers


def test_password_change_and_logout_all_revoke_other_sessions(client_factory):
    device_a = client_factory()
    device_b = client_factory()

    assert (
        device_a.post(
            "/api/auth/register",
            json={
                "email": "revoke@example.com",
                "display_name": "Revoke",
                "password": "password123",
                "remember_me": False,
            },
        ).status_code
        == 201
    )
    assert (
        device_b.post(
            "/api/auth/login",
            json={
                "email": "revoke@example.com",
                "password": "password123",
                "remember_me": True,
            },
        ).status_code
        == 200
    )

    # Password change on device A revokes device B, while keeping device A signed in (preserving remember_me=False)
    pw_resp = device_a.post(
        "/api/account/password",
        json={
            "current_password": "password123",
            "new_password": "newpassword456",
        },
    )
    assert pw_resp.status_code == 204
    assert "no-store" in pw_resp.headers.get("cache-control", "")
    assert "max-age=" not in pw_resp.headers.get("set-cookie", "").lower()
    assert device_a.get("/api/todos").status_code == 200
    assert device_b.get("/api/todos").status_code == 401

    # Re-login device B, then trigger POST /api/account/logout-all from device A -> revokes BOTH devices
    assert (
        device_b.post(
            "/api/auth/login",
            json={
                "email": "revoke@example.com",
                "password": "newpassword456",
                "remember_me": True,
            },
        ).status_code
        == 200
    )
    assert device_b.get("/api/todos").status_code == 200

    logout_all = device_a.post("/api/account/logout-all")
    assert logout_all.status_code == 204
    assert "no-store" in logout_all.headers.get("cache-control", "")
    assert device_a.get("/api/todos").status_code == 401
    assert device_b.get("/api/todos").status_code == 401


def test_auth_endpoints_set_cache_control_no_store(client_factory):
    client = client_factory()

    r_me = client.get("/api/auth/me")
    assert "no-store" in r_me.headers.get("cache-control", "")

    r_reg = client.post(
        "/api/auth/register",
        json={
            "email": "cache@example.com",
            "display_name": "Cache Test",
            "password": "password123",
        },
    )
    assert r_reg.status_code == 201
    assert "no-store" in r_reg.headers.get("cache-control", "")

    r_out = client.post("/api/auth/logout")
    assert r_out.status_code == 200
    assert "no-store" in r_out.headers.get("cache-control", "")

    r_in = client.post(
        "/api/auth/login",
        json={"email": "cache@example.com", "password": "password123"},
    )
    assert r_in.status_code == 200
    assert "no-store" in r_in.headers.get("cache-control", "")


def test_password_whitespace_preserved_and_blank_display_name_rejected(client_factory):
    client = client_factory()

    bad = client.post(
        "/api/auth/register",
        json={
            "email": "space@example.com",
            "display_name": "   ",
            "password": "  spaced pass  ",
        },
    )
    assert bad.status_code == 422

    reg = client.post(
        "/api/auth/register",
        json={
            "email": "space@example.com",
            "display_name": "  Klein  ",
            "password": "  spaced pass  ",
        },
    )
    assert reg.status_code == 201
    assert reg.json()["user"]["display_name"] == "Klein"

    client.post("/api/auth/logout")
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "space@example.com", "password": "spaced pass"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "space@example.com", "password": "  spaced pass  "},
        ).status_code
        == 200
    )


def test_decode_session_token_rejects_booleans_and_settings_validates_ttls():
    bool_uid_token = _get_session_serializer().dumps({"uid": True, "tv": 1})
    bool_tv_token = _get_session_serializer().dumps({"uid": 1, "tv": True})
    assert decode_session_token(bool_uid_token) is None
    assert decode_session_token(bool_tv_token) is None

    with pytest.raises(ValidationError):
        Settings(
            session_max_age_seconds=3600,
            session_ephemeral_max_age_seconds=7200,
            session_renew_after_seconds=1800,
        )

    with pytest.raises(ValidationError):
        Settings(
            session_max_age_seconds=3600,
            session_ephemeral_max_age_seconds=1800,
            session_renew_after_seconds=3600,
        )
