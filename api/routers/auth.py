"""Sign-in, sign-out and password change, for customers and bank staff."""

import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, select

from api import db, security
from api.config import settings
from api.models import Account, LoginSession, User
from simulator.seed_accounts import normalize_mobile

router = APIRouter(prefix="/api/auth", tags=["Auth"])

NEW_CUSTOMER_RISK = 0.1


class SignUpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(max_length=60)
    mobile: str = Field(max_length=20)
    password: str = Field(min_length=security.MIN_PASSWORD_LENGTH, max_length=256)

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2 or not value.isprintable():
            raise ValueError("Enter your full name.")
        return value

    @field_validator("mobile")
    @classmethod
    def check_mobile(cls, value: str) -> str:
        value = normalize_mobile(value)
        if not re.fullmatch(r"[6-9][0-9]{9}", value):
            raise ValueError("Enter a 10-digit Indian mobile number.")
        return value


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
        "upi_id": user.account.upi_id if user.account else None,
        "balance_paise": user.account.balance_paise if user.account else None,
    }


def _address(request: Request) -> str:
    # shortcut: behind a proxy this is the proxy's address, so set uvicorn --forwarded-allow-ips when deploying.
    return request.client.host if request.client else ""


@router.post("/signup", status_code=201)
def sign_up(req: SignUpRequest, request: Request):
    """Create a customer, who must still complete voice KYC. The server picks the customer ID."""
    security.take_attempt({f"signup:{_address(request)}": 5})
    password_hash = security.hash_password(req.password)
    with db.write() as session:
        if session.scalar(select(Account.account_id).where(Account.mobile == req.mobile)):
            raise HTTPException(status_code=409, detail="An account already uses this mobile number. Sign in instead.")
        login_id = security.new_customer_id(session)
        session.add(Account(account_id=login_id, name=req.name, mobile=req.mobile, base_risk=NEW_CUSTOMER_RISK))
        session.flush()
        session.add(User(role="customer", login_id=login_id, password_hash=password_hash, account_id=login_id))
        security.audit(session, login_id, "signed_up")
    return {"login_id": login_id}


@router.post("/sign-in")
def sign_in(req: SignInRequest, request: Request, response: Response):
    login_id = req.login_id.strip()
    address = _address(request)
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
