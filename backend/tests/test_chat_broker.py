from datetime import datetime, timezone
from pathlib import Path

from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, select

from app.database import get_session
from app.main import app
from app.models import OAuthToken
from app.rate_limit import limiter
from app.services.llm_chat_broker import LLM_CHAT_PROVIDER_KEY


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


def _register(client: TestClient, email: str) -> dict:
    resp = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "display_name": "Messenger",
            "password": "password123",
        },
    )
    assert resp.status_code == 201
    return resp.json()


def test_chat_prefs_defaults_patch_export_isolation_and_validation(test_env):
    make_client, _ = test_env
    client_a = make_client()
    client_b = make_client()
    anon = make_client()

    reg_a = _register(client_a, "chatprefs.alice@example.com")
    _register(client_b, "chatprefs.bob@example.com")

    expected_default = {
        "theme": "default",
        "stage_collapsed": False,
        "auto_apply_safe": False,
        "autonomy_mode": "review",
        "fallback_instructions": "",
    }
    assert reg_a["user"]["chat_prefs"] == expected_default
    assert client_a.get("/api/auth/me").json()["user"]["chat_prefs"] == expected_default

    # Unauthenticated PATCH -> 401 WITH X-App-Auth-Required: 1
    unauth = anon.patch("/api/account/chat-preferences", json={"theme": "reinette"})
    assert unauth.status_code == 401
    assert unauth.headers.get("X-App-Auth-Required") == "1"

    # All 9 approved smooth styles are accepted
    for theme in (
        "default",
        "medieval",
        "monk",
        "reinette",
        "crane",
        "azik",
        "doll",
        "hela",
        "lantern",
    ):
        r = client_a.patch("/api/account/chat-preferences", json={"theme": theme})
        assert r.status_code == 200
        assert "no-store" in r.headers.get("cache-control", "")
        assert r.json()["chat_prefs"]["theme"] == theme

    # Partial merges preserve existing fields and allow clearing fallback_instructions
    r1 = client_a.patch(
        "/api/account/chat-preferences",
        json={
            "theme": "crane",
            "stage_collapsed": True,
            "auto_apply_safe": True,
            "fallback_instructions": "- Always respond concisely in Hebrew or English.",
        },
    )
    assert r1.status_code == 200
    expected_merged = {
        "theme": "crane",
        "stage_collapsed": True,
        "auto_apply_safe": True,
        "autonomy_mode": "safe_auto",
        "fallback_instructions": "- Always respond concisely in Hebrew or English.",
    }
    assert r1.json()["chat_prefs"] == expected_merged
    assert client_a.get("/api/auth/me").json()["user"]["chat_prefs"] == expected_merged

    # Export includes chat_prefs
    exp = client_a.get("/api/account/export")
    assert exp.status_code == 200
    assert exp.json()["account"]["chat_prefs"] == expected_merged

    # Partial update of one field keeps others intact
    r2 = client_a.patch(
        "/api/account/chat-preferences", json={"fallback_instructions": ""}
    )
    assert r2.status_code == 200
    assert r2.json()["chat_prefs"] == {
        **expected_merged,
        "fallback_instructions": "",
    }

    # User B remains untouched
    assert client_b.get("/api/auth/me").json()["user"]["chat_prefs"] == expected_default

    # Invalid theme / autonomy_mode / oversized fallback_instructions -> 422
    assert (
        client_a.patch(
            "/api/account/chat-preferences", json={"theme": "nonexistent"}
        ).status_code
        == 422
    )
    assert (
        client_a.patch(
            "/api/account/chat-preferences", json={"autonomy_mode": "god_mode"}
        ).status_code
        == 422
    )
    assert (
        client_a.patch(
            "/api/account/chat-preferences",
            json={"fallback_instructions": "x" * 4001},
        ).status_code
        == 422
    )


def test_chat_autonomy_mode_three_levels_and_legacy_auto_apply_compat(test_env):
    import json
    from app.models import User

    make_client, engine = test_env
    client = make_client()
    user_id = _register(client, "autonomy@example.com")["user"]["id"]

    # 1. Legacy JSON without `autonomy_mode` (auto_apply_safe=True -> safe_auto; False -> review)
    with Session(engine) as session:
        user = session.get(User, user_id)
        assert user is not None
        user.chat_prefs = json.dumps(
            {
                "theme": "default",
                "stage_collapsed": False,
                "auto_apply_safe": True,
                "fallback_instructions": "",
            }
        )
        session.add(user)
        session.commit()

    me_legacy_true = client.get("/api/auth/me").json()["user"]["chat_prefs"]
    assert me_legacy_true["autonomy_mode"] == "safe_auto"
    assert me_legacy_true["auto_apply_safe"] is True

    with Session(engine) as session:
        user = session.get(User, user_id)
        assert user is not None
        user.chat_prefs = json.dumps(
            {
                "theme": "default",
                "stage_collapsed": False,
                "auto_apply_safe": False,
                "fallback_instructions": "",
            }
        )
        session.add(user)
        session.commit()

    me_legacy_false = client.get("/api/auth/me").json()["user"]["chat_prefs"]
    assert me_legacy_false["autonomy_mode"] == "review"
    assert me_legacy_false["auto_apply_safe"] is False

    # 2. PATCH all 3 explicit autonomy modes and verify auto_apply_safe stays mutually synced
    for mode, expected_legacy_bool in (
        ("safe_auto", True),
        ("free_range", True),
        ("review", False),
    ):
        resp = client.patch(
            "/api/account/chat-preferences", json={"autonomy_mode": mode}
        )
        assert resp.status_code == 200
        prefs = resp.json()["chat_prefs"]
        assert prefs["autonomy_mode"] == mode
        assert prefs["auto_apply_safe"] is expected_legacy_bool

    # 3. Legacy auto_apply_safe-only patches map cleanly to safe_auto / review
    r_true = client.patch(
        "/api/account/chat-preferences", json={"auto_apply_safe": True}
    )
    assert r_true.status_code == 200
    assert r_true.json()["chat_prefs"]["autonomy_mode"] == "safe_auto"
    assert r_true.json()["chat_prefs"]["auto_apply_safe"] is True

    r_false = client.patch(
        "/api/account/chat-preferences", json={"auto_apply_safe": False}
    )
    assert r_false.status_code == 200
    assert r_false.json()["chat_prefs"]["autonomy_mode"] == "review"
    assert r_false.json()["chat_prefs"]["auto_apply_safe"] is False

    # 4. Invalid mode returns 422
    assert (
        client.patch(
            "/api/account/chat-preferences", json={"autonomy_mode": "invalid"}
        ).status_code
        == 422
    )


def test_chat_provider_broker_encryption_aq_key_isolation_and_delete(test_env):
    make_client, engine = test_env
    client_a = make_client()
    client_b = make_client()
    anon = make_client()

    user_a = _register(client_a, "broker.alice@example.com")["user"]["id"]
    _register(client_b, "broker.bob@example.com")

    # Unauthenticated calls require app auth (X-App-Auth-Required: 1)
    anon_st = anon.get("/api/chat/provider/status")
    assert anon_st.status_code == 401
    assert anon_st.headers.get("X-App-Auth-Required") == "1"

    # Unconnected status & token (401 WITHOUT X-App-Auth-Required)
    st0 = client_a.get("/api/chat/provider/status")
    assert st0.status_code == 200
    assert "no-store" in st0.headers.get("cache-control", "")
    assert st0.json() == {
        "connected": False,
        "provider": None,
        "model": None,
        "fallback_model": None,
        "api_base": None,
        "key_hint": None,
        "providers": [],
    }

    tok0 = client_a.post("/api/chat/provider/token")
    assert tok0.status_code == 401
    assert "no-store" in tok0.headers.get("cache-control", "")
    assert tok0.headers.get("X-App-Auth-Required") is None

    # Connect Gemini with an AQ. API key (must NEVER reject AQ. keys!)
    aq_key = "AQ.Ab8RN6ExampleRealGeminiKey9988"
    conn = client_a.post(
        "/api/chat/provider/connect",
        json={
            "provider": "gemini",
            "api_key": aq_key,
            "model": "gemini-3.5-flash-lite",
            "fallback_model": "gemini-2.5-flash",
        },
    )
    assert conn.status_code == 200
    assert "no-store" in conn.headers.get("cache-control", "")
    conn_data = conn.json()
    assert conn_data["connected"] is True
    assert conn_data["provider"] == "gemini"
    assert conn_data["model"] == "gemini-3.5-flash-lite"
    assert conn_data["fallback_model"] == "gemini-2.5-flash"
    assert conn_data["api_base"] is None
    assert conn_data["key_hint"] == "AQ.A…9988"
    assert aq_key not in str(conn_data)

    # Stored row is Fernet-encrypted at rest (never plaintext in DB)
    with Session(engine) as session:
        row = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_a,
                OAuthToken.provider == LLM_CHAT_PROVIDER_KEY,
            )
        ).first()
        assert row is not None
        assert aq_key not in row.token_json

    # Token endpoint returns RAM-only credentials with Cache-Control: no-store
    tok1 = client_a.post("/api/chat/provider/token")
    assert tok1.status_code == 200
    assert "no-store" in tok1.headers.get("cache-control", "")
    tok1_data = tok1.json()
    assert tok1_data["provider"] == "gemini"
    assert tok1_data["api_key"] == aq_key
    assert tok1_data["model"] == "gemini-3.5-flash-lite"
    assert tok1_data["fallback_model"] == "gemini-2.5-flash"
    assert tok1_data["api_base"] is None
    assert len(tok1_data["providers"]) == 1
    assert tok1_data["providers"][0]["provider"] == "gemini"
    assert tok1_data["providers"][0]["api_key"] == aq_key
    assert tok1_data["providers"][0]["model"] == "gemini-3.5-flash-lite"
    assert tok1_data["providers"][0]["fallback_model"] == "gemini-2.5-flash"
    assert tok1_data["providers"][0]["api_base"] is None
    assert isinstance(tok1_data["providers"][0]["id"], str) and tok1_data["providers"][0]["id"]

    # Cross-user isolation: User B cannot see or mint User A's credentials
    assert client_b.get("/api/chat/provider/status").json()["connected"] is False
    b_tok = client_b.post("/api/chat/provider/token")
    assert b_tok.status_code == 401
    assert b_tok.headers.get("X-App-Auth-Required") is None

    # Disconnecting User B does not touch User A
    assert client_b.delete("/api/chat/provider").status_code == 200
    assert client_a.get("/api/chat/provider/status").json()["connected"] is True

    # Updating to Groq overwrites existing row cleanly (single row per user)
    upd = client_a.post(
        "/api/chat/provider/connect",
        json={
            "provider": "groq",
            "api_key": "gsk_example_groq_secret_5678",
            "model": "llama-3.3-70b-versatile",
        },
    )
    assert upd.status_code == 200
    assert upd.json()["provider"] == "groq"
    assert upd.json()["fallback_model"] is None
    with Session(engine) as session:
        rows = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_a,
                OAuthToken.provider == LLM_CHAT_PROVIDER_KEY,
            )
        ).all()
        assert len(rows) == 1

    # Corrupt encrypted blob degrades gracefully without logging user out
    with Session(engine) as session:
        row = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_a,
                OAuthToken.provider == LLM_CHAT_PROVIDER_KEY,
            )
        ).first()
        assert row is not None
        row.token_json = "corrupt-ciphertext"
        session.add(row)
        session.commit()
    assert client_a.get("/api/chat/provider/status").json()["connected"] is False
    corrupt_tok = client_a.post("/api/chat/provider/token")
    assert corrupt_tok.status_code == 401
    assert corrupt_tok.headers.get("X-App-Auth-Required") is None

    # Reconnect then DELETE /api/chat/provider
    assert (
        client_a.post(
            "/api/chat/provider/connect",
            json={
                "provider": "openrouter",
                "api_key": "sk-or-v1-test-key-4321",
                "model": "meta-llama/llama-3.3-70b-instruct:free",
            },
        ).status_code
        == 200
    )
    disc = client_a.delete("/api/chat/provider")
    assert disc.status_code == 200
    assert "no-store" in disc.headers.get("cache-control", "")
    assert disc.json()["connected"] is False
    assert client_a.post("/api/chat/provider/token").status_code == 401

    # Reconnect and verify DELETE /api/account wipes llm_chat OAuthToken cleanly
    assert (
        client_a.post(
            "/api/chat/provider/connect",
            json={
                "provider": "openai",
                "api_key": "sk-openai-test-9999",
                "model": "gpt-4o-mini",
            },
        ).status_code
        == 200
    )
    del_acc = client_a.request(
        "DELETE", "/api/account", json={"password": "password123"}
    )
    assert del_acc.status_code == 204
    with Session(engine) as session:
        remaining = session.exec(
            select(OAuthToken).where(OAuthToken.user_id == user_a)
        ).all()
        assert remaining == []


def test_chat_provider_validation_custom_api_base_and_bad_inputs(test_env):
    make_client, _ = test_env
    client = make_client()
    _register(client, "validator@example.com")

    # Custom provider requires api_base
    r_missing = client.post(
        "/api/chat/provider/connect",
        json={"provider": "custom", "api_key": "local-key", "model": "qwen2.5:14b"},
    )
    assert r_missing.status_code == 400
    assert "no-store" in r_missing.headers.get("cache-control", "")

    # Custom provider accepts https:// (strips trailing slash) and localhost/127.0.0.1/::1 http://
    for base_in, base_out in (
        ("https://llm.example.com/v1/", "https://llm.example.com/v1"),
        ("http://localhost:11434/v1/", "http://localhost:11434/v1"),
        ("http://127.0.0.1:8080/v1", "http://127.0.0.1:8080/v1"),
        ("http://[::1]:11434/v1", "http://[::1]:11434/v1"),
    ):
        ok = client.post(
            "/api/chat/provider/connect",
            json={
                "provider": "custom",
                "api_key": "test-key-1234",
                "model": "qwen2.5:14b",
                "api_base": base_in,
            },
        )
        assert ok.status_code == 200, base_in
        assert ok.json()["api_base"] == base_out

    # Unsafe schemes, non-local http, embedded creds, query/fragment, control chars,
    # malformed IPv6, and invalid/out-of-range ports -> 400
    for bad_base in (
        "http://example.com/v1",
        "http://169.254.169.254/latest",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "ftp://files.example.com/v1",
        "https://user:pass@example.com/v1",
        "https://example.com/v1?key=abc",
        "https://example.com/v1#frag",
        "https://example.com/v1\r\nX-Injected: 1",
        "http://[::1:11434/v1",
        "https://example.com:abc/v1",
        "https://example.com:99999/v1",
        "https://example.com:0/v1",
    ):
        limiter.reset()
        bad = client.post(
            "/api/chat/provider/connect",
            json={
                "provider": "custom",
                "api_key": "test-key-1234",
                "model": "qwen2.5:14b",
                "api_base": bad_base,
            },
        )
        assert bad.status_code == 400, bad_base

    # Blank / control-char / non-ASCII / internal-space API key and traversal/control-char model -> 400
    limiter.reset()
    for bad_payload in (
        {"provider": "gemini", "api_key": "   ", "model": "gemini-3.5-flash-lite"},
        {
            "provider": "gemini",
            "api_key": "AQ.bad\nheader",
            "model": "gemini-3.5-flash-lite",
        },
        {
            "provider": "gemini",
            "api_key": "AQ.A\u20269988",
            "model": "gemini-3.5-flash-lite",
        },
        {
            "provider": "openai",
            "api_key": "Bearer sk-internal-space-1234",
            "model": "gpt-4o-mini",
        },
        {
            "provider": "gemini",
            "api_key": "AQ.validkey1234",
            "model": "../evil?key=x",
        },
        {
            "provider": "gemini",
            "api_key": "AQ.validkey1234",
            "model": "gemini-3.5-flash-lite",
            "fallback_model": "bad model with spaces",
        },
    ):
        limiter.reset()
        resp = client.post("/api/chat/provider/connect", json=bad_payload)
        assert resp.status_code == 400, bad_payload

    # Rate limiting (10/minute) on /api/chat/provider/connect
    limiter.reset()
    for _ in range(10):
        ok_rl = client.post(
            "/api/chat/provider/connect",
            json={
                "provider": "gemini",
                "api_key": "AQ.rateLimitKey1234",
                "model": "gemini-3.5-flash-lite",
            },
        )
        assert ok_rl.status_code == 200
    throttled = client.post(
        "/api/chat/provider/connect",
        json={
            "provider": "gemini",
            "api_key": "AQ.rateLimitKey1234",
            "model": "gemini-3.5-flash-lite",
        },
    )
    assert throttled.status_code == 429


def test_chat_provider_update_without_reentering_key_same_provider(test_env):
    make_client, _engine = test_env
    client = make_client()
    _register(client, "reuse-key@example.com")

    # 1. Connecting for the first time without an api_key must fail with 400
    first_no_key = client.post(
        "/api/chat/provider/connect",
        json={
            "provider": "gemini",
            "model": "gemini-3.5-flash-lite",
        },
    )
    assert first_no_key.status_code == 400

    # 2. Initial connect with key succeeds
    initial_key = "AQ.PersistedSecretKey7788"
    conn = client.post(
        "/api/chat/provider/connect",
        json={
            "provider": "gemini",
            "api_key": initial_key,
            "model": "gemini-3.5-flash-lite",
            "fallback_model": "gemini-2.5-flash",
        },
    )
    assert conn.status_code == 200
    assert conn.json()["key_hint"] == "AQ.P…7788"

    # 3. Updating model/fallback/api_base on the SAME provider with api_key omitted or blank preserves saved key
    for omit_payload in (
        {
            "provider": "gemini",
            "model": "gemini-2.5-flash",
            "fallback_model": "gemini-3.1-flash-lite",
        },
        {
            "provider": "gemini",
            "api_key": "   ",
            "model": "gemini-3.1-flash-lite",
            "fallback_model": None,
            "api_base": "https://generativelanguage.googleapis.com/v1beta",
        },
    ):
        upd = client.post("/api/chat/provider/connect", json=omit_payload)
        assert upd.status_code == 200, omit_payload
        assert upd.json()["provider"] == "gemini"
        assert upd.json()["model"] == omit_payload["model"]
        assert upd.json()["key_hint"] == "AQ.P…7788"

    tok = client.post("/api/chat/provider/token")
    assert tok.status_code == 200
    assert tok.json()["api_key"] == initial_key
    assert tok.json()["model"] == "gemini-3.1-flash-lite"
    assert tok.json()["fallback_model"] is None
    assert tok.json()["api_base"] == "https://generativelanguage.googleapis.com/v1beta"

    # 4. Switching to a DIFFERENT provider without an api_key must fail with 400 and leave Gemini intact
    switch_no_key = client.post(
        "/api/chat/provider/connect",
        json={
            "provider": "groq",
            "model": "llama-3.3-70b-versatile",
        },
    )
    assert switch_no_key.status_code == 400
    still_gemini = client.get("/api/chat/provider/status")
    assert still_gemini.status_code == 200
    assert still_gemini.json()["provider"] == "gemini"
    assert still_gemini.json()["key_hint"] == "AQ.P…7788"


def test_chat_multi_provider_chain_reorder_key_reuse_guards_and_legacy_compat(test_env):
    import json
    from app.auth import encrypt_secret

    make_client, engine = test_env
    client = make_client()
    user_id = _register(client, "multichain@example.com")["user"]["id"]

    # 1. Save an ordered 3-provider chain (Gemini -> Groq -> OpenRouter)
    gem_key = "AQ.MultiGeminiKey1111"
    groq_key = "gsk_MultiGroqKey2222"
    or_key = "sk-or-v1-MultiOrKey3333"

    r_save = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {
                    "provider": "gemini",
                    "api_key": gem_key,
                    "model": "gemini-3.5-flash-lite",
                    "fallback_model": "gemini-2.5-flash",
                },
                {
                    "provider": "groq",
                    "api_key": groq_key,
                    "model": "llama-3.3-70b-versatile",
                },
                {
                    "provider": "openrouter",
                    "api_key": or_key,
                    "model": "openrouter/free",
                },
            ]
        },
    )
    assert r_save.status_code == 200
    assert "no-store" in r_save.headers.get("cache-control", "")
    st = r_save.json()
    assert st["connected"] is True
    assert st["provider"] == "gemini"
    assert st["model"] == "gemini-3.5-flash-lite"
    assert st["key_hint"] == "AQ.M…1111"
    assert len(st["providers"]) == 3
    assert [p["provider"] for p in st["providers"]] == ["gemini", "groq", "openrouter"]
    assert gem_key not in str(st) and groq_key not in str(st) and or_key not in str(st)

    gem_id = st["providers"][0]["id"]
    groq_id = st["providers"][1]["id"]
    or_id = st["providers"][2]["id"]
    assert len({gem_id, groq_id, or_id}) == 3

    # Mint returns full ordered providers + top-level primary fields
    tok = client.post("/api/chat/provider/token")
    assert tok.status_code == 200
    tok_data = tok.json()
    assert tok_data["provider"] == "gemini"
    assert tok_data["api_key"] == gem_key
    assert [p["api_key"] for p in tok_data["providers"]] == [gem_key, groq_key, or_key]

    # 2. Reorder & update metadata WITHOUT re-entering any API keys
    r_reorder = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {
                    "id": groq_id,
                    "provider": "groq",
                    "model": "llama-3.1-8b-instant",
                },
                {
                    "id": gem_id,
                    "provider": "gemini",
                    "model": "gemini-2.5-flash",
                    "fallback_model": None,
                },
                {
                    "id": or_id,
                    "provider": "openrouter",
                    "model": "google/gemini-2.5-flash",
                },
            ]
        },
    )
    assert r_reorder.status_code == 200
    st2 = r_reorder.json()
    assert st2["provider"] == "groq"
    assert st2["model"] == "llama-3.1-8b-instant"
    assert st2["key_hint"] == "gsk_…2222"
    assert [p["id"] for p in st2["providers"]] == [groq_id, gem_id, or_id]

    tok2 = client.post("/api/chat/provider/token").json()
    assert [p["api_key"] for p in tok2["providers"]] == [groq_key, gem_key, or_key]

    # 3. Missing key on a newly added provider entry -> 400
    limiter.reset()
    r_new_no_key = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {"id": groq_id, "provider": "groq", "model": "llama-3.1-8b-instant"},
                {"provider": "openai", "model": "gpt-4o-mini"},
            ]
        },
    )
    assert r_new_no_key.status_code == 400

    # 4. Changing an existing entry's provider without supplying a new key -> 400
    r_switch_no_key = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {"id": groq_id, "provider": "openai", "model": "gpt-4o-mini"},
            ]
        },
    )
    assert r_switch_no_key.status_code == 400

    # 5. Duplicate entry IDs -> 400
    r_dup_id = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {"id": groq_id, "provider": "groq", "model": "llama-3.1-8b-instant"},
                {"id": groq_id, "provider": "groq", "model": "llama-3.3-70b-versatile"},
            ]
        },
    )
    assert r_dup_id.status_code == 400

    # 6. Mixing 'providers' and legacy single-provider fields -> 422
    r_mixed = client.post(
        "/api/chat/provider/connect",
        json={
            "provider": "gemini",
            "model": "gemini-2.5-flash",
            "providers": [
                {"id": groq_id, "provider": "groq", "model": "llama-3.1-8b-instant"}
            ],
        },
    )
    assert r_mixed.status_code == 422

    # 7. Exceeding max 6 providers -> 422
    r_too_many = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {
                    "provider": "gemini",
                    "api_key": f"AQ.KeyLimitTest{i}99",
                    "model": "gemini-2.5-flash",
                }
                for i in range(7)
            ]
        },
    )
    assert r_too_many.status_code == 422

    # 8. Backward compatibility with legacy single-provider DB row & legacy-1 cloning guard
    legacy_key = "AQ.LegacyRowSecret4455"
    legacy_blob = encrypt_secret(
        json.dumps(
            {
                "provider": "gemini",
                "api_key": legacy_key,
                "model": "gemini-3.5-flash-lite",
                "fallback_model": "gemini-2.5-flash",
                "api_base": None,
            }
        )
    )
    with Session(engine) as session:
        row = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_id,
                OAuthToken.provider == LLM_CHAT_PROVIDER_KEY,
            )
        ).first()
        assert row is not None
        row.token_json = legacy_blob
        session.add(row)
        session.commit()

    st_leg = client.get("/api/chat/provider/status").json()
    assert st_leg["connected"] is True
    assert st_leg["provider"] == "gemini"
    assert st_leg["key_hint"] == "AQ.L…4455"
    assert st_leg["providers"] == [
        {
            "id": "legacy-1",
            "provider": "gemini",
            "model": "gemini-3.5-flash-lite",
            "fallback_model": "gemini-2.5-flash",
            "api_base": None,
            "key_hint": "AQ.L…4455",
        }
    ]
    tok_leg = client.post("/api/chat/provider/token").json()
    assert tok_leg["api_key"] == legacy_key
    assert tok_leg["providers"][0]["id"] == "legacy-1"
    assert tok_leg["providers"][0]["api_key"] == legacy_key

    # Attempting to clone legacy-1's key into two entries must fail with 400
    limiter.reset()
    for clone_attempt in (
        [
            {"provider": "gemini", "model": "gemini-3.5-flash-lite"},
            {"provider": "gemini", "model": "gemini-2.5-flash"},
        ],
        [
            {"id": "legacy-1", "provider": "gemini", "model": "gemini-3.5-flash-lite"},
            {"provider": "gemini", "model": "gemini-2.5-flash"},
        ],
        [
            {"id": "legacy-1", "provider": "gemini", "model": "gemini-3.5-flash-lite"},
            {"id": "legacy-1", "provider": "gemini", "model": "gemini-2.5-flash"},
        ],
    ):
        r_clone = client.post(
            "/api/chat/provider/connect", json={"providers": clone_attempt}
        )
        assert r_clone.status_code == 400, clone_attempt

    # Legitimate upgrade from legacy-1 + adding a second provider with its own key succeeds
    r_upgrade = client.post(
        "/api/chat/provider/connect",
        json={
            "providers": [
                {
                    "id": "legacy-1",
                    "provider": "gemini",
                    "model": "gemini-2.5-flash",
                },
                {
                    "provider": "groq",
                    "api_key": groq_key,
                    "model": "llama-3.3-70b-versatile",
                },
            ]
        },
    )
    assert r_upgrade.status_code == 200
    tok_up = client.post("/api/chat/provider/token").json()
    assert [p["api_key"] for p in tok_up["providers"]] == [legacy_key, groq_key]


def test_alembic_migration_0009_user_chat_prefs(tmp_path, monkeypatch):
    from app.config import settings

    # 1. Pre-existing DB at 0008 -> upgrade to 0009 -> downgrade back to 0008
    db_path = tmp_path / "mig0009_existing.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setattr(settings, "database_url", db_url)

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = AlembicConfig(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    command.upgrade(alembic_cfg, "0008_agent_keys_missions")
    eng = create_engine(db_url)
    now_iso = datetime.now(timezone.utc).isoformat()
    with eng.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, password_hash, timezone, token_version, created_at) "
                "VALUES (1, 'existing@example.com', 'Existing', 'hash', 'UTC', 1, :now)"
            ),
            {"now": now_iso},
        )

    command.upgrade(alembic_cfg, "head")
    cols_after_up = {c["name"] for c in inspect(eng).get_columns("users")}
    assert "chat_prefs" in cols_after_up
    with eng.connect() as conn:
        row = conn.execute(
            text("SELECT email, chat_prefs FROM users WHERE id = 1")
        ).first()
        assert row is not None
        assert row[0] == "existing@example.com"
        assert row[1] is None

    command.downgrade(alembic_cfg, "0008_agent_keys_missions")
    cols_after_down = {c["name"] for c in inspect(eng).get_columns("users")}
    assert "chat_prefs" not in cols_after_down
    with eng.connect() as conn:
        row_down = conn.execute(
            text("SELECT email FROM users WHERE id = 1")
        ).first()
        assert row_down is not None and row_down[0] == "existing@example.com"
    eng.dispose()

    # 2. Fresh DB upgraded straight to head
    fresh_path = tmp_path / "mig0009_fresh.db"
    fresh_url = f"sqlite:///{fresh_path.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setattr(settings, "database_url", fresh_url)
    command.upgrade(alembic_cfg, "head")
    fresh_eng = create_engine(fresh_url)
    try:
        fresh_cols = {c["name"] for c in inspect(fresh_eng).get_columns("users")}
        assert "chat_prefs" in fresh_cols
    finally:
        fresh_eng.dispose()
