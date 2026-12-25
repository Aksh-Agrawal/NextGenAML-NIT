"""Everything a signed-in customer can do. The payer is always the session's own account."""

import asyncio
import json
import re
import secrets
import threading

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from loguru import logger
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from api import db, security
from api.models import Account, User
from api.schemas import SimulatorPayRequest
from api.speaker_verification import RecordingRejected, VoiceMatchUnavailable, read_wav
from simulator.customer_view import customer_view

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


# ── Payments ──────────────────────────────────────────
def _view(envelope: dict, user: User) -> dict | None:
    return customer_view(envelope["transaction"], user.account_id, _voice().simulator.wallet)


@router.post("/payments")
async def pay(req: PaymentRequest, user: User = Depends(security.current_user)):
    voice = _voice()
    service = voice.simulator
    if user.account.kyc_status != "active" or not voice.matcher.is_enrolled(user.account_id):
        raise HTTPException(status_code=403, detail="Complete voice KYC before making a payment.")
    if user.account.frozen:
        raise HTTPException(status_code=403, detail="Payments from this account are paused. Contact your bank.")
    to = req.to.strip()
    try:
        tx = service.prepare_payment(SimulatorPayRequest(
            sender=user.account_id, amount=req.amount_paise / 100, remark=req.remark,
            **({"to_upi_id": to} if "@" in to else {"to_mobile": to}),
        ))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    tx["require_voice"] = True
    return _view(await service.publish(tx), user)


def _own_payment(confirmation_id: str, user: User = Depends(security.current_user)) -> dict:
    item = _voice().get(confirmation_id)
    if item is None or item["transaction"]["sender"] != user.account_id:
        raise HTTPException(status_code=404, detail="Payment not found.")
    return item


@router.get("/payments/{confirmation_id}/audio")
async def payment_audio(item: dict = Depends(_own_payment)):
    voice = _voice()
    if item["outcome"] is not None:
        raise HTTPException(status_code=404, detail="Payment not found.")
    try:
        audio = await voice.sarvam.text_to_speech(item["prompt"], language_code="en-IN")
    except (httpx.HTTPError, ValueError, RuntimeError) as exc:
        raise _unavailable(exc) from None
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})


@router.post("/payments/{confirmation_id}/challenge")
def voice_challenge(item: dict = Depends(_own_payment)):
    try:
        return _voice().new_challenge(item["confirmation_id"])
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None


@router.post("/payments/{confirmation_id}/verify")
async def verify_response(audio: UploadFile = File(...), item: dict = Depends(_own_payment),
                          user: User = Depends(security.current_user)):
    """The only way to approve a payment."""
    recording = await _read_recording(audio, MAX_RESPONSE_AUDIO_BYTES)
    try:
        result = await _voice().verify_in_browser(item["confirmation_id"], recording)
    # An unreadable reply from Sarvam is also a ValueError, so it must be caught first.
    except (json.JSONDecodeError, VoiceMatchUnavailable, httpx.HTTPError, RuntimeError) as exc:
        raise _unavailable(exc) from None
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    # Match scores are for the bank only.
    return {
        "status": result["status"], "message": result["message"], "transcript": result["transcript"],
        "payment": _view(result["envelope"], user) if result["envelope"] else None,
    }


@router.post("/payments/{confirmation_id}/cancel")
async def cancel_payment(item: dict = Depends(_own_payment), user: User = Depends(security.current_user)):
    try:
        return _view(await _voice().publish_decision(item["confirmation_id"], decision="denied"), user)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
