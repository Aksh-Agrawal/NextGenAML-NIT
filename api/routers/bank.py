"""Everything under /api/bank. The access check in api/security.py admits bank admins only."""

import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import or_, select

from api import db, security, voice_changes
from api.models import Account, AuditLog, User
from api.routers import (
    accounts, alerts, analytics, behavioral, explain, graph, model_info, patterns,
    predictions, reports, simulator, timeline, upload,
)
from simulator import payment_queries, payments

router = APIRouter(prefix="/api/bank")
for module in (accounts, alerts, analytics, behavioral, explain, graph, model_info, patterns,
               predictions, reports, simulator, timeline, upload):
    router.include_router(module.router)


@router.get("/status", tags=["Health"])
def status():
    from api.main import graph_manager, inference_engine

    stats = graph_manager.get_stats()
    return {
        "graph_loaded": graph_manager.G.number_of_nodes() > 0,
        "model_loaded": inference_engine.is_loaded,
        "total_accounts": stats["total_accounts"],
        "total_transactions": stats["total_transactions"],
    }


# Read-only: staff see voice checks and results, and never record, play or decide them.
def _voice():
    from api.main import voice_auth_service
    return voice_auth_service


@router.get("/voice/pending", tags=["Voice"])
def voice_checks():
    payments.expire_old()
    return payment_queries.waiting_for_voice()


@router.get("/voice/stats", tags=["Voice"])
def voice_stats():
    return payment_queries.voice_stats()


@router.get("/voice/enrollments", tags=["Voice"])
def voice_enrollments():
    matcher = _voice().matcher
    return {"problem": matcher.problem(), "accounts": matcher.list_enrolled()}


# ── Payment reviews ───────────────────────────────────
class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=500)]


@router.get("/reviews", tags=["Reviews"])
def list_reviews(waiting: bool = True, page: int = Query(1, ge=1, le=100_000), limit: int = Query(10, ge=1, le=50)):
    return payment_queries.reviews(waiting=waiting, page=page, limit=limit)


@router.post("/reviews/{payment_id}/{decision}", tags=["Reviews"])
async def decide_review(payment_id: str, decision: Literal["approve", "reject"], req: ReviewRequest,
                        user: User = Depends(security.current_user)):
    try:
        return await _voice().simulator.decide(
            lambda: (payments.review(payment_id, decision, req.note, user.login_id), None))
    except payments.AlreadyDecided as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None


# ── Customers ─────────────────────────────────────────
def _customer(account: Account, login_id: str) -> dict:
    return {
        "account_id": account.account_id, "login_id": login_id, "name": account.name, "mobile": account.mobile,
        "upi_id": account.upi_id, "balance_paise": account.balance_paise, "kyc_status": account.kyc_status,
        "frozen": account.frozen, "created_at": account.created_at,
    }


def _find_customer(session, account_id: str) -> tuple[Account, str]:
    user = session.scalar(select(User).where(User.account_id == account_id))
    if user is None:
        raise HTTPException(status_code=404, detail="Customer not found.")
    return user.account, user.login_id


@router.get("/customers", tags=["Customers"])
def customers(search: str = Query("", max_length=80), page: int = Query(1, ge=1, le=100_000),
              limit: int = Query(20, ge=1, le=100)):
    """People with a login. The other demo accounts belong to the simulator."""
    query = select(Account, User.login_id).join(User)
    if search.strip():
        query = query.where(or_(*(column.icontains(search.strip(), autoescape=True)
                                  for column in (Account.name, Account.mobile, Account.upi_id, User.login_id))))
    with db.read() as session:
        found = db.page(session, query.order_by(Account.created_at.desc(), Account.account_id), page, limit)
        return {**found, "items": [_customer(*row) for row in found["items"]]}


@router.get("/customers/{account_id}", tags=["Customers"])
def customer(account_id: str):
    from api.main import risk_engine

    with db.read() as session:
        account, login_id = _find_customer(session, account_id)
        found = _customer(account, login_id)
        locked_until = account.voice_locked_until
    enrolled = {row["account_id"]: row["enrolled_at"] for row in _voice().matcher.list_enrolled()}
    return {
        **found,
        "voice_enrolled_at": enrolled.get(account_id.upper()),
        "voice_locked_until": locked_until if locked_until > time.time() else None,
        "voice_change": voice_changes.latest(account_id)["status"],
        "risk_score": risk_engine.score_account(account_id)["risk_score"],
        "payments": payment_queries.bank_history(account=account_id, limit=10)["items"],
    }


@router.post("/customers/{account_id}/{action}", tags=["Customers"])
def set_frozen(account_id: str, action: Literal["freeze", "unfreeze"], user: User = Depends(security.current_user)):
    """A frozen account cannot send money. Settlement checks this again."""
    with db.write() as session:
        account, login_id = _find_customer(session, account_id)
        if account.frozen != (action == "freeze"):
            account.frozen = action == "freeze"
            security.audit(session, user.login_id, "account_frozen" if account.frozen else "account_unfrozen", account_id)
        return _customer(account, login_id)


# ── Voice changes ─────────────────────────────────────
@router.get("/voice-changes", tags=["Customers"])
def list_voice_changes():
    return voice_changes.waiting()


@router.post("/voice-changes/{change_id}/{decision}", tags=["Customers"])
def decide_voice_change(change_id: int, decision: Literal["approve", "reject"],
                        user: User = Depends(security.current_user)):
    try:
        voice_changes.decide(change_id, decision, user.login_id)
    except voice_changes.VoiceChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    return {"status": "ok"}


# ── Audit log: read only ──────────────────────────────
@router.get("/audit", tags=["Audit"])
def audit_log(search: str = Query("", max_length=80), page: int = Query(1, ge=1, le=100_000),
              limit: int = Query(50, ge=1, le=200)):
    query = select(AuditLog)
    if search.strip():
        # People type "voice change", the log stores "voice_change".
        words = search.strip()
        query = query.where(or_(*(column.icontains(words, autoescape=True) for column in (AuditLog.actor, AuditLog.target)),
                                AuditLog.action.icontains(words.replace(" ", "_"), autoescape=True)))
    with db.read() as session:
        found = db.page(session, query.order_by(AuditLog.id.desc()), page, limit)
        return {**found, "items": [{"id": row.id, "at": row.at, "actor": row.actor, "action": row.action,
                                    "target": row.target, "detail": row.detail} for row, in found["items"]]}
