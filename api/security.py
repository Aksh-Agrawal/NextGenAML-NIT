"""Passwords, sessions, rate limits, the audit log, and the one check every route goes through."""

import hashlib
import secrets
import time
from urllib.parse import urlsplit

from fastapi import HTTPException, WebSocketException
from fastapi.requests import HTTPConnection
from pwdlib import PasswordHash
from sqlalchemy import delete, func, select

from api import db
from api.config import settings
from api.models import AuditLog, LoginSession, RateHit, User

COOKIE = "session"
MIN_PASSWORD_LENGTH = 10
PUBLIC_ROUTES = {"/", "/{path:path}", "/api/health", "/api/auth/sign-in", "/api/auth/signup"}
ROLE_ROUTES = {"customer": "/api/customer/", "bank_admin": "/api/bank/"}
SHARED_ROUTES = ("/api/auth/", "/ws/live")

passwords = PasswordHash.recommended()
# Checked when the ID is unknown, so both kinds of failure take the same time.
_dummy_hash = passwords.hash(secrets.token_hex())


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


# ── Passwords and IDs ─────────────────────────────────
def hash_password(password: str) -> str:
    if len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Use a password of at least {MIN_PASSWORD_LENGTH} characters.")
    return passwords.hash(password)


def password_matches(user: User | None, password: str) -> bool:
    return passwords.verify(password, user.password_hash if user else _dummy_hash) and user is not None


def new_customer_id(session) -> str:
    while True:
        login_id = f"NG{secrets.randbelow(10**8):08d}"
        if session.scalar(select(User.id).where(User.login_id == login_id)) is None:
            return login_id


# ── Sessions ──────────────────────────────────────────
def create_session(session, user_id: int) -> str:
    """Return a new token. Only its hash is stored."""
    token = secrets.token_urlsafe(32)
    session.execute(delete(LoginSession).where(LoginSession.expires_at <= time.time()))
    session.add(LoginSession(token_hash=_sha256(token), user_id=user_id,
                             expires_at=int(time.time()) + settings.SESSION_HOURS * 3600))
    return token


def find_session(token: str) -> LoginSession | None:
    with db.read() as session:
        found = session.get(LoginSession, _sha256(token))
        return found if found and found.expires_at > time.time() else None


def live_sessions(token_hashes: set[str]) -> set[str]:
    with db.read() as session:
        return set(session.scalars(select(LoginSession.token_hash).where(
            LoginSession.token_hash.in_(token_hashes), LoginSession.expires_at > time.time())))


# ── The access check ──────────────────────────────────
def _own_origin(conn: HTTPConnection) -> bool:
    origin = conn.headers.get("origin", "")
    return origin in settings.FRONTEND_ORIGINS or (
        origin.startswith(("http://", "https://")) and urlsplit(origin).netloc == conn.headers.get("host")
    )


def authorize(conn: HTTPConnection) -> None:
    """Runs before every route. Anything it does not recognise is refused."""
    websocket = conn.scope["type"] == "websocket"

    def refuse(status: int, detail: str):
        if websocket:
            raise WebSocketException(code=1008, reason=detail)
        raise HTTPException(status_code=status, detail=detail)

    if (websocket or conn.scope["method"] not in ("GET", "HEAD", "OPTIONS")) and not _own_origin(conn):
        refuse(403, "This request came from another site.")
    route = conn.scope["route"].path
    if route in PUBLIC_ROUTES:
        return
    found = find_session(conn.cookies.get(COOKIE, ""))
    if found is None:
        refuse(401, "Sign in to continue.")
    if not route.startswith((*SHARED_ROUTES, ROLE_ROUTES[found.user.role])):
        refuse(403, "You cannot open this.")
    conn.state.login = found
    conn.state.user = found.user


def current_user(conn: HTTPConnection) -> User:
    return conn.state.user


def confirm_password(user: User, password: str) -> None:
    """Ask again before a sensitive change, so a stolen session is not enough."""
    attempt = take_attempt({f"password:{user.id}": 5})
    if not password_matches(user, password):
        raise HTTPException(status_code=403, detail="The current password is wrong.")
    with db.write() as session:
        undo_attempt(session, attempt)


# ── Rate limits and audit log ─────────────────────────
def take_attempt(limits: dict[str, int], window_seconds: int = 900) -> list[int]:
    """Count one attempt against every key, or raise 429. Returns the rows, to undo on success."""
    now = int(time.time())
    hashed = {_sha256(key): limit for key, limit in limits.items()}
    with db.write() as session:
        session.execute(delete(RateHit).where(RateHit.at <= now - window_seconds))
        for key, limit in hashed.items():
            if session.scalar(select(func.count()).where(RateHit.key == key)) >= limit:
                raise HTTPException(status_code=429, detail="Too many attempts. Try again in 15 minutes.")
        hits = [RateHit(key=key, at=now) for key in hashed]
        session.add_all(hits)
        session.flush()
        return [hit.id for hit in hits]


def undo_attempt(session, hit_ids: list[int]) -> None:
    session.execute(delete(RateHit).where(RateHit.id.in_(hit_ids)))


def audit(session, actor: str, action: str, target: str = "", detail: str = "") -> None:
    """Never pass passwords, tokens, audio, voiceprints or anything else the user typed."""
    session.add(AuditLog(actor=actor, action=action, target=target, detail=detail))
