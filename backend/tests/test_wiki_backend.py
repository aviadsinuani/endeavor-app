import importlib.util
import json
from pathlib import Path
import re
import sys
import types
from unittest.mock import MagicMock, patch

from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, select

from app.database import get_session
from app.services.github_pat import GITHUB_PROVIDER_KEY, GITHUB_WIKI_PROVIDER_KEY
from app.main import app
from app.models import OAuthToken
from app.rate_limit import limiter


def _load_compile_wiki_module():
    script_path = (
        Path(__file__).resolve().parents[2]
        / "wiki-vault-template"
        / "scripts"
        / "compile_wiki.py"
    )
    spec = importlib.util.spec_from_file_location("compile_wiki_under_test", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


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
            "display_name": "Librarian",
            "password": "password123",
        },
    )
    assert resp.status_code == 201
    return resp.json()


def _mock_response(status_code: int, payload: dict):
    res = MagicMock()
    res.status_code = status_code
    res.ok = 200 <= status_code < 300
    res.content = json.dumps(payload).encode("utf-8")
    res.json.return_value = payload
    return res


def test_wiki_github_isolation_from_journal_and_account_delete(test_env):
    make_client, engine = test_env
    client_a = make_client()
    client_b = make_client()
    user_a = _register(client_a, "wiki.alice@example.com")["user"]["id"]
    _register(client_b, "wiki.bob@example.com")

    # Unconnected status & 401 without X-App-Auth-Required
    st = client_a.get("/api/wiki/github/status")
    assert st.status_code == 200
    assert "no-store" in st.headers.get("cache-control", "")
    assert st.json()["authenticated"] is False

    tok_unconn = client_a.post("/api/wiki/github/token")
    assert tok_unconn.status_code == 401
    assert "no-store" in tok_unconn.headers.get("cache-control", "")
    assert tok_unconn.headers.get("X-App-Auth-Required") is None

    # Invalid PAT fails cleanly with 400
    with patch(
        "app.services.github_pat.http_requests.get",
        return_value=_mock_response(401, {"message": "Bad credentials"}),
    ):
        bad = client_a.post(
            "/api/wiki/github/connect",
            json={"token": "github_pat_invalid_wiki_12345"},
        )
        assert bad.status_code == 400

    # Connect Journal GitHub repo (endeavor-journal)
    with patch(
        "app.services.github_pat.http_requests.get",
        side_effect=[
            _mock_response(200, {"login": "alice-dev"}),
            _mock_response(
                200,
                {
                    "full_name": "alice-dev/endeavor-journal",
                    "permissions": {"push": True},
                },
            ),
        ],
    ):
        j_conn = client_a.post(
            "/api/journal/github/connect",
            json={"token": "github_pat_journal_secret_111"},
        )
        assert j_conn.status_code == 200
        assert j_conn.json()["repo"] == "endeavor-journal"

    # Connect Wiki GitHub repo (defaults to endeavor-wiki, allows read-only PAT)
    with patch(
        "app.services.github_pat.http_requests.get",
        side_effect=[
            _mock_response(200, {"login": "alice-dev"}),
            _mock_response(
                200,
                {
                    "full_name": "alice-dev/endeavor-wiki",
                    "permissions": {"push": False, "pull": True},
                },
            ),
        ],
    ):
        w_conn = client_a.post(
            "/api/wiki/github/connect",
            json={"token": "github_pat_wiki_secret_222"},
        )
        assert w_conn.status_code == 200
        assert "no-store" in w_conn.headers.get("cache-control", "")
        w_data = w_conn.json()
        assert w_data["authenticated"] is True
        assert w_data["owner"] == "alice-dev"
        assert w_data["repo"] == "endeavor-wiki"
        assert w_data["branch"] == "main"

    # Verify both tokens are stored independently & Fernet-encrypted
    with Session(engine) as session:
        journal_row = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_a,
                OAuthToken.provider == GITHUB_PROVIDER_KEY,
            )
        ).first()
        wiki_row = session.exec(
            select(OAuthToken).where(
                OAuthToken.user_id == user_a,
                OAuthToken.provider == GITHUB_WIKI_PROVIDER_KEY,
            )
        ).first()
        assert journal_row is not None
        assert wiki_row is not None
        assert "github_pat_journal_secret_111" not in journal_row.token_json
        assert "github_pat_wiki_secret_222" not in wiki_row.token_json

    # User A mints wiki token; User B is isolated (401 without app logout)
    w_tok = client_a.post("/api/wiki/github/token")
    assert w_tok.status_code == 200
    assert "no-store" in w_tok.headers.get("cache-control", "")
    assert w_tok.json() == {
        "access_token": "github_pat_wiki_secret_222",
        "owner": "alice-dev",
        "repo": "endeavor-wiki",
        "branch": "main",
        "account_login": "alice-dev",
    }

    b_tok = client_b.post("/api/wiki/github/token")
    assert b_tok.status_code == 401
    assert b_tok.headers.get("X-App-Auth-Required") is None

    # Disconnecting Wiki leaves Journal completely untouched
    disc_w = client_a.delete("/api/wiki/github/auth")
    assert disc_w.status_code == 200
    assert disc_w.json()["authenticated"] is False
    assert client_a.post("/api/wiki/github/token").status_code == 401

    j_tok = client_a.post("/api/journal/github/token")
    assert j_tok.status_code == 200
    assert j_tok.json()["repo"] == "endeavor-journal"

    # Reconnect Wiki, disconnect Journal -> Wiki stays untouched
    with patch(
        "app.services.github_pat.http_requests.get",
        side_effect=[
            _mock_response(200, {"login": "alice-dev"}),
            _mock_response(200, {"full_name": "alice-dev/endeavor-wiki"}),
        ],
    ):
        assert (
            client_a.post(
                "/api/wiki/github/connect",
                json={"token": "github_pat_wiki_secret_333"},
            ).status_code
            == 200
        )

    assert client_a.delete("/api/journal/github/auth").status_code == 200
    assert client_a.post("/api/journal/github/token").status_code == 401
    assert client_a.post("/api/wiki/github/token").status_code == 200

    # Account deletion removes github_wiki token cleanly
    del_resp = client_a.request(
        "DELETE", "/api/account", json={"password": "password123"}
    )
    assert del_resp.status_code == 204
    with Session(engine) as session:
        remaining = session.exec(
            select(OAuthToken).where(OAuthToken.user_id == user_a)
        ).all()
        assert remaining == []


def test_wiki_prefs_defaults_patch_export_and_422(test_env):
    make_client, _ = test_env
    client_a = make_client()
    client_b = make_client()
    reg_a = _register(client_a, "wprefs.alice@example.com")
    _register(client_b, "wprefs.bob@example.com")

    expected_default = {
        "theme": "default",
        "mode": "light",
        "font": "sans",
        "size": "md",
    }
    assert reg_a["user"]["wiki_prefs"] == expected_default
    assert client_a.get("/api/auth/me").json()["user"]["wiki_prefs"] == expected_default

    # Requires auth
    anon = make_client()
    unauth = anon.patch("/api/account/wiki-preferences", json={"theme": "echoes"})
    assert unauth.status_code == 401
    assert unauth.headers.get("X-App-Auth-Required") == "1"

    # Partial update merges cleanly & sets Cache-Control: no-store
    r1 = client_a.patch(
        "/api/account/wiki-preferences",
        json={"theme": "echoes", "mode": "dark"},
    )
    assert r1.status_code == 200
    assert "no-store" in r1.headers.get("cache-control", "")
    assert r1.json()["wiki_prefs"] == {
        "theme": "echoes",
        "mode": "dark",
        "font": "sans",
        "size": "md",
    }

    r2 = client_a.patch(
        "/api/account/wiki-preferences",
        json={"theme": "mindisland", "font": "serif", "size": "lg"},
    )
    assert r2.status_code == 200
    expected_merged = {
        "theme": "mindisland",
        "mode": "dark",
        "font": "serif",
        "size": "lg",
    }
    assert r2.json()["wiki_prefs"] == expected_merged
    assert client_a.get("/api/auth/me").json()["user"]["wiki_prefs"] == expected_merged

    exp = client_a.get("/api/account/export")
    assert exp.status_code == 200
    assert exp.json()["account"]["wiki_prefs"] == expected_merged

    # User B remains untouched
    assert client_b.get("/api/auth/me").json()["user"]["wiki_prefs"] == expected_default

    # Invalid enums return 422
    for bad_payload in (
        {"theme": "roselle"},
        {"mode": "sepia"},
        {"font": "mono"},
        {"size": "xl"},
    ):
        resp = client_a.patch("/api/account/wiki-preferences", json=bad_payload)
        assert resp.status_code == 422


def test_alembic_migration_0007_wiki_prefs(tmp_path, monkeypatch):
    db_path = tmp_path / "mig0007.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)

    from app.config import settings

    monkeypatch.setattr(settings, "database_url", db_url)
    alembic_ini = Path(__file__).resolve().parents[1] / "alembic.ini"
    cfg = AlembicConfig(str(alembic_ini))
    cfg.set_main_option(
        "script_location",
        str(Path(__file__).resolve().parents[1] / "alembic"),
    )

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    try:
        cols = {c["name"] for c in inspect(eng).get_columns("users")}
        assert "wiki_prefs" in cols
    finally:
        eng.dispose()

    command.downgrade(cfg, "0006_todo_activity_long_titles")
    eng = create_engine(db_url)
    try:
        cols = {c["name"] for c in inspect(eng).get_columns("users")}
        assert "wiki_prefs" not in cols
    finally:
        eng.dispose()

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    try:
        cols = {c["name"] for c in inspect(eng).get_columns("users")}
        assert "wiki_prefs" in cols
    finally:
        eng.dispose()


def test_compile_wiki_no_wiki_stripping():
    cw = _load_compile_wiki_module()

    # 1. Frontmatter opt-out skips whole file
    fm_skip = "---\ntitle: Private\ntags: [personal, no-wiki]\n---\n\nSecret note"
    assert cw.strip_no_wiki(fm_skip) is None

    fm_flag_skip = "---\nno_wiki: true\n---\n\nAnother secret"
    assert cw.strip_no_wiki(fm_flag_skip) is None

    # 2. Preamble #no-wiki skips whole file
    top_skip = "#no-wiki\n\n### 09:00\nShould not be sent to LLM."
    assert cw.strip_no_wiki(top_skip) is None

    # 3. Section-level #no-wiki strips only that section, preserves Hebrew & fenced examples
    mixed = (
        "### 09:00\n"
        "עבדתי על פרויקט Endeavor והוספתי Wiki.\n\n"
        "### 12:30\n"
        "שיחה אישית #no-wiki — לא לשלוח ל-AI.\n\n"
        "### 18:00\n"
        "Documented how `#no-wiki` works:\n"
        "```markdown\n"
        "#no-wiki inside a code fence should stay intact\n"
        "```\n"
    )
    cleaned = cw.strip_no_wiki(mixed)
    assert cleaned is not None
    assert "עבדתי על פרויקט Endeavor" in cleaned
    assert "שיחה אישית" not in cleaned
    assert "לא לשלוח" not in cleaned
    assert "#no-wiki inside a code fence should stay intact" in cleaned


def test_compile_wiki_path_traversal_and_pydantic_validation(tmp_path):
    cw = _load_compile_wiki_module()
    (tmp_path / "wiki").mkdir()

    # Allowed paths
    ok_md = cw.validate_wiki_output_path(tmp_path, "wiki/projects/endeavor.md")
    assert ok_md == (tmp_path / "wiki" / "projects" / "endeavor.md").resolve()
    ok_json = cw.validate_wiki_output_path(tmp_path, "wiki/vault.json")
    assert ok_json == (tmp_path / "wiki" / "vault.json").resolve()

    # Disallowed / traversal / protected paths (including append-only wiki/log.md)
    forbidden = [
        "../README.md",
        "wiki/../../etc/passwd",
        "/etc/passwd",
        "C:/Windows/win.ini",
        "journal/2026-12-20.md",
        ".github/workflows/nightly-wiki.yml",
        "wiki/SCHEMA.md",
        "wiki/log.md",
        "wiki/skills/ingest.md",
        "wiki/.state.json",
        "wiki/evil.py",
        "wiki/\x00bad.md",
    ]
    for bad_path in forbidden:
        with pytest.raises(cw.UnsafeWikiPathError):
            cw.validate_wiki_output_path(tmp_path, bad_path)
        with pytest.raises(ValidationError):
            cw.WikiFileUpdate(path=bad_path, content="x")

    # Structured output parsing & apply_updates writes inside wiki/ and appends log.md
    raw_json = (
        "```json\n"
        + json.dumps(
            {
                "updates": [
                    {
                        "path": "wiki/projects/endeavor.md",
                        "content": "---\ntype: project\n---\n\n# Endeavor\n",
                        "summary": "Created Endeavor project page",
                    }
                ],
                "log_entry": "Ingested 2026-12-20",
            }
        )
        + "\n```"
    )
    parsed = cw.parse_llm_output(raw_json)
    written = cw.apply_updates(tmp_path, parsed, mode="ingest")
    assert "wiki/projects/endeavor.md" in written
    assert "wiki/log.md" in written
    assert (tmp_path / "wiki" / "projects" / "endeavor.md").is_file()
    log_text = (tmp_path / "wiki" / "log.md").read_text(encoding="utf-8")
    assert "] ingest | Ingested 2026-12-20" in log_text


def test_compile_wiki_ai_config_resolution():
    cw = _load_compile_wiki_module()

    default_cfg = cw.resolve_ai_config({"GEMINI_API_KEY": "gem-123"})
    assert default_cfg["model"] == "gemini/gemini-3.5-flash-lite"
    assert default_cfg["api_key"] == "gem-123"
    assert default_cfg["api_base"] is None
    assert default_cfg["fallback_models"] == []
    assert default_cfg["max_retries"] == 3

    custom_cfg = cw.resolve_ai_config(
        {
            "AI_MODEL": "openai/gpt-4o-mini",
            "AI_API_KEY": "custom-key",
            "AI_API_BASE": "https://proxy.example.com/v1",
            "GEMINI_API_KEY": "gem-ignored",
            "AI_FALLBACK_MODELS": "  openai/gpt-4o-mini , groq/llama-3.3-70b-versatile, , GROQ/llama-3.3-70b-versatile , openrouter/google/gemini-2.5-flash ",
            "AI_MAX_RETRIES": "0",
        }
    )
    assert custom_cfg["model"] == "openai/gpt-4o-mini"
    assert custom_cfg["api_key"] == "custom-key"
    assert custom_cfg["api_base"] == "https://proxy.example.com/v1"
    assert custom_cfg["enable_web_search"] is False
    assert custom_cfg["fallback_models"] == [
        "groq/llama-3.3-70b-versatile",
        "openrouter/google/gemini-2.5-flash",
    ]
    assert custom_cfg["max_retries"] == 0

    # Invalid / negative AI_MAX_RETRIES cleanly falls back to 3; GROQ_API_KEY resolves for groq/ primary
    invalid_retries_cfg = cw.resolve_ai_config(
        {
            "AI_MODEL": "groq/llama-3.3-70b-versatile",
            "GROQ_API_KEY": "groq-only-key",
            "AI_MAX_RETRIES": "not-a-number",
        }
    )
    assert invalid_retries_cfg["api_key"] == "groq-only-key"
    assert invalid_retries_cfg["max_retries"] == 3

    neg_retries_cfg = cw.resolve_ai_config({"GEMINI_API_KEY": "g", "AI_MAX_RETRIES": "-2"})
    assert neg_retries_cfg["max_retries"] == 3


def test_compile_wiki_block_list_and_malformed_frontmatter_fail_closed():
    cw = _load_compile_wiki_module()

    # YAML block-list tags under regex fallback (and frontmatter lib)
    block_list = (
        "---\n"
        "title: Private Entry\n"
        "tags:\n"
        "  - personal\n"
        "  - no-wiki\n"
        "---\n\n"
        "Private thoughts that must be skipped."
    )
    assert cw.strip_no_wiki(block_list) is None

    # Malformed YAML frontmatter mentioning no-wiki / no_wiki fails closed
    malformed_inline = (
        "---\n"
        "tags: [personal, no-wiki\n"
        "broken_line_without_colon\n"
        "---\n\n"
        "Do not send to AI."
    )
    assert cw.strip_no_wiki(malformed_inline) is None

    # Also verify fail-closed when python-frontmatter raises a parse error
    broken_fm_lib = MagicMock()
    broken_fm_lib.loads.side_effect = ValueError("YAML syntax error")
    with patch.object(cw, "fm_lib", broken_fm_lib):
        assert (
            cw.strip_no_wiki("---\nno_wiki: : true\n---\n\nSecret body") is None
        )


def test_compile_wiki_vault_json_validation_is_all_or_nothing(tmp_path):
    cw = _load_compile_wiki_module()
    (tmp_path / "wiki").mkdir()

    # Invalid JSON or invalid structure in wiki/vault.json aborts BEFORE any writes
    for bad_vault_json in (
        "{not valid json",
        '["not", "an", "object"]',
        '{"archetypes": ["not-a-dict"]}',
        '{"folders": "not-a-dict"}',
    ):
        bad_output = cw.WikiCompileOutput(
            updates=[
                cw.WikiFileUpdate(
                    path="wiki/projects/should-not-exist.md",
                    content="# Should not be written",
                ),
                cw.WikiFileUpdate(
                    path="wiki/vault.json",
                    content=bad_vault_json,
                ),
            ],
            log_entry="Should fail upfront",
        )
        with pytest.raises(ValueError):
            cw.apply_updates(tmp_path, bad_output, mode="ingest")
        assert not (tmp_path / "wiki" / "projects" / "should-not-exist.md").exists()
        assert not (tmp_path / "wiki" / "vault.json").exists()

    # Valid vault.json succeeds
    good_output = cw.WikiCompileOutput(
        updates=[
            cw.WikiFileUpdate(
                path="wiki/vault.json",
                content=json.dumps(
                    {"version": 1, "archetypes": {"book": {"label": "Book"}}, "folders": {}}
                ),
            )
        ],
        log_entry="Added book archetype",
    )
    written = cw.apply_updates(tmp_path, good_output, mode="ingest")
    assert "wiki/vault.json" in written
    assert "wiki/log.md" in written


def test_compile_wiki_git_diff_uses_quotepath_false_for_hebrew_filenames(tmp_path):
    cw = _load_compile_wiki_module()
    journal_dir = tmp_path / "journal"
    journal_dir.mkdir()
    hebrew_file = journal_dir / "יומן-2026-12-20.md"
    hebrew_file.write_text("# Hebrew entry\n", encoding="utf-8")

    captured_calls: list[list[str]] = []

    def _fake_run_git(_repo_dir: Path, args: list[str]):
        captured_calls.append(args)
        if args == ["rev-parse", "--show-toplevel"]:
            return str(tmp_path)
        if args == ["rev-parse", "HEAD"]:
            return "sha_head_222"
        if args[:2] == ["cat-file", "-e"]:
            return ""
        if "diff" in args:
            return "journal/יומן-2026-12-20.md\n"
        return None

    with patch.object(cw, "_run_git", side_effect=_fake_run_git):
        files, head = cw.discover_source_files(tmp_path, "sha_prev_111")

    assert head == "sha_head_222"
    assert files == [hebrew_file.resolve()]
    diff_calls = [c for c in captured_calls if "diff" in c]
    assert len(diff_calls) == 1
    assert diff_calls[0][:2] == ["-c", "core.quotepath=false"]


def test_compile_wiki_context_cap_preserves_priority_files(tmp_path):
    cw = _load_compile_wiki_module()
    wiki_dir = tmp_path / "wiki"
    topics_dir = wiki_dir / "topics"
    topics_dir.mkdir(parents=True)

    (wiki_dir / "index.md").write_text("# Index\n", encoding="utf-8")
    (wiki_dir / "vault.json").write_text('{"version":1}\n', encoding="utf-8")
    (wiki_dir / "log.md").write_text("# Log\n", encoding="utf-8")
    (topics_dir / "small.md").write_text("Small topic", encoding="utf-8")
    (topics_dir / "huge.md").write_text("X" * 5000, encoding="utf-8")

    ctx = cw._load_existing_wiki_context(tmp_path, "ingest", max_chars=200)
    assert "wiki/index.md" in ctx
    assert "wiki/vault.json" in ctx
    assert "wiki/log.md" in ctx
    assert "wiki/topics/small.md" in ctx
    assert "wiki/topics/huge.md" not in ctx


def test_compile_wiki_repairs_invalid_json_escapes_from_llm():
    cw = _load_compile_wiki_module()
    from pydantic import ValidationError

    # Models like gemini-3.5-flash-lite sometimes emit Markdown escapes (\', \_, \[, \users)
    # or literal unescaped newlines/tabs/control chars inside JSON strings;
    # parse_llm_output should repair and validate cleanly.
    raw = (
        '{\n'
        '  "updates": [\n'
        '    {\n'
        '      "path": "wiki/thoughts/music.md",\n'
        '      "content": "It\\\'s a song_name \\_test\\_ with \\u05d0 and C:\\users\\path\\nand line 2\n'
        'raw line 3\twith tab\x0bctrl\x1besc",\n'
        '      "summary": "Added song reference."\n'
        '    }\n'
        '  ],\n'
        '  "log_entry": "Added thought and song reference."\n'
        '}'
    )
    parsed = cw.parse_llm_output(raw)
    assert len(parsed.updates) == 1
    assert parsed.updates[0].path == "wiki/thoughts/music.md"
    assert r"\'s" in parsed.updates[0].content
    assert "א" in parsed.updates[0].content
    assert r"C:\users\path" in parsed.updates[0].content
    assert "\nand line 2\nraw line 3\twith tab\x0bctrl\x1besc" in parsed.updates[0].content

    # Genuinely invalid schema (unsafe path) must still fail Pydantic validation
    bad_path_raw = '{"updates": [{"path": "../evil.md", "content": "x"}], "log_entry": "bad"}'
    with pytest.raises(ValidationError):
        cw.parse_llm_output(bad_path_raw)


def test_compile_wiki_web_search_config_and_prompt_rules(tmp_path):
    cw = _load_compile_wiki_module()

    # Default is disabled
    assert cw.resolve_ai_config({"AI_API_KEY": "k"})["enable_web_search"] is False
    for truthy in ("true", "TRUE", "1", "yes", "On"):
        assert (
            cw.resolve_ai_config({"AI_API_KEY": "k", "ENABLE_WEB_SEARCH": truthy})[
                "enable_web_search"
            ]
            is True
        )
    for falsy in ("false", "FALSE", "0", "no", "off", ""):
        assert (
            cw.resolve_ai_config({"AI_API_KEY": "k", "ENABLE_WEB_SEARCH": falsy})[
                "enable_web_search"
            ]
            is False
        )

    # Prompt includes Librarian Annotation separation + active/inactive web search status
    (tmp_path / "wiki" / "skills").mkdir(parents=True)
    (tmp_path / "wiki" / "SCHEMA.md").write_text("# Schema\n", encoding="utf-8")
    (tmp_path / "wiki" / "skills" / "ingest.md").write_text("# Ingest\n", encoding="utf-8")
    (tmp_path / "wiki" / "vault.json").write_text('{"version":1}\n', encoding="utf-8")

    sys_off, _ = cw._build_prompt(tmp_path, "ingest", {}, enable_web_search=False)
    assert "[!librarian] Librarian Annotation" in sys_off
    assert "INACTIVE" in sys_off
    assert "NEVER invent or fabricate URLs" in sys_off

    sys_on, _ = cw._build_prompt(tmp_path, "ingest", {}, enable_web_search=True)
    assert "[!librarian] Librarian Annotation" in sys_on
    assert "ACTIVE" in sys_on
    assert "NEVER search the web for private names" in sys_on


def test_compile_wiki_call_llm_web_search_grounding_and_fallback(capsys):
    import types

    cw = _load_compile_wiki_module()

    def _make_completion_response(content: str):
        msg = types.SimpleNamespace(content=content)
        return types.SimpleNamespace(choices=[types.SimpleNamespace(message=msg)])

    valid_json = (
        '{"updates": [{"path": "wiki/references/react.md", '
        '"content": "---\\ntype: reference\\n---\\n> [!librarian] Librarian Annotation\\n> React docs.", '
        '"summary": "Added annotation"}], "log_entry": "Enriched React page"}'
    )

    # 1. Gemini + ENABLE_WEB_SEARCH=true -> tools=[{"googleSearch": {}}] and NO response_format
    calls: list[dict] = []

    def _fake_gemini_completion(**kwargs):
        calls.append(kwargs)
        return _make_completion_response(f"```json\n{valid_json}\n```")

    fake_litellm = types.SimpleNamespace(completion=_fake_gemini_completion)
    with patch.dict(sys.modules, {"litellm": fake_litellm}):
        out = cw.call_llm(
            "sys",
            "usr",
            cfg={
                "model": "gemini/gemini-2.5-flash",
                "api_key": "gem-key",
                "api_base": None,
                "enable_web_search": True,
            },
        )
    assert len(out.updates) == 1
    assert len(calls) == 1
    assert calls[0]["tools"] == [{"googleSearch": {}}]
    assert "response_format" not in calls[0]
    assert calls[0]["drop_params"] is True

    # 2. Non-Gemini provider + ENABLE_WEB_SEARCH=true -> web_search_options + drop_params
    calls.clear()
    with patch.dict(sys.modules, {"litellm": fake_litellm}):
        cw.call_llm(
            "sys",
            "usr",
            cfg={
                "model": "openai/gpt-4o-mini",
                "api_key": "oa-key",
                "api_base": None,
                "enable_web_search": True,
            },
        )
    assert len(calls) == 1
    assert calls[0]["web_search_options"] == {"search_context_size": "medium"}
    assert calls[0]["response_format"] == {"type": "json_object"}
    assert calls[0]["drop_params"] is True

    # 3. Runtime rejection of web search -> warns and retries once cleanly with fallback_system_prompt
    retry_calls: list[dict] = []

    def _fake_flaky_completion(**kwargs):
        retry_calls.append(kwargs)
        if len(retry_calls) == 1:
            raise RuntimeError("Tool googleSearch is not supported by this model")
        return _make_completion_response(valid_json)

    fake_litellm_flaky = types.SimpleNamespace(completion=_fake_flaky_completion)
    with patch.dict(sys.modules, {"litellm": fake_litellm_flaky}):
        out_fallback = cw.call_llm(
            "sys-active-search",
            "usr",
            cfg={
                "model": "gemini/gemini-2.0-flash-lite",
                "api_key": "gem-key",
                "api_base": None,
                "enable_web_search": True,
            },
            fallback_system_prompt="sys-inactive-search",
        )
    assert len(out_fallback.updates) == 1
    assert len(retry_calls) == 2
    assert retry_calls[0].get("tools") == [{"googleSearch": {}}]
    assert retry_calls[0]["messages"][0]["content"] == "sys-active-search"
    assert "tools" not in retry_calls[1]
    assert "web_search_options" not in retry_calls[1]
    assert retry_calls[1]["response_format"] == {"type": "json_object"}
    assert retry_calls[1]["messages"][0]["content"] == "sys-inactive-search"
    captured = capsys.readouterr()
    assert "retrying once without web search" in captured.err

    # 4. Grounded call returning non-JSON prose -> retries once in JSON-object mode and succeeds
    prose_calls: list[dict] = []

    def _fake_prose_then_json(**kwargs):
        prose_calls.append(kwargs)
        if len(prose_calls) == 1:
            return _make_completion_response(
                "Sure! Here is a summary of React without any JSON formatting."
            )
        return _make_completion_response(valid_json)

    fake_litellm_prose = types.SimpleNamespace(completion=_fake_prose_then_json)
    with patch.dict(sys.modules, {"litellm": fake_litellm_prose}):
        out_recovered = cw.call_llm(
            "sys-active-search",
            "usr",
            cfg={
                "model": "gemini/gemini-2.5-flash",
                "api_key": "gem-key",
                "api_base": None,
                "enable_web_search": True,
            },
            fallback_system_prompt="sys-inactive-search",
        )
    assert len(out_recovered.updates) == 1
    assert len(prose_calls) == 2
    assert prose_calls[1]["response_format"] == {"type": "json_object"}
    assert prose_calls[1]["messages"][0]["content"] == "sys-inactive-search"

    # 5. Auth (401), quota/rate-limit (429), and UnsafeWikiPathError fail fast without retrying
    class _HttpStatusError(RuntimeError):
        def __init__(self, msg: str, status_code: int):
            super().__init__(msg)
            self.status_code = status_code

    for code in (401, 429):
        fast_fail_calls: list[dict] = []

        def _fake_auth_fail(**kwargs):
            fast_fail_calls.append(kwargs)
            raise _HttpStatusError(f"HTTP {code}", code)

        with patch.dict(
            sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_auth_fail)}
        ):
            with pytest.raises(_HttpStatusError):
                cw.call_llm(
                    "sys-active-search",
                    "usr",
                    cfg={
                        "model": "gemini/gemini-2.5-flash",
                        "api_key": "bad-key",
                        "api_base": None,
                        "enable_web_search": True,
                    },
                    fallback_system_prompt="sys-inactive-search",
                )
        assert len(fast_fail_calls) == 1

    unsafe_calls: list[dict] = []

    def _fake_unsafe_path(**kwargs):
        unsafe_calls.append(kwargs)
        return _make_completion_response(
            '{"updates": [{"path": "../escape.md", "content": "nope"}], "log_entry": "bad"}'
        )

    with patch.dict(
        sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_unsafe_path)}
    ):
        with pytest.raises(ValidationError):
            cw.call_llm(
                "sys-active-search",
                "usr",
                cfg={
                    "model": "gemini/gemini-2.5-flash",
                    "api_key": "gem-key",
                    "api_base": None,
                    "enable_web_search": True,
                },
                fallback_system_prompt="sys-inactive-search",
            )
    assert len(unsafe_calls) == 1


def _load_web_search_module():
    script_path = (
        Path(__file__).resolve().parents[2]
        / "wiki-vault-template"
        / "scripts"
        / "web_search.py"
    )
    spec = importlib.util.spec_from_file_location("web_search_under_test", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def test_enrich_privacy_filter_and_freshness_skip(tmp_path):
    cw = _load_compile_wiki_module()
    wiki = tmp_path / "wiki"
    (wiki / "people").mkdir(parents=True)
    (wiki / "thoughts").mkdir(parents=True)
    (wiki / "summaries").mkdir(parents=True)
    (wiki / "topics").mkdir(parents=True)
    (wiki / "references").mkdir(parents=True)
    (wiki / "projects").mkdir(parents=True)

    # Protected & excluded archetypes must never be selected
    (wiki / "SCHEMA.md").write_text("# Schema\n", encoding="utf-8")
    (wiki / "index.md").write_text("---\ntype: hub\n---\n# Index\n", encoding="utf-8")
    (wiki / "log.md").write_text("# Log\n", encoding="utf-8")
    (wiki / "people" / "dana.md").write_text(
        "---\ntype: person\nupdated: 2026-12-20\n---\n# Dana\nClose friend.\n",
        encoding="utf-8",
    )
    (wiki / "thoughts" / "midnight-reflection.md").write_text(
        "---\ntype: thought\nupdated: 2026-12-20\n---\n# Midnight Reflection\nPersonal feeling.\n",
        encoding="utf-8",
    )
    (wiki / "summaries" / "2026-12.md").write_text(
        "---\ntype: chronicle\nupdated: 2026-12-20\n---\n# Dec 2026\n",
        encoding="utf-8",
    )
    (wiki / "topics" / "hub-map.md").write_text(
        "---\ntype: hub\nupdated: 2026-12-20\n---\n# Hub\n",
        encoding="utf-8",
    )
    (wiki / "topics" / "private-no-wiki.md").write_text(
        "---\ntype: concept\ntags: [no-wiki]\nupdated: 2026-12-20\n---\n# Private\n",
        encoding="utf-8",
    )
    (wiki / "topics" / "optout-frontmatter.md").write_text(
        "---\ntype: concept\nno_enrich: true\nupdated: 2026-12-20\n---\n# Opt Out\n",
        encoding="utf-8",
    )
    (wiki / "topics" / "optout-body.md").write_text(
        "---\ntype: concept\nupdated: 2026-12-20\n---\n# Opt Out Body\nKeep local #no-enrich.\n",
        encoding="utf-8",
    )

    # Already enriched and unchanged -> skipped unless force_enrich=True
    (wiki / "references" / "already-done.md").write_text(
        "---\ntype: book\nupdated: 2026-12-18\nenriched: 2026-12-19\n---\n# Done Book\n",
        encoding="utf-8",
    )

    # Eligible public pages: unenriched concept + stale-enriched project (updated > enriched)
    (wiki / "topics" / "wal-mode.md").write_text(
        "---\ntype: concept\nupdated: 2026-12-20\n---\n# SQLite WAL Mode\n",
        encoding="utf-8",
    )
    (wiki / "projects" / "endeavor.md").write_text(
        "---\ntype: project\nupdated: 2026-12-21\nenriched: 2026-12-15\n---\n# Endeavor\n",
        encoding="utf-8",
    )

    candidates = cw.select_enrich_candidates(tmp_path, max_pages=10, force_enrich=False)
    rel_paths = [rel for rel, _p in candidates]
    assert set(rel_paths) == {"wiki/topics/wal-mode.md", "wiki/projects/endeavor.md"}

    # Respects max_pages cap
    capped = cw.select_enrich_candidates(tmp_path, max_pages=1, force_enrich=False)
    assert len(capped) == 1
    assert capped[0][0] == "wiki/projects/endeavor.md"

    # --force-enrich includes already-enriched public pages, still excludes private/person/hub/chronicle
    forced = cw.select_enrich_candidates(tmp_path, max_pages=10, force_enrich=True)
    forced_rels = {rel for rel, _p in forced}
    assert forced_rels == {
        "wiki/topics/wal-mode.md",
        "wiki/projects/endeavor.md",
        "wiki/references/already-done.md",
    }


def test_web_search_tavily_and_keyless_ddgs_wikipedia_en_he():
    ws = _load_web_search_module()

    # 1. Tavily mode in `auto` when TAVILY_API_KEY is present (dedupes URLs & truncates snippets)
    long_excerpt = "SQLite WAL mode improves concurrency. " * 40
    tavily_resp = _mock_response(
        200,
        {
            "results": [
                {
                    "title": "Write-Ahead Logging",
                    "url": "https://www.sqlite.org/wal.html",
                    "content": long_excerpt,
                },
                {
                    "title": "Duplicate URL",
                    "url": "https://www.sqlite.org/wal.html/",
                    "content": "Should be deduplicated.",
                },
            ]
        },
    )
    with patch.object(ws.requests, "post", return_value=tavily_resp) as mock_post:
        res = ws.search_web(
            "SQLite WAL mode",
            env={"WEB_SEARCH_BACKEND": "auto", "TAVILY_API_KEY": "tvly-free-key"},
            max_snippet_chars=120,
        )
    assert mock_post.call_count == 1
    assert mock_post.call_args.kwargs["headers"]["Authorization"] == "Bearer tvly-free-key"
    assert "api_key" not in mock_post.call_args.kwargs["json"]
    assert mock_post.call_args.kwargs["json"]["search_depth"] == "basic"
    assert len(res) == 1
    assert res[0].source == "tavily"
    assert res[0].url == "https://www.sqlite.org/wal.html"
    assert len(res[0].snippet) <= 120

    # 2. Keyless fallback (no TAVILY_API_KEY) uses ddgs + Wikipedia HE & EN for Hebrew queries
    class _FakeDDGS:
        def __init__(self, timeout=10):
            self.timeout = timeout

        def text(self, query, max_results=4):
            return [
                {
                    "title": "למידה מבוזרת - מאמר",
                    "href": "https://example.org/spaced-repetition",
                    "body": "חזרה מרווחת משפרת זיכרון לטווח ארוך.",
                }
            ]

    wiki_hosts_called: list[str] = []

    def _fake_get(url, **kwargs):
        if "he.wikipedia.org/w/api.php" in url:
            wiki_hosts_called.append("he")
            return _mock_response(
                200, {"query": {"search": [{"title": "חזרה מרווחת"}]}}
            )
        if "en.wikipedia.org/w/api.php" in url:
            wiki_hosts_called.append("en")
            return _mock_response(
                200, {"query": {"search": [{"title": "Spaced repetition"}]}}
            )
        if "he.wikipedia.org/api/rest_v1/page/summary/" in url:
            return _mock_response(
                200,
                {
                    "title": "חזרה מרווחת",
                    "extract": "חזרה מרווחת היא שיטת למידה מבוססת ראיות.",
                    "content_urls": {
                        "desktop": {
                            "page": "https://he.wikipedia.org/wiki/%D7%97%D7%96%D7%A8%D7%94"
                        }
                    },
                },
            )
        if "en.wikipedia.org/api/rest_v1/page/summary/" in url:
            return _mock_response(
                200,
                {
                    "title": "Spaced repetition",
                    "extract": "Spaced repetition is an evidence-based learning technique.",
                    "content_urls": {
                        "desktop": {
                            "page": "https://en.wikipedia.org/wiki/Spaced_repetition"
                        }
                    },
                },
            )
        return _mock_response(404, {})

    fake_ddgs_mod = types.SimpleNamespace(DDGS=_FakeDDGS)
    with (
        patch.dict(sys.modules, {"ddgs": fake_ddgs_mod}),
        patch.object(ws.requests, "get", side_effect=_fake_get),
    ):
        res_fallback = ws.search_web(
            "חזרה מרווחת Spaced repetition",
            env={"WEB_SEARCH_BACKEND": "auto"},
        )
    assert "he" in wiki_hosts_called and "en" in wiki_hosts_called
    sources = {r.source for r in res_fallback}
    assert sources == {"ddgs", "wikipedia"}
    assert len(res_fallback) == 3

    # 3. Tavily runtime error in `auto` mode falls back cleanly to keyless ddgs + wikipedia
    with (
        patch.object(ws.requests, "post", side_effect=RuntimeError("tavily timeout")),
        patch.dict(sys.modules, {"ddgs": fake_ddgs_mod}),
        patch.object(ws.requests, "get", side_effect=_fake_get),
    ):
        res_recovered = ws.search_web(
            "Spaced repetition",
            env={"WEB_SEARCH_BACKEND": "auto", "TAVILY_API_KEY": "tvly-key"},
        )
    assert any(r.source == "ddgs" for r in res_recovered)
    assert any(r.source == "wikipedia" for r in res_recovered)


def test_compile_wiki_enrich_mode_two_step_json_for_flash_lite(tmp_path):
    cw = _load_compile_wiki_module()
    ws = _load_web_search_module()

    wiki = tmp_path / "wiki"
    (wiki / "skills").mkdir(parents=True)
    (wiki / "topics").mkdir(parents=True)
    (wiki / "people").mkdir(parents=True)
    (wiki / "SCHEMA.md").write_text("# Schema\n", encoding="utf-8")
    (wiki / "skills" / "enrich.md").write_text(
        "# Skill: Enrich\nWrite substantive [!librarian] prose.\n", encoding="utf-8"
    )
    (wiki / "log.md").write_text("# Librarian Log\n", encoding="utf-8")

    concept_page = wiki / "topics" / "sqlite-wal.md"
    concept_page.write_text(
        "---\n"
        "type: concept\n"
        "tags: [sqlite, database]\n"
        "updated: 2026-12-20\n"
        "---\n\n"
        "# SQLite WAL Mode\n\n"
        "Using WAL mode for local persistence [[2026-12-20]].\n",
        encoding="utf-8",
    )
    # Person page must be skipped completely (zero LLM/search calls)
    (wiki / "people" / "alex.md").write_text(
        "---\ntype: person\nupdated: 2026-12-20\n---\n# Alex\nFriend.\n",
        encoding="utf-8",
    )

    llm_calls: list[dict] = []

    def _make_resp(content: str):
        return types.SimpleNamespace(
            choices=[
                types.SimpleNamespace(
                    message=types.SimpleNamespace(content=content)
                )
            ]
        )

    def _fake_completion(**kwargs):
        llm_calls.append(kwargs)
        if len(llm_calls) == 1:
            # Pass 1: Query planning JSON
            return _make_resp(
                json.dumps(
                    {
                        "queries": ["SQLite WAL mode concurrency trade-offs"],
                        "skip_reason": "",
                    }
                )
            )
        # Pass 2: Returns ONLY the new > [!librarian] callout block(s)
        annotation_block = (
            "> [!librarian] Why WAL Mode Helps Concurrent Reads\n"
            "> Write-Ahead Logging appends changes to a separate WAL file instead of overwriting "
            "the main database pages directly, allowing readers and a writer to proceed concurrently "
            "without blocking each other ([SQLite WAL Docs](https://www.sqlite.org/wal.html))."
        )
        return _make_resp(
            json.dumps(
                {
                    "annotations": annotation_block,
                    "summary": "Added WAL concurrency annotation",
                    "skip_reason": "",
                }
            )
        )

    fake_results = [
        ws.SearchResult(
            title="Write-Ahead Logging",
            url="https://www.sqlite.org/wal.html",
            snippet="WAL provides significantly more concurrency because readers do not block writers.",
            source="ddgs",
        )
    ]

    search_calls: list[list[str]] = []

    def _fake_search(queries: list[str]):
        search_calls.append(queries)
        return fake_results

    cfg = {
        "model": "gemini/gemini-3.5-flash-lite",
        "api_key": "free-gem-key",
        "api_base": None,
        "enable_web_search": True,  # Even if True, --mode enrich MUST NOT pass googleSearch tools
    }

    with patch.dict(
        sys.modules,
        {
            "litellm": types.SimpleNamespace(completion=_fake_completion),
            "web_search": ws,
        },
    ):
        written = cw.run_enrich_mode(
            tmp_path,
            cfg=cfg,
            max_pages=5,
            force_enrich=False,
            dry_run=False,
            search_fn=_fake_search,
        )

    assert written == ["wiki/topics/sqlite-wal.md", "wiki/log.md"]
    assert len(search_calls) == 1
    assert search_calls[0] == ["SQLite WAL mode concurrency trade-offs"]
    assert len(llm_calls) == 2

    # Both passes MUST use strict JSON mode, timeout=90, and NEVER send googleSearch tools
    for call_kwargs in llm_calls:
        assert call_kwargs["model"] == "gemini/gemini-3.5-flash-lite"
        assert call_kwargs["response_format"] == {"type": "json_object"}
        assert call_kwargs["timeout"] == 90
        assert "tools" not in call_kwargs
        assert "web_search_options" not in call_kwargs

    updated_text = concept_page.read_text(encoding="utf-8")
    # Original user notes preserved byte-for-byte
    assert "Using WAL mode for local persistence [[2026-12-20]]." in updated_text
    assert "## Librarian Annotations" in updated_text
    assert "> [!librarian] Why WAL Mode Helps Concurrent Reads" in updated_text
    assert "https://www.sqlite.org/wal.html" in updated_text
    assert re.search(r"^enriched:\s+\d{4}-\d{2}-\d{2}$", updated_text, re.MULTILINE)

    log_text = (wiki / "log.md").read_text(encoding="utf-8")
    assert "] enrich |" in log_text
    assert "wiki/topics/sqlite-wal.md" in log_text

    # Running enrich a second time skips the now-enriched page unless --force-enrich is set
    second_run = cw.run_enrich_mode(
        tmp_path,
        cfg=cfg,
        max_pages=5,
        force_enrich=False,
        dry_run=False,
        search_fn=_fake_search,
    )
    assert second_run == []
    assert len(llm_calls) == 2


def test_enrich_deterministic_splicing_url_verification_and_mid_batch_429(tmp_path):
    cw = _load_compile_wiki_module()
    ws = _load_web_search_module()

    # 1. Deterministic splicing replaces existing ## Librarian Annotations & preserves user prose verbatim
    original = (
        "---\n"
        "type: concept\n"
        "tags: [db]\n"
        "updated: 2026-12-22\n"
        "enriched: 2026-12-10\n"
        "---\n\n"
        "# Custom Notes\n\n"
        "Exact user prose with special spacing   and [[2026-12-22]].\n\n"
        "## Librarian Annotations\n\n"
        "> [!librarian] Stale Old Annotation\n"
        "> Old outdated context.\n\n"
        "## Personal Follow-ups\n\n"
        "- Keep this trailing user section untouched.\n"
    )
    spliced = cw.splice_librarian_annotations(
        original,
        "> [!librarian] Fresh Context\n> New verified context ([Docs](https://example.org/docs)).",
        "2026-12-27",
    )
    assert "Exact user prose with special spacing   and [[2026-12-22]]." in spliced
    assert "## Personal Follow-ups\n\n- Keep this trailing user section untouched." in spliced
    assert "Stale Old Annotation" not in spliced
    assert "> [!librarian] Fresh Context" in spliced
    assert "enriched: 2026-12-27" in spliced
    assert "enriched: 2026-12-10" not in spliced

    # 2. Programmatic URL verification rejects fabricated URLs not in search results
    search_results = [
        ws.SearchResult(
            title="Verified Docs",
            url="https://example.org/docs",
            snippet="Official documentation excerpt.",
            source="tavily",
        )
    ]
    assert (
        cw.validate_enrich_annotations(
            "> [!librarian] Good\n> Context ([Docs](https://example.org/docs/)).",
            search_results,
            ws,
        )
        is not None
    )
    assert (
        cw.validate_enrich_annotations(
            "> [!librarian] Hallucinated\n> See [Fake](https://fabricated.invalid/page).",
            search_results,
            ws,
        )
        is None
    )
    assert (
        cw.validate_enrich_annotations(
            "Plain prose without any librarian callout.",
            search_results,
            ws,
        )
        is None
    )

    # 3. Mid-batch HTTP 429 saves already-completed enrichments instead of losing progress
    wiki = tmp_path / "wiki"
    (wiki / "skills").mkdir(parents=True)
    (wiki / "topics").mkdir(parents=True)
    (wiki / "SCHEMA.md").write_text("# Schema\n", encoding="utf-8")
    (wiki / "skills" / "enrich.md").write_text("# Enrich\n", encoding="utf-8")
    (wiki / "log.md").write_text("# Librarian Log\n", encoding="utf-8")

    page_a = wiki / "topics" / "alpha.md"
    page_b = wiki / "topics" / "beta.md"
    page_a.write_text(
        "---\ntype: concept\nupdated: 2026-12-26\n---\n# Alpha\nUser note A.\n",
        encoding="utf-8",
    )
    page_b.write_text(
        "---\ntype: concept\nupdated: 2026-12-25\n---\n# Beta\nUser note B.\n",
        encoding="utf-8",
    )

    class _RateLimitError(RuntimeError):
        status_code = 429

    call_count = 0

    def _make_resp(content: str):
        return types.SimpleNamespace(
            choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=content))]
        )

    def _fake_completion_with_429(**kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return _make_resp(json.dumps({"queries": ["Alpha concept"], "skip_reason": ""}))
        if call_count == 2:
            return _make_resp(
                json.dumps(
                    {
                        "annotations": (
                            "> [!librarian] Alpha Background\n"
                            "> Helpful context ([Docs](https://example.org/docs))."
                        ),
                        "summary": "Enriched Alpha",
                        "skip_reason": "",
                    }
                )
            )
        # Second page hits 429 rate limit
        raise _RateLimitError("429 Too Many Requests")

    cfg = {
        "model": "gemini/gemini-3.5-flash-lite",
        "api_key": "free-gem-key",
        "api_base": None,
        "enable_web_search": False,
    }
    with patch.dict(
        sys.modules,
        {
            "litellm": types.SimpleNamespace(completion=_fake_completion_with_429),
            "web_search": ws,
        },
    ):
        written = cw.run_enrich_mode(
            tmp_path,
            cfg=cfg,
            max_pages=5,
            force_enrich=False,
            dry_run=False,
            search_fn=lambda _q: search_results,
        )

    assert written == ["wiki/topics/alpha.md", "wiki/log.md"]
    assert "> [!librarian] Alpha Background" in page_a.read_text(encoding="utf-8")
    assert "Librarian Annotations" not in page_b.read_text(encoding="utf-8")


def test_compile_wiki_transient_backoff_retries_on_call_llm_and_json_mode(capsys):
    cw = _load_compile_wiki_module()

    class _StatusErr(RuntimeError):
        def __init__(self, msg: str, status_code: int):
            super().__init__(msg)
            self.status_code = status_code

    def _make_resp(content: str):
        return types.SimpleNamespace(
            choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=content))]
        )

    valid_compile_json = json.dumps(
        {
            "updates": [{"path": "wiki/topics/retry.md", "content": "# Retry\n"}],
            "log_entry": "Recovered after 503",
        }
    )

    # 1. call_llm retries 503 twice with [5, 15] backoff and succeeds on attempt 3
    sleeps: list[int] = []
    attempts = 0

    def _fake_503_then_ok(**kwargs):
        nonlocal attempts
        attempts += 1
        if attempts <= 2:
            raise _StatusErr("503 Service Unavailable", 503)
        return _make_resp(valid_compile_json)

    cfg = cw.resolve_ai_config({"GEMINI_API_KEY": "gem-key", "AI_MAX_RETRIES": "3"})
    with (
        patch.object(cw, "_sleep", side_effect=sleeps.append),
        patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_503_then_ok)}),
    ):
        out = cw.call_llm("sys", "usr", cfg=cfg)

    assert len(out.updates) == 1
    assert attempts == 3
    assert sleeps == [5, 15]
    stderr_out = capsys.readouterr().err
    assert "retrying attempt 1/3 in 5s" in stderr_out
    assert "retrying attempt 2/3 in 15s" in stderr_out

    # 2. _call_llm_json retries 502 and TimeoutError with [5, 15] backoff and succeeds on attempt 3
    json_sleeps: list[int] = []
    json_attempts = 0

    def _fake_json_transient(**kwargs):
        nonlocal json_attempts
        json_attempts += 1
        if json_attempts == 1:
            raise _StatusErr("502 Bad Gateway", 502)
        if json_attempts == 2:
            raise TimeoutError("request timed out")
        return _make_resp('{"queries": ["SQLite WAL"], "skip_reason": ""}')

    with (
        patch.object(cw, "_sleep", side_effect=json_sleeps.append),
        patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_json_transient)}),
    ):
        raw = cw._call_llm_json("sys", "usr", cfg=cfg)

    assert '"SQLite WAL"' in raw
    assert json_attempts == 3
    assert json_sleeps == [5, 15]


def test_compile_wiki_ordered_failover_and_cross_provider_keys(capsys):
    cw = _load_compile_wiki_module()

    class _StatusErr(RuntimeError):
        def __init__(self, msg: str, status_code: int):
            super().__init__(msg)
            self.status_code = status_code

    def _make_resp(content: str):
        return types.SimpleNamespace(
            choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=content))]
        )

    valid_json = json.dumps(
        {
            "updates": [{"path": "wiki/topics/ok.md", "content": "# OK\n"}],
            "log_entry": "Succeeded on failover",
        }
    )

    # 1. Cross-provider failover: primary hits 429 (immediate, 0 sleep) -> groq hits 404 (immediate, 0 sleep)
    #    -> openrouter succeeds, each with its own provider key and without leaking primary AI_API_BASE
    cfg = cw.resolve_ai_config(
        {
            "AI_MODEL": "gemini/gemini-3.5-flash-lite",
            "AI_API_KEY": "gem-primary-key",
            "AI_API_BASE": "https://gemini-proxy.example.com",
            "AI_FALLBACK_MODELS": "groq/llama-3.3-70b-versatile,openrouter/google/gemini-2.5-flash",
            "GROQ_API_KEY": "groq-secret-key",
            "OPENROUTER_API_KEY": "openrouter-secret-key",
            "AI_MAX_RETRIES": "2",
        }
    )

    sleeps: list[int] = []
    calls: list[dict] = []

    def _fake_cross_provider(**kwargs):
        calls.append(kwargs)
        model = kwargs["model"]
        if model == "gemini/gemini-3.5-flash-lite":
            raise _StatusErr("429 Quota exceeded", 429)
        if model == "groq/llama-3.3-70b-versatile":
            raise _StatusErr("404 Model not found", 404)
        return _make_resp(valid_json)

    with (
        patch.object(cw, "_sleep", side_effect=sleeps.append),
        patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_cross_provider)}),
    ):
        out = cw.call_llm("sys", "usr", cfg=cfg)

    assert len(out.updates) == 1
    assert sleeps == []  # 429 and 404 fail over immediately with zero sleep
    assert [c["model"] for c in calls] == [
        "gemini/gemini-3.5-flash-lite",
        "groq/llama-3.3-70b-versatile",
        "openrouter/google/gemini-2.5-flash",
    ]
    assert calls[0]["api_key"] == "gem-primary-key"
    assert calls[0]["api_base"] == "https://gemini-proxy.example.com"
    assert calls[1]["api_key"] == "groq-secret-key"
    assert "api_base" not in calls[1]
    assert calls[2]["api_key"] == "openrouter-secret-key"
    assert "api_base" not in calls[2]
    stderr_out = capsys.readouterr().err
    assert "failing over to 'groq/llama-3.3-70b-versatile'" in stderr_out
    assert "failing over to 'openrouter/google/gemini-2.5-flash'" in stderr_out

    # 2. Exhausted transient 503 retries on primary -> fails over to same-provider fallback (reusing key & base)
    same_provider_cfg = cw.resolve_ai_config(
        {
            "AI_MODEL": "gemini/gemini-3.5-flash-lite",
            "GEMINI_API_KEY": "gem-shared-key",
            "AI_API_BASE": "https://gemini-proxy.example.com",
            "AI_FALLBACK_MODELS": "gemini/gemini-3.1-flash-lite",
            "AI_MAX_RETRIES": "2",
        }
    )
    sleeps_503: list[int] = []
    calls_503: list[dict] = []

    def _fake_503_exhaust_then_fallback(**kwargs):
        calls_503.append(kwargs)
        if kwargs["model"] == "gemini/gemini-3.5-flash-lite":
            raise _StatusErr("503 Overloaded", 503)
        return _make_resp(valid_json)

    with (
        patch.object(cw, "_sleep", side_effect=sleeps_503.append),
        patch.dict(
            sys.modules,
            {"litellm": types.SimpleNamespace(completion=_fake_503_exhaust_then_fallback)},
        ),
    ):
        out2 = cw.call_llm("sys", "usr", cfg=same_provider_cfg)

    assert len(out2.updates) == 1
    assert sleeps_503 == [5, 15]
    assert [c["model"] for c in calls_503] == [
        "gemini/gemini-3.5-flash-lite",
        "gemini/gemini-3.5-flash-lite",
        "gemini/gemini-3.5-flash-lite",
        "gemini/gemini-3.1-flash-lite",
    ]
    assert calls_503[-1]["api_key"] == "gem-shared-key"
    assert calls_503[-1]["api_base"] == "https://gemini-proxy.example.com"


def test_compile_wiki_hard_fail_fast_and_grounded_transient_retry():
    cw = _load_compile_wiki_module()

    class _StatusErr(RuntimeError):
        def __init__(self, msg: str, status_code: int):
            super().__init__(msg)
            self.status_code = status_code

    def _make_resp(content: str):
        return types.SimpleNamespace(
            choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=content))]
        )

    cfg_with_fallbacks = cw.resolve_ai_config(
        {
            "AI_MODEL": "gemini/gemini-3.5-flash-lite",
            "GEMINI_API_KEY": "gem-key",
            "AI_FALLBACK_MODELS": "groq/llama-3.3-70b-versatile",
            "GROQ_API_KEY": "groq-key",
            "AI_MAX_RETRIES": "3",
        }
    )

    # 1. 401 and 403 fail immediately with zero retries and zero failover
    for code in (401, 403):
        calls: list[dict] = []
        sleeps: list[int] = []

        def _fake_auth(**kwargs):
            calls.append(kwargs)
            raise _StatusErr(f"HTTP {code}", code)

        with (
            patch.object(cw, "_sleep", side_effect=sleeps.append),
            patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_auth)}),
        ):
            with pytest.raises(_StatusErr):
                cw.call_llm("sys", "usr", cfg=cfg_with_fallbacks)
        assert len(calls) == 1
        assert sleeps == []

    # 2. UnsafeWikiPathError and invalid Pydantic JSON fail fast with zero retries and zero failover
    for bad_payload in (
        '{"updates": [{"path": "../escape.md", "content": "nope"}]}',
        "definitely not valid json at all",
    ):
        calls_bad: list[dict] = []
        sleeps_bad: list[int] = []

        def _fake_bad(**kwargs):
            calls_bad.append(kwargs)
            return _make_resp(bad_payload)

        with (
            patch.object(cw, "_sleep", side_effect=sleeps_bad.append),
            patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_bad)}),
        ):
            with pytest.raises(ValidationError):
                cw.call_llm("sys", "usr", cfg=cfg_with_fallbacks)
        assert len(calls_bad) == 1
        assert sleeps_bad == []

    # 3. Grounded call hitting transient 503 retries the grounded call cleanly without dropping web search
    grounded_cfg = cw.resolve_ai_config(
        {
            "AI_MODEL": "gemini/gemini-3.5-flash-lite",
            "GEMINI_API_KEY": "gem-key",
            "ENABLE_WEB_SEARCH": "true",
            "AI_MAX_RETRIES": "2",
        }
    )
    grounded_calls: list[dict] = []
    grounded_sleeps: list[int] = []
    valid_json = json.dumps(
        {
            "updates": [{"path": "wiki/topics/grounded.md", "content": "# Grounded\n"}],
            "log_entry": "Grounded ok",
        }
    )

    def _fake_grounded_503(**kwargs):
        grounded_calls.append(kwargs)
        if len(grounded_calls) == 1:
            raise _StatusErr("503 Service Unavailable", 503)
        return _make_resp(valid_json)

    with (
        patch.object(cw, "_sleep", side_effect=grounded_sleeps.append),
        patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_grounded_503)}),
    ):
        res = cw.call_llm(
            "sys-active",
            "usr",
            cfg=grounded_cfg,
            fallback_system_prompt="sys-inactive",
        )

    assert len(res.updates) == 1
    assert grounded_sleeps == [5]
    assert len(grounded_calls) == 2
    # Both attempts stayed grounded (no unnecessary fallback to non-search, no retry multiplication)
    assert grounded_calls[0].get("tools") == [{"googleSearch": {}}]
    assert grounded_calls[1].get("tools") == [{"googleSearch": {}}]


def test_compile_wiki_skips_unconfigured_cross_provider_fallback_without_key_leak(capsys):
    cw = _load_compile_wiki_module()

    class _RateLimitErr(RuntimeError):
        status_code = 429

    class _BoolStatusErr(RuntimeError):
        status_code = True

    assert cw._get_status_code(_BoolStatusErr("bool")) is None

    def _make_resp(content: str):
        return types.SimpleNamespace(
            choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=content))]
        )

    valid_json = json.dumps(
        {
            "updates": [{"path": "wiki/topics/safe-failover.md", "content": "# Safe\n"}],
            "log_entry": "Succeeded on same-provider fallback after skipping unconfigured groq",
        }
    )

    cfg = cw.resolve_ai_config(
        {
            "AI_MODEL": "gemini/gemini-3.5-flash-lite",
            "GEMINI_API_KEY": "gem-only-secret",
            "AI_FALLBACK_MODELS": "groq/llama-3.3-70b-versatile,gemini/gemini-3.1-flash-lite",
        }
    )

    calls: list[dict] = []

    def _fake_completion(**kwargs):
        calls.append(kwargs)
        if kwargs["model"] == "gemini/gemini-3.5-flash-lite":
            raise _RateLimitErr("429 Quota exceeded")
        return _make_resp(valid_json)

    with (
        patch.object(cw, "_sleep"),
        patch.dict(sys.modules, {"litellm": types.SimpleNamespace(completion=_fake_completion)}),
    ):
        out = cw.call_llm("sys", "usr", cfg=cfg)

    assert len(out.updates) == 1
    # Groq must NEVER be invoked or receive GEMINI_API_KEY; failover lands cleanly on gemini-3.1-flash-lite
    assert [c["model"] for c in calls] == [
        "gemini/gemini-3.5-flash-lite",
        "gemini/gemini-3.1-flash-lite",
    ]
    assert calls[0]["api_key"] == "gem-only-secret"
    assert calls[1]["api_key"] == "gem-only-secret"
    stderr_out = capsys.readouterr().err
    assert "Skipping fallback model 'groq/llama-3.3-70b-versatile'" in stderr_out
