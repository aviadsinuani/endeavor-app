from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, select

from app.auth import hash_agent_api_key
from app.database import get_session
from app.main import app
from app.models import AgentActionProposal, AgentApiKey, TodoNode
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


def _register(client: TestClient, email: str, tz: str = "Asia/Jerusalem") -> int:
    resp = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "display_name": "Commander",
            "password": "password123",
            "timezone": tz,
        },
    )
    assert resp.status_code == 201
    return resp.json()["user"]["id"]


def _make_fake_calendar_service():
    service = MagicMock()
    events_api = MagicMock()
    service.events.return_value = events_api

    events_api.list.return_value.execute.return_value = {
        "items": [
            {
                "id": "cal-ev-1",
                "summary": "Shabbat Dinner",
                "start": {"dateTime": "2026-12-29T18:00:00Z"},
                "end": {"dateTime": "2026-12-29T20:00:00Z"},
                "htmlLink": "https://calendar.google.com/ev1",
            }
        ]
    }
    events_api.insert.return_value.execute.return_value = {
        "id": "cal-created-99",
        "summary": "Deep Work Block",
        "description": "Added by Librarian",
        "location": "",
        "start": {"dateTime": "2026-12-30T09:00:00Z"},
        "end": {"dateTime": "2026-12-30T10:30:00Z"},
        "htmlLink": "https://calendar.google.com/ev99",
    }
    events_api.patch.return_value.execute.return_value = {
        "id": "cal-ev-1",
        "summary": "Updated Shabbat Dinner",
        "start": {"dateTime": "2026-12-29T18:30:00Z"},
        "end": {"dateTime": "2026-12-29T20:30:00Z"},
    }
    events_api.delete.return_value.execute.return_value = {}
    return service


def test_agent_key_lifecycle_hashing_bearer_auth_and_tenant_isolation(test_env):
    make_client, engine = test_env
    client_a = make_client()
    client_b = make_client()
    anon = make_client()
    _register(client_a, "agent.alice@example.com")
    _register(client_b, "agent.bob@example.com")

    # Mint key -> plaintext returned ONCE, SHA-256 stored in DB
    create_resp = client_a.post(
        "/api/account/agent-keys",
        json={"name": "Wiki Librarian", "require_review": True},
    )
    assert create_resp.status_code == 201
    assert "no-store" in create_resp.headers.get("cache-control", "")
    created = create_resp.json()
    raw_key = created["api_key"]
    key_id = created["id"]
    assert raw_key.startswith("endv_")
    assert created["key_prefix"] == raw_key[:13]
    assert created["require_review"] is True

    with Session(engine) as session:
        row = session.get(AgentApiKey, key_id)
        assert row is not None
        assert row.key_hash == hash_agent_api_key(raw_key)
        assert raw_key not in row.key_hash

    # Listing keys never returns plaintext secret
    list_resp = client_a.get("/api/account/agent-keys")
    assert list_resp.status_code == 200
    assert "no-store" in list_resp.headers.get("cache-control", "")
    keys_list = list_resp.json()
    assert len(keys_list) == 1
    assert "api_key" not in keys_list[0]
    assert keys_list[0]["last_used_at"] is None

    # /api/agent/context rejects session cookie alone (401 WITHOUT X-App-Auth-Required)
    cookie_only = client_a.get("/api/agent/context")
    assert cookie_only.status_code == 401
    assert cookie_only.headers.get("X-App-Auth-Required") is None

    # Bad bearer token -> 401 without app logout header
    bad_bearer = anon.get(
        "/api/agent/context", headers={"Authorization": "Bearer endv_invalid_token_1234567890"}
    )
    assert bad_bearer.status_code == 401
    assert bad_bearer.headers.get("X-App-Auth-Required") is None

    # Valid bearer token works & updates last_used_at
    ctx_resp = anon.get(
        "/api/agent/context", headers={"Authorization": f"Bearer {raw_key}"}
    )
    assert ctx_resp.status_code == 200
    assert "no-store" in ctx_resp.headers.get("cache-control", "")
    ctx = ctx_resp.json()
    assert ctx["timezone"] == "Asia/Jerusalem"
    assert ctx["calendar_connected"] is False
    assert ctx["upcoming_events"] == []

    list_after = client_a.get("/api/account/agent-keys").json()
    assert list_after[0]["last_used_at"] is not None

    # Tenant isolation: Bob cannot see, modify, or revoke Alice's key
    assert client_b.get("/api/account/agent-keys").json() == []
    assert (
        client_b.patch(
            f"/api/account/agent-keys/{key_id}", json={"require_review": False}
        ).status_code
        == 404
    )
    assert client_b.delete(f"/api/account/agent-keys/{key_id}").status_code == 404

    # Revoking key immediately invalidates Bearer auth
    del_resp = client_a.delete(f"/api/account/agent-keys/{key_id}")
    assert del_resp.status_code == 204
    revoked_ctx = anon.get(
        "/api/agent/context", headers={"Authorization": f"Bearer {raw_key}"}
    )
    assert revoked_ctx.status_code == 401


def test_agent_scope_enforcement(test_env):
    make_client, _engine = test_env
    user_client = make_client()
    agent_client = make_client()
    _register(user_client, "scopes@example.com")

    readonly_key = user_client.post(
        "/api/account/agent-keys",
        json={"name": "ReadOnly Agent", "scopes": ["todos:read"]},
    ).json()["api_key"]
    headers = {"Authorization": f"Bearer {readonly_key}"}

    assert agent_client.get("/api/agent/context", headers=headers).status_code == 200
    assert (
        agent_client.post(
            "/api/agent/actions",
            headers=headers,
            json={
                "actions": [
                    {
                        "type": "todo_create",
                        "title": "Blocked List",
                        "is_list": True,
                        "reason": "Need write scope",
                    }
                ]
            },
        ).status_code
        == 403
    )
    assert (
        agent_client.post(
            "/api/agent/missions",
            headers=headers,
            json={
                "cadence": "daily",
                "period": "2026-12-28",
                "missions": [{"title": "Stretch", "reason": "Health"}],
            },
        ).status_code
        == 403
    )

    todo_only_key = user_client.post(
        "/api/account/agent-keys",
        json={"name": "TodoWriter", "scopes": ["todos:read", "todos:write"]},
    ).json()["api_key"]
    cal_blocked = agent_client.post(
        "/api/agent/actions",
        headers={"Authorization": f"Bearer {todo_only_key}"},
        json={
            "actions": [
                {
                    "type": "calendar_create",
                    "summary": "No Cal Scope",
                    "start": "2026-12-30T09:00:00Z",
                    "end": "2026-12-30T10:00:00Z",
                    "reason": "Testing calendar:write scope check",
                }
            ]
        },
    )
    assert cal_blocked.status_code == 403


def test_require_review_sandbox_and_proposal_approval_dismissal(test_env):
    make_client, _engine = test_env
    user_client = make_client()
    agent_client = make_client()
    _register(user_client, "sandbox@example.com")

    # User creates their own personal list + task
    user_list_id = user_client.post(
        "/api/todos", json={"title": "Personal Errands", "is_list": True}
    ).json()["id"]
    user_task_id = user_client.post(
        "/api/todos", json={"parent_id": user_list_id, "title": "Buy milk"}
    ).json()["id"]

    # Mint key with require_review=True (default)
    api_key = user_client.post(
        "/api/account/agent-keys",
        json={"name": "Wiki Librarian", "require_review": True},
    ).json()["api_key"]
    headers = {"Authorization": f"Bearer {api_key}"}

    # 1. Creating a new AI root list auto-applies immediately
    res_list = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_create",
                    "title": "Librarian Suggestions",
                    "is_list": True,
                    "reason": "From [[wiki/projects/endeavor]]",
                }
            ]
        },
    )
    assert res_list.status_code == 200
    body_list = res_list.json()
    assert body_list["applied"] == 1
    assert body_list["pending"] == 0
    ai_list_id = body_list["results"][0]["result"]["id"]
    assert body_list["results"][0]["result"]["created_by"] == "agent"

    # 2. Mixed batch:
    #    - Create task inside AI list -> auto-applied!
    #    - Create task inside User list -> queued as pending!
    #    - Update User task -> queued as pending!
    #    - Create Calendar event -> queued as pending!
    mixed = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_create",
                    "parent_id": ai_list_id,
                    "title": "Read SQLite WAL docs",
                    "reason": "Suggested from [[wiki/topics/sqlite-wal]]",
                },
                {
                    "type": "todo_create",
                    "parent_id": user_list_id,
                    "title": "Pick up dry cleaning",
                    "reason": "Mentioned in [[2026-12-27]]",
                },
                {
                    "type": "todo_update",
                    "node_id": user_task_id,
                    "title": "Buy oat milk",
                    "reason": "Preference noted in vault",
                },
                {
                    "type": "calendar_create",
                    "summary": "Deep Work Block",
                    "start": "2026-12-30T09:00:00Z",
                    "end": "2026-12-30T10:30:00Z",
                    "reason": "Focus session for Endeavor",
                },
            ]
        },
    )
    assert mixed.status_code == 200
    mixed_data = mixed.json()
    assert mixed_data["applied"] == 1
    assert mixed_data["pending"] == 3
    assert mixed_data["failed"] == 0

    ai_task_id = mixed_data["results"][0]["result"]["id"]
    todo_create_prop_id = mixed_data["results"][1]["proposal_id"]
    todo_update_prop_id = mixed_data["results"][2]["proposal_id"]
    cal_create_prop_id = mixed_data["results"][3]["proposal_id"]

    # AI can also directly edit & delete its own AI-created task under require_review=True
    ai_self_edit = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_update",
                    "node_id": ai_task_id,
                    "title": "Read SQLite WAL docs (Section 2)",
                    "reason": "Refining own AI task",
                }
            ]
        },
    )
    assert ai_self_edit.status_code == 200
    assert ai_self_edit.json()["applied"] == 1

    # User list still has only "Buy milk" (queued actions did NOT mutate it yet)
    user_items = user_client.get(f"/api/todos?parent_id={user_list_id}").json()["items"]
    assert [i["title"] for i in user_items] == ["Buy milk"]

    # Context includes all 3 pending proposals so the agent avoids duplicates
    ctx = agent_client.get("/api/agent/context", headers=headers).json()
    assert len(ctx["pending_proposals"]) == 3

    # User reviews proposals: approve todo_create, dismiss todo_update, approve calendar_create
    pending_list = user_client.get("/api/account/agent-proposals?status=pending").json()
    assert len(pending_list) == 3

    app_todo = user_client.post(
        f"/api/account/agent-proposals/{todo_create_prop_id}/approve"
    )
    assert app_todo.status_code == 200
    assert app_todo.json()["proposal"]["status"] == "approved"
    assert app_todo.json()["result"]["title"] == "Pick up dry cleaning"

    user_items_after = user_client.get(f"/api/todos?parent_id={user_list_id}").json()["items"]
    assert {i["title"] for i in user_items_after} == {"Buy milk", "Pick up dry cleaning"}

    dis_todo = user_client.post(
        f"/api/account/agent-proposals/{todo_update_prop_id}/dismiss"
    )
    assert dis_todo.status_code == 200
    assert dis_todo.json()["status"] == "dismissed"
    # Re-approving a dismissed proposal returns 409 Conflict
    assert (
        user_client.post(
            f"/api/account/agent-proposals/{todo_update_prop_id}/approve"
        ).status_code
        == 409
    )

    fake_cal = _make_fake_calendar_service()
    with patch("app.services.agent_service.get_calendar_service", return_value=fake_cal):
        app_cal = user_client.post(
            f"/api/account/agent-proposals/{cal_create_prop_id}/approve"
        )
    assert app_cal.status_code == 200
    assert app_cal.json()["proposal"]["status"] == "approved"
    assert app_cal.json()["result"]["id"] == "cal-created-99"
    fake_cal.events.return_value.insert.assert_called_once()


def test_free_range_mode_execution_and_safety_caps(test_env):
    make_client, _engine = test_env
    user_client = make_client()
    agent_client = make_client()
    _register(user_client, "freerange@example.com")

    user_list_id = user_client.post(
        "/api/todos", json={"title": "Work", "is_list": True}
    ).json()["id"]
    user_task_id = user_client.post(
        "/api/todos", json={"parent_id": user_list_id, "title": "Draft RFC"}
    ).json()["id"]

    created_key = user_client.post(
        "/api/account/agent-keys",
        json={"name": "Free Range Librarian", "require_review": True},
    ).json()
    key_id = created_key["id"]
    raw_key = created_key["api_key"]
    headers = {"Authorization": f"Bearer {raw_key}"}

    # Toggle to Free Range via PATCH /api/account/agent-keys/{key_id}
    patched = user_client.patch(
        f"/api/account/agent-keys/{key_id}", json={"require_review": False}
    )
    assert patched.status_code == 200
    assert patched.json()["require_review"] is False

    # Direct execution on user list AND Google Calendar
    fake_cal = _make_fake_calendar_service()
    with patch("app.services.agent_service.get_calendar_service", return_value=fake_cal):
        res = agent_client.post(
            "/api/agent/actions",
            headers=headers,
            json={
                "actions": [
                    {
                        "type": "todo_update",
                        "node_id": user_task_id,
                        "is_completed": True,
                        "reason": "Completed in [[2026-12-28]]",
                    },
                    {
                        "type": "calendar_create",
                        "summary": "Deep Work Block",
                        "start": "2026-12-30T09:00:00Z",
                        "end": "2026-12-30T10:30:00Z",
                        "reason": "Scheduled in Free Range mode",
                    },
                ]
            },
        )
    assert res.status_code == 200
    data = res.json()
    assert data["applied"] == 2
    assert data["pending"] == 0
    assert data["results"][0]["result"]["is_completed"] is True
    assert data["results"][1]["result"]["id"] == "cal-created-99"

    # Safety cap: >5 deletes in a single batch is rejected with 400
    too_many_deletes = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {"type": "todo_delete", "node_id": i, "reason": "Bulk cleanup"}
                for i in range(1, 7)
            ]
        },
    )
    assert too_many_deletes.status_code == 400

    # Non-empty user list delete blocked unless allow_non_empty_list_delete=True
    blocked_del = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_delete",
                    "node_id": user_list_id,
                    "reason": "Trying to delete non-empty user list",
                }
            ]
        },
    )
    assert blocked_del.status_code == 200
    assert blocked_del.json()["failed"] == 1
    assert "allow_non_empty_list_delete" in blocked_del.json()["results"][0]["error"]
    # List still exists!
    assert user_client.get(f"/api/todos?parent_id={user_list_id}").status_code == 200

    # With allow_non_empty_list_delete=True it succeeds
    allowed_del = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_delete",
                    "node_id": user_list_id,
                    "allow_non_empty_list_delete": True,
                    "reason": "Explicitly authorized list cleanup",
                }
            ]
        },
    )
    assert allowed_del.status_code == 200
    assert allowed_del.json()["applied"] == 1
    assert user_client.get(f"/api/todos?parent_id={user_list_id}").status_code == 404


def test_agent_missions_idempotency_rotation_and_todos_visibility(test_env):
    make_client, _engine = test_env
    user_client = make_client()
    agent_client = make_client()
    _register(user_client, "missions@example.com")

    # Regular user list
    user_client.post("/api/todos", json={"title": "Regular List", "is_list": True})

    api_key = user_client.post(
        "/api/account/agent-keys", json={"name": "Mission Planner"}
    ).json()["api_key"]
    headers = {"Authorization": f"Bearer {api_key}"}

    # Push Daily & Weekly missions
    daily_push = agent_client.post(
        "/api/agent/missions",
        headers=headers,
        json={
            "cadence": "daily",
            "period": "2026-12-28",
            "missions": [
                {
                    "title": "Walk 30 minutes",
                    "reason": "Energy habit from [[wiki/topics/health]]",
                },
                {
                    "title": "Review Phase 23A",
                    "reason": "Active goal in [[wiki/projects/endeavor]]",
                    "due_date": "2026-12-28",
                },
            ],
        },
    )
    assert daily_push.status_code == 200
    dp = daily_push.json()
    assert dp["created_count"] == 2
    assert dp["skipped_existing"] is False
    assert dp["rotated_count"] == 0
    assert dp["bucket"]["mission_period"] == "2026-12-28"
    assert dp["bucket"]["total_tasks"] == 2

    # Regular GET /api/todos at root hides mission roots so My Lists stays clean!
    root_items = user_client.get("/api/todos").json()["items"]
    assert [i["title"] for i in root_items] == ["Regular List"]

    # GET /api/todos/missions returns all 3 buckets with tasks & completion stats
    missions = user_client.get("/api/todos/missions").json()
    assert missions["daily"]["total_tasks"] == 2
    assert missions["daily"]["completed_tasks"] == 0
    assert missions["daily"]["tasks"][0]["agent_reason"] is not None
    assert missions["weekly"]["list_id"] is None
    assert missions["monthly"]["list_id"] is None

    # Completing a mission task via standard PATCH /api/todos/{id} updates completion stats
    first_mission_id = missions["daily"]["tasks"][0]["id"]
    toggle_resp = user_client.patch(
        f"/api/todos/{first_mission_id}", json={"is_completed": True}
    )
    assert toggle_resp.status_code == 200
    missions_after = user_client.get("/api/todos/missions").json()
    assert missions_after["daily"]["completed_tasks"] == 1
    assert missions_after["daily"]["completion_percent"] == 50

    # Idempotency: pushing the same period again skips duplicating
    dup_push = agent_client.post(
        "/api/agent/missions",
        headers=headers,
        json={
            "cadence": "daily",
            "period": "2026-12-28",
            "missions": [{"title": "Should not duplicate", "reason": "Dup test"}],
        },
    )
    assert dup_push.status_code == 200
    assert dup_push.json()["skipped_existing"] is True
    assert dup_push.json()["created_count"] == 0
    assert dup_push.json()["bucket"]["total_tasks"] == 2

    # Rotation: pushing next day with replace_previous=True rotates out prior missions
    next_day = agent_client.post(
        "/api/agent/missions",
        headers=headers,
        json={
            "cadence": "daily",
            "period": "2026-12-29",
            "missions": [{"title": "Morning mobility", "reason": "New day routine"}],
            "replace_previous": True,
        },
    )
    assert next_day.status_code == 200
    nd = next_day.json()
    assert nd["skipped_existing"] is False
    assert nd["rotated_count"] == 2
    assert nd["created_count"] == 1
    assert [t["title"] for t in nd["bucket"]["tasks"]] == ["Morning mobility"]
    assert nd["bucket"]["mission_period"] == "2026-12-29"


def test_alembic_migration_0008_upgrade_and_downgrade(tmp_path, monkeypatch):
    from app.config import settings

    db_path = tmp_path / "mig0008.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setattr(settings, "database_url", db_url)

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = AlembicConfig(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    # Upgrade to 0007 and seed existing user + todo row
    command.upgrade(alembic_cfg, "0007_user_wiki_prefs")
    eng = create_engine(db_url)
    now_iso = datetime.now(timezone.utc).isoformat()
    with eng.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, password_hash, timezone, token_version, created_at) "
                "VALUES (1, 'legacy@example.com', 'Legacy', 'hash', 'UTC', 1, :now)"
            ),
            {"now": now_iso},
        )
        conn.execute(
            text(
                "INSERT INTO todonode (id, user_id, parent_id, title, is_list, is_completed, position, created_at) "
                "VALUES (10, 1, NULL, 'Existing List', 1, 0, 0, :now)"
            ),
            {"now": now_iso},
        )

    # Upgrade to 0008 (head) and verify new columns, defaults, and tables
    command.upgrade(alembic_cfg, "0008_agent_keys_missions")
    insp = inspect(eng)
    tables = set(insp.get_table_names())
    assert "agent_api_keys" in tables
    assert "agent_action_proposals" in tables
    todo_cols = {c["name"] for c in insp.get_columns("todonode")}
    assert {
        "created_by",
        "is_mission_root",
        "mission_cadence",
        "mission_period",
        "agent_reason",
    }.issubset(todo_cols)

    with eng.connect() as conn:
        row = conn.execute(
            text("SELECT title, created_by, is_mission_root FROM todonode WHERE id = 10")
        ).first()
        assert row is not None
        assert row[0] == "Existing List"
        assert row[1] == "user"
        assert bool(row[2]) is False

    # Downgrade back to 0007 cleanly preserving existing TodoNode row
    command.downgrade(alembic_cfg, "0007_user_wiki_prefs")
    insp_after = inspect(eng)
    tables_after = set(insp_after.get_table_names())
    assert "agent_api_keys" not in tables_after
    assert "agent_action_proposals" not in tables_after
    with eng.connect() as conn:
        row_after = conn.execute(
            text("SELECT title FROM todonode WHERE id = 10")
        ).first()
        assert row_after is not None and row_after[0] == "Existing List"
    eng.dispose()


def test_sandbox_subtree_delete_and_mission_root_protection(test_env):
    make_client, _engine = test_env
    user_client = make_client()
    agent_client = make_client()
    _register(user_client, "hardening@example.com")

    key_data = user_client.post(
        "/api/account/agent-keys",
        json={"name": "Sandbox Agent", "require_review": True},
    ).json()
    key_id = key_data["id"]
    headers = {"Authorization": f"Bearer {key_data['api_key']}"}

    # 1. Agent creates an AI-owned list; user adds a user-owned task inside it
    ai_list_id = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_create",
                    "title": "AI Project",
                    "is_list": True,
                    "reason": "Created by AI",
                }
            ]
        },
    ).json()["results"][0]["result"]["id"]

    user_task_resp = user_client.post(
        "/api/todos",
        json={"parent_id": ai_list_id, "title": "My hand-written note"},
    )
    assert user_task_resp.status_code == 201

    # In Review mode, deleting the AI list containing a user-owned descendant MUST queue for review!
    del_review = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_delete",
                    "node_id": ai_list_id,
                    "reason": "Attempt silent cascade delete",
                }
            ]
        },
    ).json()
    assert del_review["pending"] == 1
    assert del_review["applied"] == 0
    assert user_client.get(f"/api/todos?parent_id={ai_list_id}").status_code == 200

    # Switch to Free Range: deleting the AI list with a user descendant still requires allow_non_empty_list_delete=True
    user_client.patch(f"/api/account/agent-keys/{key_id}", json={"require_review": False})
    del_fr_blocked = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "todo_delete",
                    "node_id": ai_list_id,
                    "reason": "Free Range without explicit flag",
                }
            ]
        },
    ).json()
    assert del_fr_blocked["failed"] == 1
    assert "allow_non_empty_list_delete" in del_fr_blocked["results"][0]["error"]
    assert user_client.get(f"/api/todos?parent_id={ai_list_id}").status_code == 200

    # 2. Push Daily mission to create a system mission root, then verify isolation & protection
    mission_push = agent_client.post(
        "/api/agent/missions",
        headers=headers,
        json={
            "cadence": "daily",
            "period": "2026-12-28",
            "missions": [{"title": "Walk outside", "reason": "Habit"}],
        },
    ).json()
    mission_root_id = mission_push["list_id"]

    # Context.todos MUST exclude mission roots and their descendants
    ctx = agent_client.get("/api/agent/context", headers=headers).json()
    todo_titles = {node["title"] for node in ctx["todos"]}
    assert "AI Project" in todo_titles
    assert "Daily Missions" not in todo_titles

    # /api/agent/actions cannot create inside, rename, or move items into a mission root
    user_list_id = user_client.post(
        "/api/todos", json={"title": "Regular Root", "is_list": True}
    ).json()["id"]
    for req_review in (True, False):
        user_client.patch(
            f"/api/account/agent-keys/{key_id}", json={"require_review": req_review}
        )
        blocked = agent_client.post(
            "/api/agent/actions",
            headers=headers,
            json={
                "actions": [
                    {
                        "type": "todo_create",
                        "parent_id": mission_root_id,
                        "title": "Injected mission",
                        "reason": "Bypass missions:write",
                    },
                    {
                        "type": "todo_update",
                        "node_id": mission_root_id,
                        "title": "Hijacked Missions",
                        "reason": "Rename mission root",
                    },
                    {
                        "type": "todo_update",
                        "node_id": user_list_id,
                        "parent_id": mission_root_id,
                        "reason": "Move list into mission root",
                    },
                ]
            },
        ).json()
        assert blocked["applied"] == 0
        assert blocked["pending"] == 0
        assert blocked["failed"] == 3

    # User PATCH /api/todos/{mission_root_id} also rejects moving a mission root under another list
    move_root = user_client.patch(
        f"/api/todos/{mission_root_id}", json={"parent_id": user_list_id}
    )
    assert move_root.status_code == 400


def test_proposal_transient_calendar_revert_atomic_lock_and_soft_revoke(test_env):
    from app.google_calendar import GoogleCalendarNotAuthenticatedError

    make_client, engine = test_env
    user_client = make_client()
    agent_client = make_client()
    _register(user_client, "calretry@example.com")

    key_data = user_client.post(
        "/api/account/agent-keys",
        json={"name": "Calendar Agent", "require_review": True},
    ).json()
    key_id = key_data["id"]
    headers = {"Authorization": f"Bearer {key_data['api_key']}"}

    # Queue a calendar create proposal
    queued = agent_client.post(
        "/api/agent/actions",
        headers=headers,
        json={
            "actions": [
                {
                    "type": "calendar_create",
                    "summary": "Deep Work",
                    "start": "2026-12-30T09:00:00Z",
                    "end": "2026-12-30T10:30:00Z",
                    "reason": "Planned from vault",
                }
            ]
        },
    ).json()
    proposal_id = queued["results"][0]["proposal_id"]

    # Approving while Calendar is disconnected returns 401 AND reverts proposal to pending!
    with patch(
        "app.services.agent_service.get_calendar_service",
        side_effect=GoogleCalendarNotAuthenticatedError("Reconnect Calendar"),
    ):
        err_resp = user_client.post(
            f"/api/account/agent-proposals/{proposal_id}/approve"
        )
    assert err_resp.status_code == 401

    pending_rows = user_client.get("/api/account/agent-proposals?status=pending").json()
    assert len(pending_rows) == 1
    assert pending_rows[0]["id"] == proposal_id
    assert pending_rows[0]["status"] == "pending"
    assert "Reconnect Calendar" in (pending_rows[0]["error_detail"] or "")

    # If a proposal is already claimed as 'processing', concurrent approve gets 409 Conflict
    with Session(engine) as session:
        prop_row = session.get(AgentActionProposal, proposal_id)
        assert prop_row is not None
        prop_row.status = "processing"
        session.add(prop_row)
        session.commit()
    assert (
        user_client.post(
            f"/api/account/agent-proposals/{proposal_id}/approve"
        ).status_code
        == 409
    )

    # Revert to pending and retry with connected Calendar -> succeeds cleanly!
    with Session(engine) as session:
        prop_row = session.get(AgentActionProposal, proposal_id)
        assert prop_row is not None
        prop_row.status = "pending"
        session.add(prop_row)
        session.commit()

    fake_cal = _make_fake_calendar_service()
    with patch("app.services.agent_service.get_calendar_service", return_value=fake_cal):
        ok_resp = user_client.post(
            f"/api/account/agent-proposals/{proposal_id}/approve"
        )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["proposal"]["status"] == "approved"

    # Soft-revoking the key blocks Bearer auth & hides from list, while preserving agent_key_id on proposal!
    assert user_client.delete(f"/api/account/agent-keys/{key_id}").status_code == 204
    assert user_client.get("/api/account/agent-keys").json() == []
    assert agent_client.get("/api/agent/context", headers=headers).status_code == 401

    with Session(engine) as session:
        key_row = session.get(AgentApiKey, key_id)
        prop_row = session.get(AgentActionProposal, proposal_id)
        assert key_row is not None and key_row.is_revoked is True
        assert prop_row is not None and prop_row.agent_key_id == key_id


def test_user_manage_missions_add_swap_replace_isolation_and_shabbat_period(test_env):
    from datetime import datetime, timezone
    from app.services.agent_service import resolve_default_mission_period

    make_client, _engine = test_env
    alice = make_client()
    bob = make_client()
    _register(alice, "missions-alice@example.com")
    _register(bob, "missions-bob@example.com")

    # 1. Verify Shabbat-anchored Saturday week & timezone period resolution
    assert (
        resolve_default_mission_period(
            "daily",
            "Asia/Jerusalem",
            now_utc=datetime(2026, 12, 30, 22, 30, tzinfo=timezone.utc),
        )
        == "2026-12-31"
    )
    assert (
        resolve_default_mission_period(
            "weekly",
            "UTC",
            now_utc=datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc),  # Wednesday
        )
        == "shabbat-2026-12-26"
    )
    assert (
        resolve_default_mission_period(
            "weekly",
            "UTC",
            now_utc=datetime(2026, 12, 26, 9, 0, tzinfo=timezone.utc),  # Saturday
        )
        == "shabbat-2026-12-26"
    )
    assert (
        resolve_default_mission_period(
            "weekly",
            "UTC",
            now_utc=datetime(2026, 12, 25, 18, 0, tzinfo=timezone.utc),  # Friday
        )
        == "shabbat-2026-12-19"
    )
    assert (
        resolve_default_mission_period(
            "monthly",
            "UTC",
            now_utc=datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc),
        )
        == "2026-12"
    )

    # 2. mode="add" creates cadence root, auto-resolves period, and appends without deleting
    add_res = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "daily",
            "mode": "add",
            "missions": [
                {"title": "Morning stretch", "reason": "Energy"},
                {"title": "Review inbox", "reason": "Clarity", "due_date": "2026-12-31"},
            ],
        },
    )
    assert add_res.status_code == 200
    assert add_res.headers.get("cache-control") == "no-store"
    daily = add_res.json()["daily"]
    assert daily["total_tasks"] == 2
    assert daily["mission_period"] is not None
    assert [t["title"] for t in daily["tasks"]] == ["Morning stretch", "Review inbox"]

    # Root /api/todos must still hide system mission roots
    assert alice.get("/api/todos").json()["items"] == []

    # Second add appends to existing list
    add_more = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "daily",
            "mode": "add",
            "missions": [{"title": "Evening walk", "reason": "Wind down"}],
        },
    )
    assert add_more.status_code == 200
    daily_tasks = add_more.json()["daily"]["tasks"]
    assert [t["title"] for t in daily_tasks] == [
        "Morning stretch",
        "Review inbox",
        "Evening walk",
    ]
    second_id = daily_tasks[1]["id"]
    second_pos = daily_tasks[1]["position"]

    # Complete the second mission, then swap it -> resets is_completed/completed_at & preserves position
    assert alice.patch(f"/api/todos/{second_id}", json={"is_completed": True}).status_code == 200
    swap_res = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "daily",
            "mode": "swap",
            "replace_node_id": second_id,
            "missions": [{"title": "Deep work block", "reason": "Higher leverage"}],
        },
    )
    assert swap_res.status_code == 200
    swapped_tasks = swap_res.json()["daily"]["tasks"]
    swapped_item = next(t for t in swapped_tasks if t["id"] == second_id)
    assert swapped_item["title"] == "Deep work block"
    assert swapped_item["agent_reason"] == "Higher leverage"
    assert swapped_item["position"] == second_pos
    assert swapped_item["is_completed"] is False
    assert swapped_item["completed_at"] is None

    # 3. Swap validation & tenant isolation
    # Regular non-mission task rejected with 400
    reg_list = alice.post("/api/todos", json={"title": "Work", "is_list": True}).json()
    reg_task = alice.post(
        "/api/todos", json={"parent_id": reg_list["id"], "title": "Normal task"}
    ).json()
    assert (
        alice.post(
            "/api/todos/missions",
            json={
                "cadence": "daily",
                "mode": "swap",
                "replace_node_id": reg_task["id"],
                "missions": [{"title": "Hijack", "reason": "Nope"}],
            },
        ).status_code
        == 400
    )

    # Wrong cadence rejected with 400 (after creating weekly root)
    weekly_add = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "weekly",
            "mode": "add",
            "missions": [{"title": "Plan Shabbat", "reason": "Routine"}],
        },
    )
    assert weekly_add.status_code == 200
    assert (weekly_add.json()["weekly"]["mission_period"] or "").startswith("shabbat-")
    assert (
        alice.post(
            "/api/todos/missions",
            json={
                "cadence": "weekly",
                "mode": "swap",
                "replace_node_id": second_id,
                "missions": [{"title": "Wrong cadence", "reason": "Nope"}],
            },
        ).status_code
        == 400
    )

    # Cross-user swap rejected with 404
    bob.post(
        "/api/todos/missions",
        json={
            "cadence": "daily",
            "mode": "add",
            "missions": [{"title": "Bob mission", "reason": "Bob"}],
        },
    )
    assert (
        bob.post(
            "/api/todos/missions",
            json={
                "cadence": "daily",
                "mode": "swap",
                "replace_node_id": second_id,
                "missions": [{"title": "Cross tenant", "reason": "Nope"}],
            },
        ).status_code
        == 404
    )

    # Missing replace_node_id or >1 mission on swap rejected with 422
    assert (
        alice.post(
            "/api/todos/missions",
            json={
                "cadence": "daily",
                "mode": "swap",
                "missions": [{"title": "Missing ID", "reason": "Err"}],
            },
        ).status_code
        == 422
    )
    assert (
        alice.post(
            "/api/todos/missions",
            json={
                "cadence": "daily",
                "mode": "swap",
                "replace_node_id": second_id,
                "missions": [
                    {"title": "One", "reason": "r1"},
                    {"title": "Two", "reason": "r2"},
                ],
            },
        ).status_code
        == 422
    )

    # 4. mode="replace" atomically replaces all items in that cadence
    replace_res = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "daily",
            "mode": "replace",
            "period": "2027-01-01",
            "missions": [{"title": "Fresh start", "reason": "New year"}],
        },
    )
    assert replace_res.status_code == 200
    replaced_daily = replace_res.json()["daily"]
    assert replaced_daily["mission_period"] == "2027-01-01"
    assert [t["title"] for t in replaced_daily["tasks"]] == ["Fresh start"]

    # 5. mode="replace" with empty missions=[] clears the cadence cleanly
    clear_res = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "daily",
            "mode": "replace",
            "missions": [],
        },
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["daily"]["tasks"] == []

    # Clearing a cadence with no root yet does not create an empty ghost root
    clear_empty_res = alice.post(
        "/api/todos/missions",
        json={
            "cadence": "monthly",
            "mode": "replace",
            "missions": [],
        },
    )
    assert clear_empty_res.status_code == 200
    assert clear_empty_res.json()["monthly"]["list_id"] is None
    assert clear_empty_res.json()["monthly"]["tasks"] == []

    # mode="add" with empty missions=[] is still rejected with 422
    assert (
        alice.post(
            "/api/todos/missions",
            json={
                "cadence": "daily",
                "mode": "add",
                "missions": [],
            },
        ).status_code
        == 422
    )
