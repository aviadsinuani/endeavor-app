from datetime import datetime, timezone

from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel

from app.database import get_session
from app.main import app
from app.models import TodoNode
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


def _register(client: TestClient, email: str, tz: str = "UTC") -> int:
    resp = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "display_name": "Tester",
            "password": "password123",
            "timezone": tz,
        },
    )
    assert resp.status_code == 201
    return resp.json()["user"]["id"]


def test_long_titles_and_auto_sort_completed_to_bottom(test_env):
    make_client, _ = test_env
    client = make_client()
    _register(client, "tasks@example.com")

    root = client.post("/api/todos", json={"parent_id": None, "title": "Work", "is_list": True})
    assert root.status_code == 201
    list_id = root.json()["id"]

    # 800-char multi-line description succeeds (under 1000 limit)
    long_title = "Line 1: " + ("A" * 400) + "\nLine 2: " + ("B" * 350)
    t1 = client.post(
        "/api/todos",
        json={"parent_id": list_id, "title": long_title, "is_list": False},
    )
    assert t1.status_code == 201
    assert t1.json()["title"] == long_title
    assert t1.json()["created_at"] is not None
    assert t1.json()["completed_at"] is None

    # >1000 chars rejected
    too_long = client.post(
        "/api/todos",
        json={"parent_id": list_id, "title": "X" * 1001, "is_list": False},
    )
    assert too_long.status_code == 422

    t2 = client.post("/api/todos", json={"parent_id": list_id, "title": "Second", "is_list": False})
    t3 = client.post("/api/todos", json={"parent_id": list_id, "title": "Third", "is_list": False})
    sub = client.post("/api/todos", json={"parent_id": list_id, "title": "Sublist", "is_list": True})
    assert t2.status_code == 201 and t3.status_code == 201 and sub.status_code == 201

    # Complete t1 -> sets completed_at and moves t1 to bottom of tasks (after t2, t3)
    done = client.patch(f"/api/todos/{t1.json()['id']}", json={"is_completed": True})
    assert done.status_code == 200
    assert done.json()["completed_at"] is not None

    view = client.get(f"/api/todos?parent_id={list_id}").json()
    ids = [item["id"] for item in view["items"]]
    assert ids == [sub.json()["id"], t2.json()["id"], t3.json()["id"], t1.json()["id"]]

    # Uncheck t1 -> clears completed_at and returns t1 before t2 (its original position 0)
    undone = client.patch(f"/api/todos/{t1.json()['id']}", json={"is_completed": False})
    assert undone.status_code == 200
    assert undone.json()["completed_at"] is None

    view2 = client.get(f"/api/todos?parent_id={list_id}").json()
    ids2 = [item["id"] for item in view2["items"]]
    assert ids2 == [sub.json()["id"], t1.json()["id"], t2.json()["id"], t3.json()["id"]]


def test_reorder_todos_and_tenant_isolation(test_env):
    make_client, _ = test_env
    client_a = make_client()
    client_b = make_client()
    _register(client_a, "reorder.a@example.com")
    _register(client_b, "reorder.b@example.com")

    lst = client_a.post("/api/todos", json={"parent_id": None, "title": "Main", "is_list": True}).json()
    a = client_a.post("/api/todos", json={"parent_id": lst["id"], "title": "Alpha", "is_list": False}).json()
    b = client_a.post("/api/todos", json={"parent_id": lst["id"], "title": "Beta", "is_list": False}).json()
    c = client_a.post("/api/todos", json={"parent_id": lst["id"], "title": "Gamma", "is_list": False}).json()

    # Reorder to [c, a, b]
    r_ok = client_a.post(
        "/api/todos/reorder",
        json={"parent_id": lst["id"], "ordered_ids": [c["id"], a["id"], b["id"]]},
    )
    assert r_ok.status_code == 204

    items = client_a.get(f"/api/todos?parent_id={lst['id']}").json()["items"]
    assert [i["id"] for i in items] == [c["id"], a["id"], b["id"]]
    assert [i["position"] for i in items] == [0, 1, 2]

    # Duplicate IDs rejected
    r_dup = client_a.post(
        "/api/todos/reorder",
        json={"parent_id": lst["id"], "ordered_ids": [a["id"], a["id"]]},
    )
    assert r_dup.status_code == 400

    # Wrong parent_id rejected
    r_parent = client_a.post(
        "/api/todos/reorder",
        json={"parent_id": None, "ordered_ids": [a["id"], b["id"]]},
    )
    assert r_parent.status_code == 400

    # User B cannot reorder User A's items
    r_cross = client_b.post(
        "/api/todos/reorder",
        json={"parent_id": lst["id"], "ordered_ids": [a["id"], b["id"]]},
    )
    assert r_cross.status_code == 404


def test_todo_activity_timezone_bounds_and_excludes_deleted(test_env):
    make_client, engine = test_env
    client = make_client()
    user_id = _register(client, "tz.activity@example.com", tz="Asia/Jerusalem")

    root = client.post("/api/todos", json={"parent_id": None, "title": "Home", "is_list": True}).json()
    sub = client.post("/api/todos", json={"parent_id": root["id"], "title": "Kitchen", "is_list": True}).json()
    t_prev = client.post("/api/todos", json={"parent_id": sub["id"], "title": "Late night local", "is_list": False}).json()
    t_del = client.post("/api/todos", json={"parent_id": sub["id"], "title": "Deleted task", "is_list": False}).json()

    # In Asia/Jerusalem (UTC+2 in Dec), 2026-12-14 22:30 UTC is 2026-12-15 00:30 local!
    # And 2026-12-15 21:30 UTC is 2026-12-15 23:30 local!
    # While 2026-12-15 22:30 UTC is 2026-12-16 00:30 local (next day).
    with Session(engine) as session:
        n1 = session.get(TodoNode, t_prev["id"])
        assert n1 is not None
        n1.created_at = datetime(2026, 12, 14, 22, 30, tzinfo=timezone.utc)
        n1.is_completed = True
        n1.completed_at = datetime(2026, 12, 15, 21, 30, tzinfo=timezone.utc)
        session.add(n1)

        n2 = session.get(TodoNode, t_del["id"])
        assert n2 is not None
        n2.created_at = datetime(2026, 12, 15, 10, 0, tzinfo=timezone.utc)
        session.add(n2)
        session.commit()

    # Both appear on 2026-12-15 initially
    act_before = client.get("/api/todos/activity?date=2026-12-15")
    assert act_before.status_code == 200
    body_before = act_before.json()
    assert [i["id"] for i in body_before["created"]] == [t_prev["id"], t_del["id"]]
    assert body_before["created"][0]["list_path"] == ["Home", "Kitchen"]
    assert [i["id"] for i in body_before["completed"]] == [t_prev["id"]]

    # Neither appears on 2026-12-14 or 2026-12-16
    assert client.get("/api/todos/activity?date=2026-12-14").json()["created"] == []
    assert client.get("/api/todos/activity?date=2026-12-16").json()["completed"] == []

    # Delete t_del -> disappears completely from activity
    assert client.delete(f"/api/todos/{t_del['id']}").status_code == 204
    act_after = client.get("/api/todos/activity?date=2026-12-15").json()
    assert [i["id"] for i in act_after["created"]] == [t_prev["id"]]
    assert user_id > 0


def test_alembic_migration_0006_backfills_created_at_and_downgrades(tmp_path, monkeypatch):
    db_file = tmp_path / "migration_0006.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr("app.config.settings.database_url", db_url)

    alembic_cfg = AlembicConfig("alembic.ini")
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    # Upgrade to 0005 and insert a pre-existing row
    command.upgrade(alembic_cfg, "0005_user_journal_prefs")
    eng = create_engine(db_url)
    try:
        with eng.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO todonode (title, is_list, is_completed, position) "
                    "VALUES ('Legacy List', 1, 0, 0)"
                )
            )
    finally:
        eng.dispose()

    # Upgrade to 0006 -> backfills created_at and adds completed_at
    command.upgrade(alembic_cfg, "head")
    eng = create_engine(db_url)
    try:
        cols = {col["name"] for col in inspect(eng).get_columns("todonode")}
        assert "created_at" in cols
        assert "completed_at" in cols
        with eng.begin() as conn:
            row = conn.execute(text("SELECT created_at, completed_at FROM todonode")).first()
            assert row is not None
            assert row[0] is not None
            assert row[1] is None
            conn.execute(
                text(
                    "INSERT INTO todonode (title, is_list, is_completed, position, created_at) "
                    "VALUES (:title, 0, 0, 1, :created_at)"
                ),
                {"title": "L" * 400, "created_at": datetime.now(timezone.utc).isoformat()},
            )
    finally:
        eng.dispose()

    # Downgrade cleanly back to 0005 (truncating >255-char titles safely)
    command.downgrade(alembic_cfg, "0005_user_journal_prefs")
    eng = create_engine(db_url)
    try:
        cols_down = {col["name"] for col in inspect(eng).get_columns("todonode")}
        assert "created_at" not in cols_down
        assert "completed_at" not in cols_down
        with eng.connect() as conn:
            lengths = [r[0] for r in conn.execute(text("SELECT LENGTH(title) FROM todonode")).all()]
            assert max(lengths) <= 255
    finally:
        eng.dispose()
