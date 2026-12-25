"""Everything a signed-in customer can do. The payer is always the session's own account."""

import asyncio
import json
import re
import secrets
import threading
from datetime import date
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from loguru import logger
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from api import db, security, voice_changes
from api.models import Account, User
from api.speaker_verification import RecordingRejected, VoiceMatchUnavailable, read_wav
from simulator import payment_queries, payments

router = APIRouter(prefix="/api/customer", tags=["Customer"])

MAX_RESPONSE_AUDIO_BYTES = 1024 * 1024        # about 30 seconds
MAX_ENROLL_AUDIO_BYTES = 6 * 1024 * 1024      # about 3 minutes
MAX_PAYMENT_PAISE = 1_00_00_000_00            # one crore rupees
OPENING_BALANCE_PAISE = 10_000_00


class PaymentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")   # a "sender" from the browser is refused

    to: str = Field(min_length=3, max_length=80, description="UPI ID or mobile number")
    amount_paise: int = Field(gt=0, le=MAX_PAYMENT_PAISE, strict=True)
    remark: str = Field("", max_length=80)
    idempotency_key: str = Field(min_length=16, max_length=64, description="New for each payment, same for each retry")


class PayeeRequest(BaseModel):
    to: str = Field(min_length=3, max_length=80, description="UPI ID or mobile number")


def _voice():
    from api.main import voice_auth_service
    return voice_auth_service


def _unavailable(problem: Exception) -> HTTPException:
    logger.error(f"Voice service problem: {problem!r}")
    return HTTPException(status_code=503, detail="Voice checks are unavailable right now. Try again later.")


async def _read_recording(audio: UploadFile, limit: int) -> bytes:
    recording = await audio.read(limit + 1)
    if not recording:
        raise HTTPException(status_code=422, detail="The microphone recording was empty.")
    if len(recording) > limit:
        raise HTTPException(status_code=413, detail="The microphone recording was too large.")
    try:
        read_wav(recording)
    except RecordingRejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    return recording


# ── Voice KYC ─────────────────────────────────────────
_kyc_lock = threading.Lock()


def _new_upi_id(session, name: str) -> str:
    """Built from the first name, never from the customer ID, because payers see it."""
    first_name = re.sub(r"[^a-z]", "", name.split()[0].lower())[:20] or "user"
    while True:
        upi_id = f"{first_name}{secrets.randbelow(10_000):04d}@demo"
        if session.scalar(select(Account.account_id).where(Account.upi_id == upi_id)) is None:
            return upi_id


def _complete_kyc(user: User, recording: bytes) -> dict:
    """Save the voice, then open the wallet. One at a time, so a second recording cannot replace the first."""
    with _kyc_lock:
        with db.read() as session:
            if session.get(Account, user.account_id).kyc_status == "active":
                raise HTTPException(status_code=409, detail="Your voice is already enrolled.")
        saved = _voice().matcher.enroll(user.account_id, recording)
        with db.write() as session:
            account = session.get(Account, user.account_id)
            account.kyc_status = "active"
            if account.upi_id is None:  # Aksh already has a UPI ID and a balance
                account.upi_id = _new_upi_id(session, account.name)
                account.balance_paise = OPENING_BALANCE_PAISE
            security.audit(session, user.login_id, "kyc_completed", user.account_id)
    return saved


@router.post("/kyc/voice")
async def enroll_voice(audio: UploadFile = File(...), consent: bool = Form(False),
                       user: User = Depends(security.current_user)):
    """First enrolment only, and only for the session's own account."""
    if user.account.kyc_status == "active":
        raise HTTPException(status_code=409, detail="Your voice is already enrolled.")
    if not consent:
        raise HTTPException(status_code=422, detail="Agree to voice enrolment to continue.")
    # Each try is heavy work and others wait for it.
    security.take_attempt({f"kyc:{user.id}": 10})
    recording = await _read_recording(audio, MAX_ENROLL_AUDIO_BYTES)
    try:
        saved = await asyncio.to_thread(_complete_kyc, user, recording)
    except RecordingRejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except VoiceMatchUnavailable as exc:
        raise _unavailable(exc) from None
    return {"kyc_status": "active", "speech_seconds": saved["speech_seconds"]}


# ── Changing the voice later ──────────────────────────
class VoiceChangeRequest(BaseModel):
    password: str = Field(max_length=256)


def _may_change_voice(user: User) -> None:
    if user.account.kyc_status != "active":
        raise HTTPException(status_code=409, detail="Complete voice KYC first.")
    if user.account.frozen:
        raise HTTPException(status_code=403, detail="Your account is paused. Contact your bank.")


@router.get("/voice-change")
def voice_change(user: User = Depends(security.current_user)):
    return voice_changes.latest(user.account_id)


@router.post("/voice-change")
def request_voice_change(req: VoiceChangeRequest, user: User = Depends(security.current_user)):
    _may_change_voice(user)
    security.confirm_password(user, req.password)
    try:
        voice_changes.request(user.account_id, user.login_id)
    except voice_changes.VoiceChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    return voice_changes.latest(user.account_id)


def _replace_voice(user: User, recording: bytes) -> list[dict]:
    with _kyc_lock:
        # Checked again inside the lock, so one approval cannot save two recordings.
        with db.read() as session:
            if session.get(Account, user.account_id).frozen:
                raise HTTPException(status_code=403, detail="Your account is paused. Contact your bank.")
        if voice_changes.latest(user.account_id)["status"] != "approved":
            raise HTTPException(status_code=409, detail="Your bank has not approved a voice change.")
        _voice().matcher.enroll(user.account_id, recording)
        return voice_changes.complete(user.account_id, user.login_id)


@router.post("/voice-change/recording")
async def record_new_voice(audio: UploadFile = File(...), consent: bool = Form(False), password: str = Form(max_length=256),
                           user: User = Depends(security.current_user)):
    """Replace the voice after the bank approved it. The old voice works until this succeeds."""
    _may_change_voice(user)
    if voice_changes.latest(user.account_id)["status"] != "approved":
        raise HTTPException(status_code=409, detail="Your bank has not approved a voice change.")
    if not consent:
        raise HTTPException(status_code=422, detail="Agree to voice enrolment to continue.")
    await asyncio.to_thread(security.confirm_password, user, password)
    security.take_attempt({f"kyc:{user.id}": 10})
    recording = await _read_recording(audio, MAX_ENROLL_AUDIO_BYTES)
    try:
        cancelled = await asyncio.to_thread(_replace_voice, user, recording)
    except RecordingRejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except VoiceMatchUnavailable as exc:
        raise _unavailable(exc) from None
    for payment in cancelled:
        await _voice().simulator.decide(lambda: (payment, None))
    return voice_changes.latest(user.account_id)


# ── Payments ──────────────────────────────────────────
def _find_payee(to: str, user: User) -> Account:
    # Limited, so nobody can collect names by trying many numbers.
    security.take_attempt({f"payee:{user.id}": 60})
    payee = _voice().simulator.wallet.find_payee(to)
    if payee is None:
        raise HTTPException(status_code=404, detail="No account uses this UPI ID or mobile number.")
    if payee.account_id == user.account_id:
        raise HTTPException(status_code=400, detail="This is your own account. Choose someone else.")
    return payee


def _may_pay(user: User) -> None:
    if user.account.kyc_status != "active" or not _voice().matcher.is_enrolled(user.account_id):
        raise HTTPException(status_code=403, detail="Complete voice KYC before making a payment.")
    if user.account.frozen:
        raise HTTPException(status_code=403, detail="Payments from this account are paused. Contact your bank.")
    try:
        payments.ensure_unlocked(user.account)
    except payments.VoiceLocked as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None


@router.get("/summary")
def summary(user: User = Depends(security.current_user)):
    payments.expire_old()
    return payment_queries.customer_summary(user.account_id)


@router.get("/payees")
def recent_payees(user: User = Depends(security.current_user)):
    return payment_queries.recent_payees(user.account_id)


# POST keeps mobile numbers out of addresses and server logs.
@router.post("/payees/lookup")
def find_payee(req: PayeeRequest, user: User = Depends(security.current_user)):
    payee = _find_payee(req.to, user)
    return {"name": payee.name, "upi_id": payee.upi_id}


@router.get("/transactions")
def transactions(
    search: str = Query("", max_length=80), direction: Literal["in", "out"] | None = None,
    status: Literal["success", "awaiting_voice", "under_review", "cancelled", "failed"] | None = None,
    date_from: date | None = None, date_to: date | None = None,
    page: int = Query(1, ge=1, le=10_000), limit: int = Query(20, ge=1, le=50),
    user: User = Depends(security.current_user),
):
    payments.expire_old()
    return payment_queries.customer_history(
        user.account_id, search=search.strip(), direction=direction, status=status,
        date_from=date_from, date_to=date_to, page=page, limit=limit,
    )


def _view(payment_id: str, user: User) -> dict:
    payment = payment_queries.customer_payment(user.account_id, payment_id)
    if payment is None:
        raise HTTPException(status_code=404, detail="Payment not found.")
    return payment


@router.get("/transactions/{payment_id}")
def transaction(payment_id: str, user: User = Depends(security.current_user)):
    payments.expire_old()
    return _view(payment_id, user)


@router.post("/payments")
async def pay(req: PaymentRequest, user: User = Depends(security.current_user)):
    _may_pay(user)
    payee = _find_payee(req.to, user)
    try:
        payment = await _voice().simulator.start_payment({
            "sender": user.account_id, "receiver": payee.account_id, "amount_paise": req.amount_paise,
            "remark": req.remark.strip(), "idempotency_key": req.idempotency_key, "simulated": False,
        })
    except payments.PaymentError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    return _view(payment["transaction_id"], user)


def _own_payment(payment_id: str, user: User = Depends(security.current_user)) -> dict:
    """A payment this customer is sending. Anything else does not exist for them."""
    payment = payments.get(payment_id)
    if payment is None or payment["sender"] != user.account_id:
        raise HTTPException(status_code=404, detail="Payment not found.")
    return payment


def _limit_speech(user: User) -> None:
    """Each spoken prompt and each check uses paid speech credit."""
    security.take_attempt({f"speech:{user.id}": 60})


@router.get("/payments/{payment_id}/audio")
async def payment_audio(payment: dict = Depends(_own_payment), user: User = Depends(security.current_user)):
    voice = _voice()
    _limit_speech(user)
    if payment["status"] != "pending_voice":
        raise HTTPException(status_code=409, detail=str(payments.NotWaiting()))
    try:
        audio = await voice.sarvam.text_to_speech(voice.prompt(payment), language_code="en-IN")
    except (httpx.HTTPError, ValueError, RuntimeError) as exc:
        raise _unavailable(exc) from None
    return Response(audio, media_type="audio/wav")


@router.post("/payments/{payment_id}/challenge")
def voice_challenge(payment: dict = Depends(_own_payment)):
    try:
        return _voice().new_challenge(payment)
    except payments.PaymentError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None


@router.post("/payments/{payment_id}/verify")
async def verify_response(audio: UploadFile = File(...), payment: dict = Depends(_own_payment),
                          user: User = Depends(security.current_user)):
    """The only way to approve a payment."""
    _limit_speech(user)
    recording = await _read_recording(audio, MAX_RESPONSE_AUDIO_BYTES)
    try:
        result = await _voice().verify(payment, recording)
    except payments.PaymentError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    except (json.JSONDecodeError, VoiceMatchUnavailable, httpx.HTTPError, RuntimeError) as exc:
        raise _unavailable(exc) from None
    # Match scores are for the bank only.
    return {**result, "payment": _view(payment["transaction_id"], user) if result["payment"] else None}


@router.post("/payments/{payment_id}/cancel")
async def cancel_payment(payment: dict = Depends(_own_payment), user: User = Depends(security.current_user)):
    try:
        await _voice().cancel(payment["transaction_id"])
    except payments.PaymentError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    return _view(payment["transaction_id"], user)
