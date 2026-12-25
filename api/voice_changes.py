"""Replacing a voice: the customer asks, the bank approves, and the customer records it once within 24 hours."""

import time

from sqlalchemy import select, update

from api import db
from api.models import Account, VoiceChange
from api.security import audit
from simulator import payments

APPROVAL_SECONDS = 24 * 3600


class VoiceChangeError(ValueError):
    """The message is safe to show."""


def _close_late(session) -> None:
    session.execute(update(VoiceChange).where(
        VoiceChange.status == "approved", VoiceChange.expires_at <= time.time()).values(status="expired"))


def latest(account_id: str) -> dict:
    """The customer's newest request. An approval that ran out counts as expired."""
    with db.read() as session:
        found = session.scalar(select(VoiceChange).where(VoiceChange.account_id == account_id)
                               .order_by(VoiceChange.id.desc()).limit(1))
    if found is None:
        return {"status": None, "expires_at": None}
    late = found.status == "approved" and found.expires_at <= time.time()
    return {"status": "expired" if late else found.status, "expires_at": found.expires_at}


def request(account_id: str, actor: str) -> None:
    with db.write() as session:
        _close_late(session)
        if session.scalar(select(VoiceChange.id).where(
                VoiceChange.account_id == account_id, VoiceChange.status.in_(["requested", "approved"]))):
            raise VoiceChangeError("You already asked to change your voice.")
        session.add(VoiceChange(account_id=account_id))
        audit(session, actor, "voice_change_requested", account_id)


def waiting() -> list[dict]:
    with db.read() as session:
        rows = session.execute(select(VoiceChange, Account.name).join(Account)
                               .where(VoiceChange.status == "requested").order_by(VoiceChange.id)).all()
        return [{"id": change.id, "account_id": change.account_id, "name": name, "requested_at": change.requested_at}
                for change, name in rows]


def decide(change_id: int, decision: str, decided_by: str) -> None:
    with db.write() as session:
        change = session.get(VoiceChange, change_id)
        if change is None or change.status != "requested":
            raise VoiceChangeError("This request is not waiting for a decision.")
        change.status = "approved" if decision == "approve" else "rejected"
        change.decided_by = decided_by
        change.expires_at = int(time.time()) + APPROVAL_SECONDS if decision == "approve" else None
        audit(session, decided_by, f"voice_change_{change.status}", change.account_id)


def complete(account_id: str, actor: str) -> list[dict]:
    """Use up the approval after the new voice is saved. Returns the waiting payments this cancelled."""
    with db.write() as session:
        session.execute(update(VoiceChange).where(
            VoiceChange.account_id == account_id, VoiceChange.status == "approved").values(status="used"))
        audit(session, actor, "voice_changed", account_id)
        return payments.cancel_waiting(session, account_id)
