"""Voice authentication endpoints for held UPI simulator transactions."""

from __future__ import annotations

import asyncio
import hmac

import httpx
from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from api.speaker_verification import RecordingRejected, VoiceMatchUnavailable, read_wav

router = APIRouter(prefix="/voice", tags=["Voice Auth"])

MAX_RESPONSE_AUDIO_BYTES = 1024 * 1024        # about 30 seconds
MAX_ENROLL_AUDIO_BYTES = 6 * 1024 * 1024      # about 3 minutes


class VoiceDecisionRequest(BaseModel):
    confirmed: bool
    transcript: str = ""
    notes: str = ""


def _voice():
    from api.main import voice_auth_service
    return voice_auth_service


@router.get("/pending")
def pending_confirmations(browser_only: bool = False):
    return _voice().list_pending(browser_only=browser_only)


@router.get("/pending/{confirmation_id}")
def confirmation_status(confirmation_id: str):
    item = _voice().get(confirmation_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Unknown confirmation")
    return item


@router.get("/pending/{confirmation_id}/audio")
async def confirmation_audio(confirmation_id: str):
    voice = _voice()
    item = voice.get(confirmation_id)
    if not item or item["transport"] != "browser" or item["outcome"] is not None:
        raise HTTPException(status_code=404, detail="Unknown pending browser confirmation")
    if not voice.sarvam.configured:
        raise HTTPException(status_code=503, detail="Set SARVAM_API_KEY on the server to enable voice playback.")
    try:
        audio = await voice.sarvam.text_to_speech(item["prompt"], language_code="en-IN")
    except (httpx.HTTPError, ValueError, RuntimeError):
        raise HTTPException(status_code=502, detail="Sarvam could not generate the warning audio.") from None
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})


@router.get("/stats")
def voice_stats():
    return _voice().stats()


async def _read_wav(audio: UploadFile, limit: int) -> bytes:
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


def _require_operator(token: str) -> None:
    """Only the KYC operator may link a voice to an account."""
    expected = _voice().settings.API_SECRET_TOKEN
    if expected in {"", "changeme_in_production"}:
        raise HTTPException(status_code=503, detail="Set API_SECRET_TOKEN on the server before enrolling voices.")
    if not hmac.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="The operator token is wrong.")


@router.get("/enrollments")
def list_enrollments():
    matcher = _voice().matcher
    return {"problem": matcher.problem(), "accounts": matcher.list_enrolled()}


@router.post("/enrollments/{account_id}")
async def enroll_voice(
    account_id: str,
    audio: UploadFile = File(...),
    consent: bool = Form(False),
    x_operator_token: str = Header(""),
):
    """Create or replace an account's voiceprint from a KYC recording."""
    _require_operator(x_operator_token)
    voice = _voice()
    if voice.simulator.wallet.get(account_id) is None:
        raise HTTPException(status_code=404, detail="Unknown account")
    if not consent:
        raise HTTPException(status_code=422, detail="The account holder must agree to voice enrolment.")
    recording = await _read_wav(audio, MAX_ENROLL_AUDIO_BYTES)
    try:
        return await asyncio.to_thread(voice.matcher.enroll, account_id, recording)
    except RecordingRejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except VoiceMatchUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from None


@router.delete("/enrollments/{account_id}")
def delete_enrollment(account_id: str, x_operator_token: str = Header("")):
    _require_operator(x_operator_token)
    if not _voice().matcher.delete(account_id):
        raise HTTPException(status_code=404, detail="This account has no enrolled voice.")
    return {"deleted": account_id.upper()}


@router.post("/pending/{confirmation_id}/challenge")
def voice_challenge(confirmation_id: str):
    try:
        return _voice().new_challenge(confirmation_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown confirmation") from None
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None


@router.post("/pending/{confirmation_id}/verify")
async def verify_response(confirmation_id: str, audio: UploadFile = File(...)):
    """The only way to approve a held browser payment."""
    voice = _voice()
    if voice.get(confirmation_id) is None:
        raise HTTPException(status_code=404, detail="Unknown confirmation")
    if not voice.sarvam.configured:
        raise HTTPException(status_code=503, detail="Set SARVAM_API_KEY on the server to check spoken responses.")
    recording = await _read_wav(audio, MAX_RESPONSE_AUDIO_BYTES)
    try:
        return await voice.verify_in_browser(confirmation_id, recording)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    except VoiceMatchUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from None
    except (httpx.HTTPError, RuntimeError):
        raise HTTPException(status_code=502, detail="Sarvam could not transcribe the recording. Try again.") from None


@router.post("/call/initiate/{confirmation_id}")
def retry_call(confirmation_id: str):
    try:
        return _voice().initiate_call(confirmation_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown confirmation")


@router.post("/confirm/{confirmation_id}")
async def confirm_transaction(confirmation_id: str, req: VoiceDecisionRequest):
    try:
        voice = _voice()
        item = voice.get(confirmation_id)
        if item and item["transport"] == "browser" and req.confirmed:
            raise HTTPException(status_code=422, detail="Use the browser call to confirm this payment")
        return await voice.publish_decision(
            confirmation_id,
            decision="confirmed" if req.confirmed else "denied",
            transcript=req.transcript,
            analyst_notes=req.notes,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown confirmation")
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/twilio/status/{confirmation_id}")
async def twilio_status(confirmation_id: str, CallStatus: str = Form("")):
    try:
        return _voice().register_call_status(confirmation_id, CallStatus)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown confirmation")


@router.post("/twilio/gather/{confirmation_id}")
async def twilio_gather(
    confirmation_id: str,
    SpeechResult: str = Form(""),
    Digits: str = Form(""),
):
    try:
        result = _voice().process_spoken_response(
            confirmation_id,
            speech=SpeechResult,
            digits=Digits,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown confirmation")
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    approved = result.get("transaction", {}).get("status") == "success"
    phrase = (
        "Thank you. Your transaction is confirmed and will proceed."
        if approved
        else "Thank you. Your transaction has been held and withdrawn."
    )
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Response><Say language="en-IN" voice="alice">{phrase}</Say></Response>'
    )
    return Response(content=body, media_type="text/xml")


@router.post("/twiml/{confirmation_id}")
def twilio_twiml(confirmation_id: str):
    try:
        body = _voice().twiml_for(confirmation_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown confirmation")
    return Response(content=body, media_type="text/xml")
