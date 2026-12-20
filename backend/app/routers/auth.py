from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from ..auth import (
    SessionInfo,
    clear_session_cookie,
    get_dummy_password_hash,
    get_optional_session,
    hash_password,
    is_invite_required,
    set_session_cookie,
    should_renew_session,
    verify_invite_code,
    verify_password,
)
from ..database import get_session
from ..models import User
from ..rate_limit import limiter
from ..schemas import (
    AuthLoginRequest,
    AuthMeResponse,
    AuthRegisterRequest,
    UserRead,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/me", response_model=AuthMeResponse)
def auth_me(
    request: Request,
    response: Response,
    current_session: Optional[tuple[User, SessionInfo]] = Depends(get_optional_session),
) -> AuthMeResponse:
    _set_no_store(response)

    if current_session is None:
        return AuthMeResponse(
            authenticated=False,
            invite_required=is_invite_required(),
            user=None,
        )

    current_user, session_info = current_session
    if should_renew_session(session_info):
        set_session_cookie(response, request, current_user, remember_me=True)

    return AuthMeResponse(
        authenticated=True,
        invite_required=is_invite_required(),
        user=UserRead.model_validate(current_user, from_attributes=True),
    )


@router.post(
    "/register", response_model=AuthMeResponse, status_code=status.HTTP_201_CREATED
)
@limiter.limit("5/minute")
def auth_register(
    payload: AuthRegisterRequest,
    request: Request,
    response: Response,
    session: Session = Depends(get_session),
) -> AuthMeResponse:
    _set_no_store(response)

    if not verify_invite_code(payload.invite_code):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or missing invite code",
        )

    existing = session.exec(select(User).where(User.email == payload.email)).first()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email already exists",
        )

    user = User(
        email=payload.email,
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
        timezone=payload.timezone or "UTC",
    )
    session.add(user)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email already exists",
        ) from None
    session.refresh(user)

    set_session_cookie(response, request, user, remember_me=payload.remember_me)
    return AuthMeResponse(
        authenticated=True,
        invite_required=is_invite_required(),
        user=UserRead.model_validate(user, from_attributes=True),
    )


@router.post("/login", response_model=AuthMeResponse)
@limiter.limit("10/minute")
def auth_login(
    payload: AuthLoginRequest,
    request: Request,
    response: Response,
    session: Session = Depends(get_session),
) -> AuthMeResponse:
    _set_no_store(response)

    user = session.exec(select(User).where(User.email == payload.email)).first()

    if user is None or user.id is None:
        # Equalize response timing with a dummy Argon2 verification to prevent email enumeration
        verify_password(payload.password, get_dummy_password_hash())
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    set_session_cookie(response, request, user, remember_me=payload.remember_me)
    return AuthMeResponse(
        authenticated=True,
        invite_required=is_invite_required(),
        user=UserRead.model_validate(user, from_attributes=True),
    )


@router.post("/logout", response_model=AuthMeResponse)
def auth_logout(request: Request, response: Response) -> AuthMeResponse:
    _set_no_store(response)
    clear_session_cookie(response, request)
    return AuthMeResponse(
        authenticated=False,
        invite_required=is_invite_required(),
        user=None,
    )
