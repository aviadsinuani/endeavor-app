from datetime import datetime, timezone
import json
import logging
import re
from typing import Any, Optional

import requests as http_requests
from sqlmodel import Session

from ..auth import decrypt_secret, encrypt_secret
from ..models import OAuthToken
from .google_oauth import get_oauth_token_record

logger = logging.getLogger("endeavor.services.github_pat")

GITHUB_PROVIDER_KEY = "github"
GITHUB_WIKI_PROVIDER_KEY = "github_wiki"
GITHUB_API_BASE = "https://api.github.com"
_REPO_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]+$")


class GitHubJournalNotAuthenticatedError(RuntimeError):
    """Raised when the user's GitHub storage is not connected or revoked."""


class GitHubJournalValidationError(RuntimeError):
    """Raised when GitHub PAT or repository validation fails."""


def _github_headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Endeavor-PWA",
    }


def _parse_stored_payload(record: OAuthToken) -> Optional[dict[str, Any]]:
    try:
        raw = decrypt_secret(record.token_json)
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except Exception as exc:
        logger.warning(
            "Could not decrypt stored GitHub token for user %s: %s",
            record.user_id,
            exc,
        )
        return None


def connect_github_pat(
    session: Session,
    user_id: int,
    *,
    token: str,
    owner: Optional[str],
    repo: str,
    branch: str = "main",
    provider_key: str = GITHUB_PROVIDER_KEY,
    require_push: bool = True,
) -> dict[str, Any]:
    clean_token = token.strip()
    clean_repo = repo.strip()
    clean_branch = branch.strip() or "main"
    clean_owner = owner.strip() if owner else None
    resource_label = "wiki" if provider_key == GITHUB_WIKI_PROVIDER_KEY else "journal"
    perm_hint = (
        "Contents (Read & Write)"
        if require_push
        else "Contents (Read-only or Read & Write)"
    )

    if not _REPO_SEGMENT_RE.match(clean_repo):
        raise GitHubJournalValidationError("Invalid GitHub repository name.")
    if clean_owner and not _REPO_SEGMENT_RE.match(clean_owner):
        raise GitHubJournalValidationError("Invalid GitHub owner / username.")
    if not _BRANCH_RE.match(clean_branch) or ".." in clean_branch:
        raise GitHubJournalValidationError("Invalid GitHub branch name.")

    headers = _github_headers(clean_token)

    # 1. Verify token identity
    try:
        user_res = http_requests.get(
            f"{GITHUB_API_BASE}/user", headers=headers, timeout=10
        )
    except Exception as exc:
        raise GitHubJournalValidationError(
            f"Could not reach GitHub API to verify token: {exc}"
        ) from exc

    if user_res.status_code == 401:
        raise GitHubJournalValidationError(
            f"GitHub token is invalid or expired. Generate a Fine-Grained Personal Access Token with {perm_hint} on your {resource_label} repo."
        )
    if not user_res.ok:
        raise GitHubJournalValidationError(
            f"GitHub token verification failed (HTTP {user_res.status_code})."
        )

    user_data = user_res.json() if user_res.content else {}
    account_login = str(user_data.get("login") or "").strip() or None
    resolved_owner = clean_owner or account_login
    if not resolved_owner:
        raise GitHubJournalValidationError(
            "Could not determine GitHub username. Please provide the repository owner."
        )

    # 2. Verify repository access
    try:
        repo_res = http_requests.get(
            f"{GITHUB_API_BASE}/repos/{resolved_owner}/{clean_repo}",
            headers=headers,
            timeout=10,
        )
    except Exception as exc:
        raise GitHubJournalValidationError(
            f"Could not verify repository {resolved_owner}/{clean_repo}: {exc}"
        ) from exc

    if repo_res.status_code == 404:
        raise GitHubJournalValidationError(
            f"Repository '{resolved_owner}/{clean_repo}' was not found or token lacks access to it. Create the private repo on GitHub first and grant {perm_hint}."
        )
    if repo_res.status_code in (401, 403):
        raise GitHubJournalValidationError(
            f"Token does not have permission to access '{resolved_owner}/{clean_repo}'."
        )
    if not repo_res.ok:
        raise GitHubJournalValidationError(
            f"Repository check failed for '{resolved_owner}/{clean_repo}' (HTTP {repo_res.status_code})."
        )

    repo_data = repo_res.json() if repo_res.content else {}
    perms = repo_data.get("permissions")
    if require_push and isinstance(perms, dict) and perms.get("push") is False:
        raise GitHubJournalValidationError(
            f"Token has read-only access to '{resolved_owner}/{clean_repo}'. Grant Contents: Read and write."
        )

    payload = {
        "token": clean_token,
        "owner": resolved_owner,
        "repo": clean_repo,
        "branch": clean_branch,
        "account_login": account_login,
    }
    encrypted = encrypt_secret(json.dumps(payload))
    now = datetime.now(timezone.utc)

    existing = get_oauth_token_record(
        session, user_id, provider_key, for_update=True
    )
    if existing:
        existing.token_json = encrypted
        existing.account_email = account_login
        existing.updated_at = now
        session.add(existing)
    else:
        session.add(
            OAuthToken(
                user_id=user_id,
                provider=provider_key,
                account_email=account_login,
                token_json=encrypted,
                updated_at=now,
            )
        )
    session.commit()
    return get_github_status(session, user_id, provider_key=provider_key)


def disconnect_github(
    session: Session, user_id: int, *, provider_key: str = GITHUB_PROVIDER_KEY
) -> None:
    existing = get_oauth_token_record(
        session, user_id, provider_key, for_update=True
    )
    if existing is None:
        return
    session.delete(existing)
    session.commit()


def get_github_status(
    session: Session, user_id: int, *, provider_key: str = GITHUB_PROVIDER_KEY
) -> dict[str, Any]:
    record = get_oauth_token_record(session, user_id, provider_key)
    if record is None:
        return {
            "configured": True,
            "authenticated": False,
            "owner": None,
            "repo": None,
            "branch": "main",
            "account_login": None,
            "message": "Connect a private GitHub repository using a Fine-Grained Personal Access Token.",
        }

    data = _parse_stored_payload(record)
    if (
        not data
        or not data.get("token")
        or not data.get("owner")
        or not data.get("repo")
    ):
        return {
            "configured": True,
            "authenticated": False,
            "owner": None,
            "repo": None,
            "branch": "main",
            "account_login": None,
            "message": "Stored GitHub credentials are invalid. Please reconnect your repository.",
        }

    owner = str(data["owner"])
    repo = str(data["repo"])
    branch = str(data.get("branch") or "main")
    account_login = str(data.get("account_login") or record.account_email or "") or None
    return {
        "configured": True,
        "authenticated": True,
        "owner": owner,
        "repo": repo,
        "branch": branch,
        "account_login": account_login,
        "message": f"Connected to {owner}/{repo} ({branch}).",
    }


def mint_github_token(
    session: Session, user_id: int, *, provider_key: str = GITHUB_PROVIDER_KEY
) -> dict[str, Any]:
    """Return RAM-only GitHub token + repo metadata for direct browser <-> GitHub sync.

    Never touches or logs journal or wiki content.
    """
    resource_label = "wiki" if provider_key == GITHUB_WIKI_PROVIDER_KEY else "journal"
    record = get_oauth_token_record(session, user_id, provider_key)
    if record is None:
        raise GitHubJournalNotAuthenticatedError(
            f"GitHub {resource_label} storage is not connected. Connect a repository in Account -> Integrations."
        )

    data = _parse_stored_payload(record)
    if (
        not data
        or not data.get("token")
        or not data.get("owner")
        or not data.get("repo")
    ):
        raise GitHubJournalNotAuthenticatedError(
            "Stored GitHub credentials need reconnection."
        )

    return {
        "access_token": str(data["token"]),
        "owner": str(data["owner"]),
        "repo": str(data["repo"]),
        "branch": str(data.get("branch") or "main"),
        "account_login": str(data.get("account_login") or record.account_email or "")
        or None,
    }
