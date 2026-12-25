"""Payments in the database: every change of status or balance, each in one transaction.

``db.write()`` makes writers queue before they read, so the checks here still
hold when the money moves, and a second attempt finds the payment already decided.
"""

import time
import uuid

from sqlalchemy import exists, select, update

from api import db
from api.config import settings
from api.models import Account, Alert, Review, Transaction, now
from api.security import audit

VOICE_WAIT_SECONDS = 15 * 60
LOCK_AFTER_MISMATCHES = 5
LOCK_SECONDS = 15 * 60

NO_BALANCE = "Insufficient balance"
FROZEN = "The payer's account is frozen"
NO_KYC = "The payer has not completed voice KYC"


class PaymentError(ValueError):
    """The message is safe to show the customer."""


class NotWaiting(PaymentError):
    def __init__(self):
        super().__init__("This payment is no longer waiting for your voice.")


class AlreadyDecided(PaymentError):
    def __init__(self):
        super().__init__("This payment is not waiting for a review.")


class VoiceLocked(PaymentError):
    def __init__(self):
        super().__init__("Your voice did not match several times. Payments are paused for 15 minutes.")


def to_dict(payment: Transaction) -> dict:
    """The full record, for the bank and the risk pipeline. Never includes the one-time code."""
    return {
        "transaction_id": payment.transaction_id, "sender": payment.sender, "receiver": payment.receiver,
        "amount": payment.amount_paise / 100, "amount_paise": payment.amount_paise, "currency": "INR",
        "remark": payment.remark, "timestamp": payment.created_at, "settled_at": payment.settled_at,
        "device_id": payment.device_id, "ip": payment.ip, "location": payment.location, "channel": "UPI",
        "status": payment.status, "failure_reason": payment.failure_reason, "simulated": payment.simulated,
        "risk_score": payment.risk_score, "risk_level": payment.risk_level, "flags": payment.flags,
        "reason": payment.reason, "sender_risk": payment.sender_risk, "receiver_risk": payment.receiver_risk,
        "voice_mismatches": payment.voice_mismatches, "voice_score": payment.voice_score,
    }


def alert_to_dict(alert: Alert, payment: Transaction) -> dict:
    return {
        "id": f"ALERT-{alert.id}", "transaction_id": payment.transaction_id, "sender": payment.sender,
        "receiver": payment.receiver, "amount": payment.amount_paise / 100, "severity": alert.severity,
        "reason": alert.reason, "created_at": alert.created_at,
    }


def _problem(session, payment: Transaction) -> str | None:
    """Why the payer cannot send this money now."""
    payer = session.get(Account, payment.sender)
    if payer.frozen:
        return FROZEN
    if not payment.simulated and payer.kyc_status != "active":
        return NO_KYC
    if payer.balance_paise < payment.amount_paise:
        return NO_BALANCE
    return None


def _settle(session, payment: Transaction) -> None:
    """Recheck the payer, then move the money. The caller's transaction saves all of it or none of it."""
    payment.failure_reason = _problem(session, payment)
    if payment.failure_reason:
        payment.status = "failed"
        return
    session.get(Account, payment.sender).balance_paise -= payment.amount_paise
    session.get(Account, payment.receiver).balance_paise += payment.amount_paise
    payment.status = "success"
    payment.settled_at = now()


def _add_alert(session, payment: Transaction, reason: str) -> dict:
    alert = Alert(transaction_id=payment.transaction_id, severity=payment.risk_level, reason=reason)
    session.add(alert)
    session.flush()
    return alert_to_dict(alert, payment)


def create(details: dict, *, hold: str | None = None, alert_reason: str | None = None) -> tuple[dict, dict | None]:
    """Save a new payment. It fails, waits with status ``hold``, or settles at once."""
    with db.write() as session:
        payment = Transaction(transaction_id=f"UPI-{uuid.uuid4().hex[:12].upper()}", **details)
        payment.failure_reason = _problem(session, payment)
        if payment.failure_reason:
            payment.status = "failed"
        elif hold:
            payment.status = hold
            payment.expires_at = int(time.time()) + VOICE_WAIT_SECONDS if hold == "pending_voice" else None
        else:
            _settle(session, payment)
        session.add(payment)
        session.flush()
        alert = _add_alert(session, payment, alert_reason) if alert_reason and payment.status != "failed" else None
        return to_dict(payment), alert


def get(payment_id: str) -> dict | None:
    with db.read() as session:
        payment = session.get(Transaction, payment_id)
        return to_dict(payment) if payment else None


def find_by_key(sender: str, idempotency_key: str) -> dict | None:
    with db.read() as session:
        payment = session.scalar(select(Transaction).where(
            Transaction.sender == sender, Transaction.idempotency_key == idempotency_key))
        return to_dict(payment) if payment else None


def expire_old() -> None:
    """Close payments that waited too long for a voice."""
    late = (Transaction.status == "pending_voice", Transaction.expires_at <= time.time())
    with db.read() as session:
        if not session.scalar(select(exists().where(*late))):
            return
    with db.write() as session:
        session.execute(update(Transaction).where(*late).values(status="expired", failure_reason="No voice response in time"))


# ── Voice confirmation ────────────────────────────────
def ensure_unlocked(account: Account) -> None:
    if account.voice_locked_until > time.time():
        raise VoiceLocked


def _waiting(session, payment_id: str) -> tuple[Transaction, Account]:
    payment = session.get(Transaction, payment_id)
    if payment is None or payment.status != "pending_voice" or payment.expires_at <= time.time():
        raise NotWaiting
    return payment, session.get(Account, payment.sender)


def set_challenge(payment_id: str, code: str) -> None:
    """Remember a new one-time code. It replaces any earlier one."""
    with db.write() as session:
        payment, payer = _waiting(session, payment_id)
        ensure_unlocked(payer)
        payment.challenge = code
        payment.challenge_expires_at = int(time.time()) + settings.VOICE_MATCH_CHALLENGE_SECONDS


def take_challenge(payment_id: str) -> str | None:
    """Use up the one-time code. None means there is none, or it is too old."""
    with db.write() as session:
        payment, payer = _waiting(session, payment_id)
        ensure_unlocked(payer)
        code, payment.challenge = payment.challenge, None
        return code if code and payment.challenge_expires_at > time.time() else None


def record_voice(payment_id: str, score: float) -> tuple[dict, dict | None]:
    """Save one voice check, and settle, send to review, or stop the payment."""
    alert = None
    with db.write() as session:
        payment, payer = _waiting(session, payment_id)
        ensure_unlocked(payer)
        payment.voice_score = round(score, 3)
        if score >= settings.VOICE_MATCH_THRESHOLD:
            payer.voice_failures = 0
            if settings.VOICE_AUTH_ENABLED and payment.risk_score >= settings.VOICE_AUTH_MANUAL_REVIEW_THRESHOLD:
                payment.failure_reason = _problem(session, payment)
                payment.status = "failed" if payment.failure_reason else "under_review"
                if not payment.failure_reason:
                    alert = _add_alert(session, payment, "Manual review required before settlement")
            else:
                _settle(session, payment)
        else:
            payment.voice_mismatches += 1
            payer.voice_failures += 1
            if payer.voice_failures >= LOCK_AFTER_MISMATCHES:
                payer.voice_failures = 0
                payer.voice_locked_until = int(time.time()) + LOCK_SECONDS
                audit(session, "system", "voice_locked", payer.account_id)
            if payment.voice_mismatches >= settings.VOICE_MATCH_MAX_ATTEMPTS:
                payment.status = "stopped"
                payment.failure_reason = "Voice did not match the account holder"
                alert = _add_alert(session, payment, payment.failure_reason)
        return to_dict(payment), alert


def cancel(payment_id: str) -> dict:
    with db.write() as session:
        payment, _ = _waiting(session, payment_id)
        payment.status = "cancelled"
        payment.failure_reason = "Cancelled by the customer"
        return to_dict(payment)


def cancel_waiting(session, account_id: str) -> list[dict]:
    """Withdraw every payment still waiting for this customer's voice."""
    waiting = session.scalars(select(Transaction).where(
        Transaction.sender == account_id, Transaction.status == "pending_voice")).all()
    for payment in waiting:
        payment.status = "cancelled"
        payment.failure_reason = "The customer changed their voice"
    return [to_dict(payment) for payment in waiting]


# ── Bank review ───────────────────────────────────────
def review(payment_id: str, decision: str, note: str, decided_by: str) -> dict:
    """Approve or reject a held payment, once. Only payments that already passed the voice check get here."""
    with db.write() as session:
        payment = session.get(Transaction, payment_id)
        if payment is None or payment.status != "under_review":
            raise AlreadyDecided
        if decision == "approve":
            _settle(session, payment)
        else:
            payment.status = "rejected"
            payment.failure_reason = "Rejected by the bank"
        session.add(Review(transaction_id=payment_id, decision=decision, note=note, decided_by=decided_by))
        audit(session, decided_by, "payment_approved" if decision == "approve" else "payment_rejected", payment_id,
              f"No money moved: {payment.failure_reason}" if payment.status == "failed" else "")
        return to_dict(payment)
