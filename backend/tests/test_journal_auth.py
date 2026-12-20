from datetime import datetime, timedelta, timezone
import json
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from google.oauth2.credentials import Credentials
import pytest
from sqlalchemy import event
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine, select

from app.auth import DRIVE_OAUTH_STATE_COOKIE_NAME, encrypt_secret
from app.config import Settings
from app.database import get_session
from app.google_drive import DRIVE_PROVIDER_KEY, DRIVE_SCOPES
from app.main import app
from app.models import OAuthToken
from app.rate_limit import limiter

FAKE_CLIENT_CONFIG = {
    "web": {
        "client_id": "test-client-id.apps.googleusercontent.com",
        "client_secret": "test-client-secret",
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
    }
}


@pytest.fixture()
def test_env():
    """Create isolated TestClients + engine backed by shared in-memory SQLite."""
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
        yield _make_client, test_engine
    finally:
        for c in clients:
            c.close()
        app.dependency_overrides.clear()
        test_engine.dispose()


def _register_user(client: TestClient, email: str, password: str = "password123") -> int:
    resp = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "display_name": email.split("@")[0].title(),
            "password": password,
        },
    )
    assert resp.status_code == 201
    return resp.json()["user"]["id"]


def _seed_oauth_token(
    engine,
    *,
    user_id: int,
    provider: str,
    access_token: str = "access-tok",
    refresh_token: str = "refresh-tok-secret",
    account_email: str = "diary@example.com",
    expired: bool = False,
) -> None:
    expiry = (
        datetime.now(timezone.utc) - timedelta(minutes=10)
        if expired
        else datetime.now(timezone.utc) + timedelta(minutes=45)
    )
    creds = Credentials(
        token=access_token,
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id="test-client-id",
        client_secret="test-client-secret",
        scopes=DRIVE_SCOPES,
        expiry=expiry.replace(tzinfo=None),
    )
    with Session(engine) as session:
        session.add(
            OAuthToken(
                user_id=user_id,
                provider=provider,
                account_email=account_email,
                token_json=encrypt_secret(creds.to_json()),
                updated_at=datetime.now(timezone.utc),
            )
        )
        session.commit()


def test_journal_requires_app_auth(test_env):
    make_client, _ = test_env
    client = make_client()

    r_status = client.get("/api/journal/status")
    assert r_status.status_code == 401
    assert r_status.headers.get("X-App-Auth-Required") == "1"

    r_token = client.post("/api/journal/token")
    assert r_token.status_code == 401
    assert r_token.headers.get("X-App-Auth-Required") == "1"


def test_unconnected_journal_returns_401_without_app_auth_header(test_env):
    make_client, _ = test_env
    client = make_client()
    _register_user(client, "unconnected@example.com")

    with patch("app.google_drive.load_client_config", return_value=FAKE_CLIENT_CONFIG):
        st = client.get("/api/journal/status")
        assert st.status_code == 200
        assert "no-store" in st.headers.get("cache-control", "")
        assert st.json()["configured"] is True
        assert st.json()["authenticated"] is False

        tok = client.post("/api/journal/token")
        assert tok.status_code == 401
        assert "no-store" in tok.headers.get("cache-control", "")
        # Crucial invariant: missing Drive token must NEVER log user out of Endeavor
        assert tok.headers.get("X-App-Auth-Required") is None


def test_journal_token_mint_refresh_and_tenant_isolation(test_env):
    make_client, engine = test_env
    client_a = make_client()
    client_b = make_client()

    user_a_id = _register_user(client_a, "alice@example.com")
    _register_user(client_b, "bob@example.com")

    _seed_oauth_token(
        engine,
        user_id=user_a_id,
        provider=DRIVE_PROVIDER_KEY,
        access_token="stale-access-token",
        refresh_token="super-secret-refresh-token",
        account_email="alice.drive@gmail.com",
        expired=True,
    )

    def _fake_refresh(self, _request):
        self.token = "fresh-access-token-123"
        self.expiry = (datetime.now(timezone.utc) + timedelta(minutes=55)).replace(
            tzinfo=None
        )

    with (
        patch("app.google_drive.load_client_config", return_value=FAKE_CLIENT_CONFIG),
        patch.object(Credentials, "refresh", _fake_refresh),
    ):
        resp_a = client_a.post("/api/journal/token")
        assert resp_a.status_code == 200
        assert "no-store" in resp_a.headers.get("cache-control", "")
        body = resp_a.json()
        assert set(body.keys()) == {"access_token", "expires_in", "account_email"}
        assert body["access_token"] == "fresh-access-token-123"
        assert body["account_email"] == "alice.drive@gmail.com"
        assert body["expires_in"] >= 60
        assert "super-secret-refresh-token" not in json.dumps(body)

        # Tenant isolation: User B cannot mint User A's Drive token
        resp_b = client_b.post("/api/journal/token")
        assert resp_b.status_code == 401
        assert resp_b.headers.get("X-App-Auth-Required") is None


def test_journal_token_refresh_failure_returns_401_without_app_logout(test_env):
    make_client, engine = test_env
    client = make_client()
    user_id = _register_user(client, "expired@example.com")

    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider=DRIVE_PROVIDER_KEY,
        expired=True,
    )

    with (
        patch("app.google_drive.load_client_config", return_value=FAKE_CLIENT_CONFIG),
        patch.object(Credentials, "refresh", side_effect=RuntimeError("invalid_grant")),
    ):
        resp = client.post("/api/journal/token")
        assert resp.status_code == 401
        assert "no-store" in resp.headers.get("cache-control", "")
        assert resp.headers.get("X-App-Auth-Required") is None


def test_journal_oauth_start_and_callback_flows(test_env):
    make_client, engine = test_env
    anon = make_client()
    client = make_client()
    user_id = _register_user(client, "oauth@example.com")

    # Unauthenticated callback redirects cleanly with session_required
    r_anon = anon.get("/api/journal/auth/callback?code=abc&state=xyz", follow_redirects=False)
    assert r_anon.status_code == 302
    assert "tab=journal" in r_anon.headers["location"]
    assert "journal_error=session_required" in r_anon.headers["location"]

    # Access denied redirects with safe error code
    r_denied = client.get(
        "/api/journal/auth/callback?error=access_denied", follow_redirects=False
    )
    assert r_denied.status_code == 302
    assert "journal_error=access_denied" in r_denied.headers["location"]

    # Invalid state (no cookie) redirects cleanly
    r_bad_state = client.get(
        "/api/journal/auth/callback?code=abc&state=wrong", follow_redirects=False
    )
    assert r_bad_state.status_code == 302
    assert "journal_error=invalid_oauth_state" in r_bad_state.headers["location"]

    # Start -> valid callback flow
    fake_creds = Credentials(
        token="drive-access-xyz",
        refresh_token="drive-refresh-xyz",
        token_uri="https://oauth2.googleapis.com/token",
        client_id="test-client-id",
        client_secret="test-client-secret",
        scopes=DRIVE_SCOPES,
        expiry=(datetime.now(timezone.utc) + timedelta(hours=1)).replace(tzinfo=None),
    )

    fake_flow = MagicMock()
    fake_flow.code_verifier = "pkce-verifier-123"
    fake_flow.authorization_url.return_value = (
        "https://accounts.google.com/o/oauth2/auth?scope=https://www.googleapis.com/auth/drive.file&state=good-state",
        "good-state",
    )
    fake_flow.credentials = fake_creds

    with (
        patch("app.routers.journal.create_drive_web_oauth_flow", return_value=fake_flow),
        patch("app.google_drive._fetch_drive_user_email", return_value="oauth.drive@gmail.com"),
    ):
        start_resp = client.get("/api/journal/auth/start", follow_redirects=False)
        assert start_resp.status_code == 302
        assert "drive.file" in start_resp.headers["location"]
        assert DRIVE_OAUTH_STATE_COOKIE_NAME in start_resp.headers.get("set-cookie", "")

        # Wrong state with valid cookie fails
        r_mismatch = client.get(
            "/api/journal/auth/callback?code=abc&state=other-state",
            follow_redirects=False,
        )
        assert r_mismatch.status_code == 302
        assert "journal_error=invalid_oauth_state" in r_mismatch.headers["location"]

        # Re-start and complete with matching state
        client.get("/api/journal/auth/start", follow_redirects=False)
        ok_resp = client.get(
            "/api/journal/auth/callback?code=valid-code&state=good-state",
            follow_redirects=False,
        )
        assert ok_resp.status_code == 302
        assert "tab=journal" in ok_resp.headers["location"]
        assert "journal=connected" in ok_resp.headers["location"]
        fake_flow.fetch_token.assert_called_once_with(code="valid-code")

    with Session(engine) as session:
        stored = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_id,
                OAuthToken.provider == DRIVE_PROVIDER_KEY,
            )
        ).first()
        assert stored is not None
        assert stored.account_email == "oauth.drive@gmail.com"
        # Ensure token is encrypted, not plaintext
        assert "drive-refresh-xyz" not in stored.token_json


def test_disconnect_and_account_delete_revoke_drive_tokens(test_env):
    make_client, engine = test_env
    client = make_client()
    user_id = _register_user(client, "revoke.drive@example.com")

    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider="google_calendar",
        refresh_token="cal-refresh-tok",
    )
    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider=DRIVE_PROVIDER_KEY,
        refresh_token="drive-refresh-tok",
    )

    # Disconnecting Drive while Calendar is still connected must NOT call Google /revoke
    # (which would revoke the shared OAuth client grant for Calendar too!)
    with (
        patch("app.services.google_oauth.http_requests.post") as mock_revoke,
        patch("app.google_drive.load_client_config", return_value=FAKE_CLIENT_CONFIG),
    ):
        disc = client.delete("/api/journal/auth")
        assert disc.status_code == 200
        assert disc.json()["authenticated"] is False
        mock_revoke.assert_not_called()

    # Calendar token must still exist after disconnecting Drive only
    with Session(engine) as session:
        remaining = session.exec(
            select(OAuthToken).where(OAuthToken.user_id == user_id)
        ).all()
        assert [row.provider for row in remaining] == ["google_calendar"]

    # Disconnecting Calendar when it is the SOLE remaining Google token DOES call /revoke
    with (
        patch("app.services.google_oauth.http_requests.post") as mock_revoke_sole,
        patch("app.google_calendar.load_client_config", return_value=FAKE_CLIENT_CONFIG),
    ):
        disc_cal = client.delete("/api/calendar/auth")
        assert disc_cal.status_code == 200
        mock_revoke_sole.assert_called_once()
        assert mock_revoke_sole.call_args.kwargs["params"] == {
            "token": "cal-refresh-tok"
        }

    # Re-seed ONLY Drive token, disconnect -> DOES call /revoke when sole Google token
    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider=DRIVE_PROVIDER_KEY,
        refresh_token="drive-sole-tok",
    )
    with (
        patch("app.services.google_oauth.http_requests.post") as mock_revoke_drive_sole,
        patch("app.google_drive.load_client_config", return_value=FAKE_CLIENT_CONFIG),
    ):
        disc_drive_sole = client.delete("/api/journal/auth")
        assert disc_drive_sole.status_code == 200
        mock_revoke_drive_sole.assert_called_once()
        assert mock_revoke_drive_sole.call_args.kwargs["params"] == {
            "token": "drive-sole-tok"
        }

    # Re-seed BOTH Calendar & Drive, then DELETE /api/account -> deletes both and calls /revoke once on the final token
    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider="google_calendar",
        refresh_token="cal-refresh-tok-2",
    )
    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider=DRIVE_PROVIDER_KEY,
        refresh_token="drive-refresh-tok-2",
    )
    with patch("app.services.google_oauth.http_requests.post") as mock_revoke_del:
        del_resp = client.request(
            "DELETE",
            "/api/account",
            json={"password": "password123"},
        )
        assert del_resp.status_code == 204
        mock_revoke_del.assert_called_once()
        assert mock_revoke_del.call_args.kwargs["params"] == {
            "token": "drive-refresh-tok-2"
        }


def test_journal_token_rate_limit_and_redirect_uri_derivation(test_env):
    make_client, engine = test_env
    client = make_client()
    user_id = _register_user(client, "ratelimit@example.com")
    _seed_oauth_token(
        engine,
        user_id=user_id,
        provider=DRIVE_PROVIDER_KEY,
        access_token="valid-tok",
        expired=False,
    )

    with patch("app.google_drive.load_client_config", return_value=FAKE_CLIENT_CONFIG):
        for _ in range(30):
            r = client.post("/api/journal/token")
            assert r.status_code == 200
        r_31 = client.post("/api/journal/token")
        assert r_31.status_code == 429

    # Redirect URI auto-derivation & explicit override
    derived = Settings(
        google_redirect_uri="https://endeavor.onrender.com/api/calendar/auth/callback",
        google_drive_redirect_uri=None,
    )
    assert (
        derived.resolved_google_drive_redirect_uri
        == "https://endeavor.onrender.com/api/journal/auth/callback"
    )

    explicit = Settings(
        google_redirect_uri="https://endeavor.onrender.com/api/calendar/auth/callback",
        google_drive_redirect_uri="https://custom.example.com/api/journal/auth/callback",
    )
    assert (
        explicit.resolved_google_drive_redirect_uri
        == "https://custom.example.com/api/journal/auth/callback"
    )

    unset = Settings(google_redirect_uri=None, google_drive_redirect_uri=None)
    assert unset.resolved_google_drive_redirect_uri is None


def test_calendar_oauth_start_disables_incremental_scopes(test_env):
    """Calendar OAuth must not enable include_granted_scopes='true', otherwise
    connecting Calendar after Google Drive causes Google to return both scopes
    and oauthlib rejects the token exchange with a scope-changed Warning."""
    make_client, _engine = test_env
    client = make_client()
    _register_user(client, "cal.scopes@example.com")

    fake_flow = MagicMock()
    fake_flow.code_verifier = "pkce-cal-verifier"
    fake_flow.authorization_url.return_value = (
        "https://accounts.google.com/o/oauth2/auth?scope=https://www.googleapis.com/auth/calendar&state=cal-state",
        "cal-state",
    )

    with patch("app.routers.calendar.create_web_oauth_flow", return_value=fake_flow):
        resp = client.get("/api/calendar/auth/start", follow_redirects=False)
        assert resp.status_code == 302
        assert "no-store" in resp.headers.get("cache-control", "")
        assert resp.headers.get("pragma") == "no-cache"
        fake_flow.authorization_url.assert_called_once_with(
            access_type="offline",
            include_granted_scopes="false",
            prompt="consent",
        )

    cb_resp = client.get(
        "/api/calendar/auth/callback?error=access_denied", follow_redirects=False
    )
    assert cb_resp.status_code == 302
    assert "no-store" in cb_resp.headers.get("cache-control", "")
    assert cb_resp.headers.get("pragma") == "no-cache"
