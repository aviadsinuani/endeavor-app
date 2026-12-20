import json
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, select

from app.database import get_session
from app.services.github_pat import GITHUB_PROVIDER_KEY
from app.main import app
from app.models import OAuthToken
from app.rate_limit import limiter


@pytest.fixture()
def test_env():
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


def _register(client: TestClient, email: str) -> int:
    resp = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "display_name": "Writer",
            "password": "password123",
        },
    )
    assert resp.status_code == 201
    return resp.json()["user"]["id"]


def _mock_response(status_code: int, payload: dict):
    res = MagicMock()
    res.status_code = status_code
    res.ok = 200 <= status_code < 300
    res.content = json.dumps(payload).encode("utf-8")
    res.json.return_value = payload
    return res


def test_github_unconnected_status_and_401_without_app_logout(test_env):
    make_client, _ = test_env
    client = make_client()
    _register(client, "gh.none@example.com")

    st = client.get("/api/journal/github/status")
    assert st.status_code == 200
    assert "no-store" in st.headers.get("cache-control", "")
    assert st.json()["authenticated"] is False

    tok = client.post("/api/journal/github/token")
    assert tok.status_code == 401
    assert "no-store" in tok.headers.get("cache-control", "")
    assert tok.headers.get("X-App-Auth-Required") is None


def test_github_connect_token_isolation_and_disconnect(test_env):
    make_client, engine = test_env
    client_a = make_client()
    client_b = make_client()
    user_a = _register(client_a, "gh.alice@example.com")
    _register(client_b, "gh.bob@example.com")

    # Invalid token returns 400
    with patch(
        "app.services.github_pat.http_requests.get",
        return_value=_mock_response(401, {"message": "Bad credentials"}),
    ):
        bad = client_a.post(
            "/api/journal/github/connect",
            json={"token": "github_pat_invalid_token_12345", "repo": "endeavor-journal"},
        )
        assert bad.status_code == 400

    # Valid PAT + repo with push permissions connects cleanly
    with patch(
        "app.services.github_pat.http_requests.get",
        side_effect=[
            _mock_response(200, {"login": "alice-dev"}),
            _mock_response(200, {"full_name": "alice-dev/endeavor-journal", "permissions": {"push": True}}),
        ],
    ):
        conn = client_a.post(
            "/api/journal/github/connect",
            json={
                "token": "github_pat_valid_secret_token_999",
                "repo": "endeavor-journal",
                "branch": "main",
            },
        )
        assert conn.status_code == 200
        assert "no-store" in conn.headers.get("cache-control", "")
        data = conn.json()
        assert data["authenticated"] is True
        assert data["owner"] == "alice-dev"
        assert data["repo"] == "endeavor-journal"
        assert data["branch"] == "main"
        assert data["account_login"] == "alice-dev"

    # Stored token in DB is Fernet-encrypted
    with Session(engine) as session:
        row = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_a,
                OAuthToken.provider == GITHUB_PROVIDER_KEY,
            )
        ).first()
        assert row is not None
        assert "github_pat_valid_secret_token_999" not in row.token_json

    # User A mints RAM-only token; User B gets 401 (strict isolation)
    tok_a = client_a.post("/api/journal/github/token")
    assert tok_a.status_code == 200
    assert "no-store" in tok_a.headers.get("cache-control", "")
    assert tok_a.json() == {
        "access_token": "github_pat_valid_secret_token_999",
        "owner": "alice-dev",
        "repo": "endeavor-journal",
        "branch": "main",
        "account_login": "alice-dev",
    }

    tok_b = client_b.post("/api/journal/github/token")
    assert tok_b.status_code == 401
    assert tok_b.headers.get("X-App-Auth-Required") is None

    # Disconnect removes token cleanly
    disc = client_a.delete("/api/journal/github/auth")
    assert disc.status_code == 200
    assert disc.json()["authenticated"] is False
    assert client_a.post("/api/journal/github/token").status_code == 401
