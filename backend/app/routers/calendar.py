from datetime import datetime, timedelta, timezone
import hmac
import logging
from typing import Any, Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlmodel import Session

from ..auth import (
    clear_oauth_state_cookie,
    get_current_user,
    get_optional_user,
    read_oauth_state_cookie,
    require_user_id,
    set_oauth_state_cookie,
)
from ..config import settings
from ..database import get_session
from ..google_calendar import (
    PRIMARY_CALENDAR_ID,
    build_google_time,
    create_web_oauth_flow,
    disconnect_calendar,
    format_google_event,
    get_calendar_service,
    get_calendar_status,
    load_credentials,
    save_credentials,
)
from ..models import User
from ..schemas import (
    CalendarEventPayload,
    CalendarEventRead,
    CalendarEventUpdate,
    CalendarStatusResponse,
)
from ..services.todo_service import resolve_local_day_utc_bounds

logger = logging.getLogger("endeavor.routers.calendar")

router = APIRouter(prefix="/api/calendar", tags=["calendar"])

MAX_EVENT_PAGES = 10


def _frontend_redirect(params: dict[str, str]) -> str:
    base = settings.frontend_url.rstrip("/") if settings.frontend_url != "/" else ""
    sep = "&" if "?" in base else "?"
    target = base if base else "/"
    return f"{target}{sep}{urlencode(params)}"


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/status", response_model=CalendarStatusResponse)
def calendar_status(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> CalendarStatusResponse:
    user_id = require_user_id(current_user)
    return CalendarStatusResponse(**get_calendar_status(session, user_id))


@router.post("/auth", response_model=CalendarStatusResponse)
def authenticate_calendar_local(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> CalendarStatusResponse:
    """Trigger local desktop OAuth2 consent flow for the signed-in user."""
    user_id = require_user_id(current_user)
    load_credentials(session, user_id, allow_interactive=True)
    return CalendarStatusResponse(**get_calendar_status(session, user_id))


@router.delete("/auth", response_model=CalendarStatusResponse)
def disconnect_user_calendar(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> CalendarStatusResponse:
    """Disconnect Google Calendar for the signed-in user and delete stored token."""
    user_id = require_user_id(current_user)
    disconnect_calendar(session, user_id)
    return CalendarStatusResponse(**get_calendar_status(session, user_id))


@router.get("/auth/start")
def calendar_auth_start(
    request: Request,
    current_user: User = Depends(get_current_user),
) -> RedirectResponse:
    """Begin headless/cloud web OAuth2 redirect flow bound to the current user."""
    user_id = require_user_id(current_user)
    flow = create_web_oauth_flow()
    authorization_url, state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="false",
        prompt="consent",
    )

    response = RedirectResponse(url=authorization_url, status_code=status.HTTP_302_FOUND)
    _set_no_store(response)
    set_oauth_state_cookie(
        response,
        request,
        user_id=user_id,
        state=state,
        code_verifier=flow.code_verifier,
    )
    return response


@router.get("/auth/callback")
def calendar_auth_callback(
    request: Request,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    current_user: Optional[User] = Depends(get_optional_user),
    session: Session = Depends(get_session),
) -> RedirectResponse:
    """Complete web OAuth2 flow and attach token strictly to the initiating user."""
    if current_user is None or current_user.id is None:
        response = RedirectResponse(
            url=_frontend_redirect({"calendar_error": "session_required"}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(response, request)
        return response

    user_id = current_user.id

    if error:
        safe_code = "access_denied" if error == "access_denied" else "oauth_denied"
        logger.warning("Google OAuth returned error=%s for user %s", error, user_id)
        response = RedirectResponse(
            url=_frontend_redirect({"calendar_error": safe_code}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(response, request)
        return response

    stored_state = read_oauth_state_cookie(request)
    if (
        not stored_state
        or not state
        or not code
        or stored_state.get("uid") != user_id
        or not hmac.compare_digest(str(stored_state.get("state", "")), state)
    ):
        response = RedirectResponse(
            url=_frontend_redirect({"calendar_error": "invalid_oauth_state"}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(response, request)
        return response

    try:
        flow = create_web_oauth_flow(
            state=state,
            code_verifier=stored_state.get("code_verifier"),
        )
        flow.fetch_token(code=code)
        save_credentials(session, user_id, flow.credentials)
    except Exception:
        logger.exception("Google OAuth token exchange failed for user %s", user_id)
        response = RedirectResponse(
            url=_frontend_redirect({"calendar_error": "token_exchange_failed"}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(response, request)
        return response

    response = RedirectResponse(
        url=_frontend_redirect({"calendar": "connected"}),
        status_code=status.HTTP_302_FOUND,
    )
    _set_no_store(response)
    clear_oauth_state_cookie(response, request)
    return response


@router.get("/events", response_model=list[CalendarEventRead])
def list_events(
    time_min: Optional[str] = Query(default=None),
    time_max: Optional[str] = Query(default=None),
    date: Optional[str] = Query(default=None, description="Optional local date YYYY-MM-DD"),
    max_results: int = Query(default=250, ge=1, le=2500),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> list[CalendarEventRead]:
    user_id = require_user_id(current_user)
    now = datetime.now(timezone.utc)
    if date and not time_min and not time_max:
        start_utc, end_utc = resolve_local_day_utc_bounds(date, current_user.timezone)
        resolved_min = start_utc.isoformat()
        resolved_max = end_utc.isoformat()
    else:
        resolved_min = time_min or (now - timedelta(days=31)).isoformat()
        resolved_max = time_max or (now + timedelta(days=62)).isoformat()

    service = get_calendar_service(session, user_id)
    collected: list[dict[str, Any]] = []
    page_token: Optional[str] = None

    for _ in range(MAX_EVENT_PAGES):
        remaining = max_results - len(collected)
        if remaining <= 0:
            break
        response = (
            service.events()
            .list(
                calendarId=PRIMARY_CALENDAR_ID,
                timeMin=resolved_min,
                timeMax=resolved_max,
                maxResults=min(250, remaining),
                singleEvents=True,
                orderBy="startTime",
                pageToken=page_token,
            )
            .execute()
        )
        collected.extend(response.get("items", []))
        page_token = response.get("nextPageToken")
        if not page_token:
            break

    events = [CalendarEventRead(**format_google_event(item)) for item in collected]
    if date and not time_min and not time_max:
        # Exclude adjacent-day all-day events that leak in due to timezone offset
        events = [
            ev
            for ev in events
            if not ev.all_day or (ev.start <= date < ev.end)
        ]
    return events


@router.post(
    "/events", response_model=CalendarEventRead, status_code=status.HTTP_201_CREATED
)
def create_event(
    payload: CalendarEventPayload,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> CalendarEventRead:
    user_id = require_user_id(current_user)
    body = {
        "summary": payload.summary.strip(),
        "description": payload.description or "",
        "location": payload.location or "",
        "start": build_google_time(payload.start, payload.all_day),
        "end": build_google_time(payload.end, payload.all_day),
    }

    service = get_calendar_service(session, user_id)
    created = (
        service.events()
        .insert(calendarId=PRIMARY_CALENDAR_ID, body=body)
        .execute()
    )
    return CalendarEventRead(**format_google_event(created))


@router.patch("/events/{event_id}", response_model=CalendarEventRead)
def update_event(
    event_id: str,
    payload: CalendarEventUpdate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> CalendarEventRead:
    user_id = require_user_id(current_user)
    updates = payload.model_dump(exclude_unset=True)
    patch_body: dict[str, Any] = {}

    if "summary" in updates and updates["summary"] is not None:
        patch_body["summary"] = updates["summary"].strip()
    if "description" in updates:
        patch_body["description"] = updates["description"] or ""
    if "location" in updates:
        patch_body["location"] = updates["location"] or ""

    has_start = "start" in updates and updates["start"] is not None
    has_end = "end" in updates and updates["end"] is not None
    has_all_day = "all_day" in updates and updates["all_day"] is not None

    if has_all_day and not (has_start and has_end):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Both start and end must be provided when changing all_day",
        )

    if has_start or has_end:
        if has_all_day:
            target_all_day = bool(updates["all_day"])
        else:
            sample = str(updates.get("start") or updates.get("end"))
            target_all_day = len(sample) == 10 and "T" not in sample

        if has_start:
            patch_body["start"] = build_google_time(
                str(updates["start"]), target_all_day, for_patch=True
            )
        if has_end:
            patch_body["end"] = build_google_time(
                str(updates["end"]), target_all_day, for_patch=True
            )

    service = get_calendar_service(session, user_id)
    updated = (
        service.events()
        .patch(calendarId=PRIMARY_CALENDAR_ID, eventId=event_id, body=patch_body)
        .execute()
    )
    return CalendarEventRead(**format_google_event(updated))


@router.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(
    event_id: str,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    user_id = require_user_id(current_user)
    service = get_calendar_service(session, user_id)
    service.events().delete(calendarId=PRIMARY_CALENDAR_ID, eventId=event_id).execute()
