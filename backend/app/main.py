from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from googleapiclient.errors import HttpError
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from .auth import clear_crypto_caches
from .config import get_session_secret, settings
from .services.github_pat import (
    GitHubJournalNotAuthenticatedError,
    GitHubJournalValidationError,
)
from .services.llm_chat_broker import (
    LlmChatNotConfiguredError,
    LlmChatValidationError,
)
from .google_calendar import (
    GoogleCalendarNotAuthenticatedError,
    GoogleCalendarNotConfiguredError,
)
from .google_drive import (
    GoogleDriveNotAuthenticatedError,
    GoogleDriveNotConfiguredError,
)
from .migrations import run_migrations
from .rate_limit import limiter
from .routers import account, agent, auth, calendar, chat, journal, todos, wiki

logger = logging.getLogger("endeavor.main")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_session_secret(persist_if_missing=True)
    clear_crypto_caches()
    if settings.auto_migrate:
        run_migrations()
    yield


app = FastAPI(
    title="Endeavor API",
    version="0.4.0",
    description="Endeavor — multi-user nested to-do lists & Google Calendar PWA backend.",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)  # type: ignore[arg-type]


@app.exception_handler(GoogleCalendarNotConfiguredError)
async def _handle_calendar_not_configured(
    _request: Request, exc: GoogleCalendarNotConfiguredError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": str(exc)},
    )


@app.exception_handler(GoogleCalendarNotAuthenticatedError)
async def _handle_calendar_not_authenticated(
    _request: Request, exc: GoogleCalendarNotAuthenticatedError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_401_UNAUTHORIZED,
        content={"detail": str(exc)},
    )


@app.exception_handler(GoogleDriveNotConfiguredError)
async def _handle_drive_not_configured(
    _request: Request, exc: GoogleDriveNotConfiguredError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": str(exc)},
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(GoogleDriveNotAuthenticatedError)
async def _handle_drive_not_authenticated(
    _request: Request, exc: GoogleDriveNotAuthenticatedError
) -> JSONResponse:
    # Intentionally omits X-App-Auth-Required so Drive 401 never logs the user out of Endeavor
    return JSONResponse(
        status_code=status.HTTP_401_UNAUTHORIZED,
        content={"detail": str(exc)},
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(GitHubJournalNotAuthenticatedError)
async def _handle_github_not_authenticated(
    _request: Request, exc: GitHubJournalNotAuthenticatedError
) -> JSONResponse:
    # Intentionally omits X-App-Auth-Required so GitHub 401 never logs the user out of Endeavor
    return JSONResponse(
        status_code=status.HTTP_401_UNAUTHORIZED,
        content={"detail": str(exc)},
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(GitHubJournalValidationError)
async def _handle_github_validation_error(
    _request: Request, exc: GitHubJournalValidationError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"detail": str(exc)},
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(LlmChatNotConfiguredError)
async def _handle_llm_chat_not_configured(
    _request: Request, exc: LlmChatNotConfiguredError
) -> JSONResponse:
    # Intentionally omits X-App-Auth-Required so unconnected BYOK AI 401 never logs the user out
    return JSONResponse(
        status_code=status.HTTP_401_UNAUTHORIZED,
        content={"detail": str(exc)},
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


@app.exception_handler(LlmChatValidationError)
async def _handle_llm_chat_validation_error(
    _request: Request, exc: LlmChatValidationError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"detail": str(exc)},
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


@app.exception_handler(HttpError)
async def _handle_google_http_error(
    _request: Request, exc: HttpError
) -> JSONResponse:
    code = exc.resp.status if exc.resp is not None else status.HTTP_502_BAD_GATEWAY
    logger.warning("Google API HTTP %s: %s", code, exc._get_reason())
    return JSONResponse(
        status_code=code,
        content={"detail": f"Google API error: {exc._get_reason()}"},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Requested-With"],
)

# API routes always registered before static/SPA fallback
app.include_router(auth.router)
app.include_router(account.router)
app.include_router(agent.router)
app.include_router(agent.proposals_router)
app.include_router(todos.router)
app.include_router(calendar.router)
app.include_router(chat.router)
app.include_router(journal.router)
app.include_router(wiki.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# Single-server production mode: serve built React PWA when frontend/dist exists
_frontend_dist = settings.resolved_frontend_dist_dir
_index_html = _frontend_dist / "index.html"
if _frontend_dist.is_dir() and _index_html.is_file():
    _assets_dir = _frontend_dist / "assets"
    if _assets_dir.is_dir():
        app.mount(
            "/assets",
            StaticFiles(directory=str(_assets_dir)),
            name="frontend-assets",
        )

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")

        if full_path:
            candidate = (_frontend_dist / full_path).resolve()
            if candidate.is_relative_to(_frontend_dist) and candidate.is_file():
                headers = (
                    {"Cache-Control": "no-cache"}
                    if candidate.name
                    in {"sw.js", "manifest.json", "manifest.webmanifest", "index.html"}
                    else None
                )
                return FileResponse(candidate, headers=headers)

        return FileResponse(_index_html, headers={"Cache-Control": "no-cache"})
