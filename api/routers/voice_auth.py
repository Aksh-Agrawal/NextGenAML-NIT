"""Voice authentication endpoints for held UPI simulator transactions."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

router = APIRouter(prefix="/voice", tags=["Voice Auth"])

RESPONSE_AUDIO_EXTENSIONS = {
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/wav": "wav",
}
MAX_RESPONSE_AUDIO_BYTES = 2 * 1024 * 1024


class VoiceDecisionRequest(BaseModel):
    confirmed: bool
    transcript: str = ""
    notes: str = ""


class VoiceSpeechRequest(BaseModel):
    speech: str = ""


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


@router.post("/pending/{confirmation_id}/transcribe")
async def transcribe_response(confirmation_id: str, audio: UploadFile = File(...)):
    voice = _voice()
    item = voice.get(confirmation_id)
    if not item or item["transport"] != "browser" or item["outcome"] is not None:
        raise HTTPException(status_code=404, detail="This payment is no longer waiting for a voice response.")
    if not voice.sarvam.configured:
        raise HTTPException(status_code=503, detail="Speech transcription is unavailable on this server.")

    content_type = (audio.content_type or "").split(";", 1)[0].lower().strip()
    extension = RESPONSE_AUDIO_EXTENSIONS.get(content_type)
    if extension is None:
        raise HTTPException(status_code=415, detail="This browser recorded audio in an unsupported format.")
    recording = await audio.read(MAX_RESPONSE_AUDIO_BYTES + 1)
    if not recording:
        raise HTTPException(status_code=422, detail="The microphone recording was empty.")
    if len(recording) > MAX_RESPONSE_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="The microphone recording was too large.")

    try:
        transcript = await voice.sarvam.speech_to_text(
            recording, language_code="en-IN", filename=f"response.{extension}", content_type=content_type,
        )
    except (httpx.HTTPError, ValueError, RuntimeError):
        raise HTTPException(status_code=502, detail="Microphone audio was recorded. Sarvam could not transcribe it.") from None
    return {"transcript": transcript, "decision": voice.classify_browser_response(transcript)}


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


@router.post("/respond/{confirmation_id}")
async def respond_from_browser(confirmation_id: str, req: VoiceSpeechRequest):
    try:
        return await _voice().resolve_in_browser(confirmation_id, req.speech)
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
