"""Sign-in, sign-out and password change, for customers and bank staff."""

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from api import db, security
from api.config import settings
from api.models import LoginSession, User

router = APIRouter(prefix="/api/auth", tags=["Auth"])


class SignInRequest(BaseModel):
    login_id: str = Field(max_length=64)
    password: str = Field(max_length=256)


class PasswordChangeRequest(BaseModel):
    current: str = Field(max_length=256)
    new: str = Field(min_length=security.MIN_PASSWORD_LENGTH, max_length=256)


def _profile(user: User) -> dict:
    return {
        "role": user.role,
        "login_id": user.login_id,
        "name": user.account.name if user.account else "Bank admin",
        "kyc_status": user.account.kyc_status if user.account else None,
    }


@router.post("/sign-in")
def sign_in(req: SignInRequest, request: Request, response: Response):
    login_id = req.login_id.strip()
    # shortcut: behind a proxy this is the proxy's address, so set uvicorn --forwarded-allow-ips when deploying.
    address = request.client.host if request.client else ""
    attempt = security.take_attempt({f"id:{login_id.lower()}:{address}": 5, f"address:{address}": 20})
    with db.read() as session:
        user = session.scalar(select(User).where(User.login_id == login_id))
    if not security.password_matches(user, req.password):
        with db.write() as session:
            security.audit(session, user.login_id if user else "unknown", "sign_in_failed")
        raise HTTPException(status_code=401, detail="The ID or password is wrong.")
    with db.write() as session:
        security.undo_attempt(session, attempt)
        token = security.create_session(session, user.id)
        security.audit(session, user.login_id, "sign_in")
    response.set_cookie(security.COOKIE, token, max_age=settings.SESSION_HOURS * 3600,
                        httponly=True, samesite="lax", secure=settings.IS_PRODUCTION)
    return _profile(user)


@router.get("/me")
def me(user: User = Depends(security.current_user)):
    return _profile(user)


@router.post("/sign-out")
def sign_out(request: Request, response: Response, user: User = Depends(security.current_user)):
    with db.write() as session:
        session.execute(delete(LoginSession).where(LoginSession.token_hash == request.state.login.token_hash))
        security.audit(session, user.login_id, "sign_out")
    response.delete_cookie(security.COOKIE)
    return {"status": "ok"}


@router.post("/password")
def change_password(req: PasswordChangeRequest, request: Request, user: User = Depends(security.current_user)):
    attempt = security.take_attempt({f"password:{user.id}": 5})
    if not security.password_matches(user, req.current):
        raise HTTPException(status_code=403, detail="The current password is wrong.")
    new_hash = security.hash_password(req.new)
    with db.write() as session:
        security.undo_attempt(session, attempt)
        session.get(User, user.id).password_hash = new_hash
        session.execute(delete(LoginSession).where(
            LoginSession.user_id == user.id, LoginSession.token_hash != request.state.login.token_hash))
        security.audit(session, user.login_id, "password_changed")
    return {"status": "ok"}
