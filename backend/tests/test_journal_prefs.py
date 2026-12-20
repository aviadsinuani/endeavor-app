from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel

from app.database import get_session
from app.main import app
from app.rate_limit import limiter


@pytest.fixture()
def client_factory():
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


def _register(client: TestClient, email: str = "prefs@example.com") -> dict:
    resp = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "display_name": "Klein",
            "password": "password123",
        },
    )
    assert resp.status_code == 201
    return resp.json()


def test_default_journal_prefs_on_register_and_auth_me(client_factory):
    client = client_factory()
    reg = _register(client)

    expected_default = {
        "theme": "default",
        "mode": "light",
        "font": "sans",
        "size": "md",
        "storage_provider": "google_drive",
    }
    assert reg["user"]["journal_prefs"] == expected_default

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["journal_prefs"] == expected_default


def test_patch_account_preferences_persists_and_partial_merges(client_factory):
    client_a = client_factory()
    client_b = client_factory()
    _register(client_a, "alice.prefs@example.com")
    _register(client_b, "bob.prefs@example.com")

    # Requires auth
    anon = client_factory()
    unauth = anon.patch("/api/account/preferences", json={"theme": "roselle"})
    assert unauth.status_code == 401
    assert unauth.headers.get("X-App-Auth-Required") == "1"

    # Partial update on User A
    r1 = client_a.patch(
        "/api/account/preferences",
        json={"theme": "roselle", "mode": "dark"},
    )
    assert r1.status_code == 200
    assert "no-store" in r1.headers.get("cache-control", "")
    assert r1.json()["journal_prefs"] == {
        "theme": "roselle",
        "mode": "dark",
        "font": "sans",
        "size": "md",
        "storage_provider": "google_drive",
    }

    # Subsequent partial update preserves previous theme/mode
    r2 = client_a.patch(
        "/api/account/preferences",
        json={"font": "serif", "size": "lg", "storage_provider": "github"},
    )
    assert r2.status_code == 200
    assert r2.json()["journal_prefs"] == {
        "theme": "roselle",
        "mode": "dark",
        "font": "serif",
        "size": "lg",
        "storage_provider": "github",
    }

    # Hydrated cleanly on /api/auth/me and included in /api/account/export
    me_a = client_a.get("/api/auth/me")
    assert me_a.status_code == 200
    assert me_a.json()["user"]["journal_prefs"] == {
        "theme": "roselle",
        "mode": "dark",
        "font": "serif",
        "size": "lg",
        "storage_provider": "github",
    }

    exp_a = client_a.get("/api/account/export")
    assert exp_a.status_code == 200
    assert exp_a.json()["account"]["journal_prefs"] == {
        "theme": "roselle",
        "mode": "dark",
        "font": "serif",
        "size": "lg",
        "storage_provider": "github",
    }

    # Multi-tenant isolation: User B remains at defaults
    me_b = client_b.get("/api/auth/me")
    assert me_b.status_code == 200
    assert me_b.json()["user"]["journal_prefs"] == {
        "theme": "default",
        "mode": "light",
        "font": "sans",
        "size": "md",
        "storage_provider": "google_drive",
    }


def test_patch_account_preferences_rejects_invalid_enums(client_factory):
    client = client_factory()
    _register(client, "invalid.prefs@example.com")

    assert (
        client.patch(
            "/api/account/preferences", json={"theme": "unknown_theme"}
        ).status_code
        == 422
    )
    assert (
        client.patch("/api/account/preferences", json={"mode": "sepia"}).status_code
        == 422
    )
    assert (
        client.patch("/api/account/preferences", json={"font": "comic"}).status_code
        == 422
    )
    assert (
        client.patch("/api/account/preferences", json={"size": "xxl"}).status_code
        == 422
    )


def test_alembic_migration_0005_upgrade_and_downgrade(tmp_path, monkeypatch):
    db_file = tmp_path / "migration_test.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr("app.config.settings.database_url", db_url)

    alembic_cfg = AlembicConfig("alembic.ini")
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    # Upgrade to 0004 first (without journal_prefs)
    command.upgrade(alembic_cfg, "0004_session_version_tz")
    eng = create_engine(db_url)
    try:
        cols_before = {col["name"] for col in inspect(eng).get_columns("users")}
        assert "journal_prefs" not in cols_before
    finally:
        eng.dispose()

    # Upgrade to head (0005_user_journal_prefs)
    command.upgrade(alembic_cfg, "head")
    eng = create_engine(db_url)
    try:
        cols_after = {col["name"] for col in inspect(eng).get_columns("users")}
        assert "journal_prefs" in cols_after
    finally:
        eng.dispose()

    # Downgrade cleanly back to 0004
    command.downgrade(alembic_cfg, "0004_session_version_tz")
    eng = create_engine(db_url)
    try:
        cols_down = {col["name"] for col in inspect(eng).get_columns("users")}
        assert "journal_prefs" not in cols_down
    finally:
        eng.dispose()
