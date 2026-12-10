import asyncio
import base64
import json
from concurrent.futures import ThreadPoolExecutor

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.config import settings
from api.routers import voice_auth
from api.voice_auth_service import VoiceAuthService


def test_voice_confirmation_holds_then_settles(service, monkeypatch):
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_MOCK_MODE", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_THRESHOLD", 60)
    monkeypatch.setattr(settings, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", 80)

    service.voice_auth_service = VoiceAuthService(settings, service)

    def fake_risk(tx, scores):
        return {
            "score": 65.0,
            "level": "high",
            "flags": ["large_transaction"],
            "reason": "High risk transaction",
        }

    monkeypatch.setattr(service, "_evaluate_transaction_risk", fake_risk)

    rahul = service.wallet.get_balance("RAHUL")
    priya = service.wallet.get_balance("PRIYA")
    env = service.process_transaction(
        {"sender": "RAHUL", "receiver": "PRIYA", "amount": 1500}
    )

    assert env["transaction"]["status"] == "pending_voice_confirmation"
    assert env["transaction"]["confirmation_id"]
    assert env["graph_delta"]["new_edges"] == []
    assert service.wallet.get_balance("RAHUL") == rahul
    assert service.wallet.get_balance("PRIYA") == priya

    result = service.voice_auth_service.resolve(
        env["transaction"]["confirmation_id"],
        decision="confirmed",
        transcript="Yes, continue this transaction.",
    )

    assert result["type"] == "VOICE_CONFIRMATION_RESULT"
    assert result["transaction"]["status"] == "success"
    assert result["tx_risk"]["score"] < 60
    assert service.wallet.get_balance("RAHUL") == rahul - 1500
    assert service.wallet.get_balance("PRIYA") == priya + 1500


def test_manual_review_does_not_settle(service, monkeypatch):
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", 80)

    def fake_risk(tx, scores):
        return {
            "score": 85.0,
            "level": "critical",
            "flags": ["large_transaction"],
            "reason": "Critical risk transaction",
        }

    monkeypatch.setattr(service, "_evaluate_transaction_risk", fake_risk)

    rahul = service.wallet.get_balance("RAHUL")
    priya = service.wallet.get_balance("PRIYA")
    env = service.process_transaction(
        {"sender": "RAHUL", "receiver": "PRIYA", "amount": 1500}
    )

    assert env["transaction"]["status"] == "manual_review"
    assert env["alert"]["reason"] == "Manual review required before settlement"
    assert env["graph_delta"]["new_edges"] == []
    assert service.wallet.get_balance("RAHUL") == rahul
    assert service.wallet.get_balance("PRIYA") == priya


def test_pending_browser_warning_uses_sarvam_audio(service, monkeypatch):
    monkeypatch.setattr(settings, "SARVAM_API_KEY", "")
    monkeypatch.setattr(settings, "SARVAM_TTS_MODEL", "bulbul:v4-flash")
    monkeypatch.setattr(settings, "SARVAM_TTS_SPEAKER", "")
    voice = VoiceAuthService(settings, service)
    confirmation = voice.hold_transaction(
        {"transaction_id": "UPI-AUDIO", "sender": "RAHUL", "receiver": "PRIYA", "amount": 50000},
        {"score": 65.0, "level": "high"},
    )
    monkeypatch.setattr(voice_auth, "_voice", lambda: voice)
    app = FastAPI()
    app.include_router(voice_auth.router)
    audio_path = f"/voice/pending/{confirmation.confirmation_id}/audio"
    wav = base64.b64decode("UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=")
    requests = []

    def sarvam_endpoint(request):
        requests.append(request)
        return httpx.Response(200, json={"audios": [base64.b64encode(wav).decode()]})

    http_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient",
        lambda **options: http_client(transport=httpx.MockTransport(sarvam_endpoint), **options),
    )
    with TestClient(app) as client:
        assert client.get("/voice/pending/missing/audio").status_code == 404
        assert client.get(audio_path).status_code == 503
        assert not requests
        voice.sarvam.api_key = "test-key"

        response = client.get(audio_path)
        assert response.status_code == 200
        assert response.headers["content-type"] == "audio/wav"
        assert response.headers["cache-control"] == "no-store"
        assert response.content == wav
        request, = requests
        assert str(request.url) == "https://api.sarvam.ai/text-to-speech"
        assert request.headers["api-subscription-key"] == "test-key"
        assert json.loads(request.content) == {
            "text": confirmation.prompt,
            "language_code": "en-IN",
            "model": "bulbul:v4-flash",
            "speaker": "simran_en_customer",
            "enable_preprocessing": True,
            "output_audio_codec": "wav",
        }
        assert "50,000 rupees to Priya" in confirmation.prompt
        assert confirmation.outcome is None

        confirmation.outcome = "denied"
        assert client.get(audio_path).status_code == 404
        assert len(requests) == 1


def test_bulk_suspicious_payments_require_browser_voice(service, monkeypatch):
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_MOCK_MODE", False)
    monkeypatch.setattr(settings, "VOICE_AUTH_THRESHOLD", 60)
    monkeypatch.setattr(settings, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", 80)
    voice = VoiceAuthService(settings, service)
    service.voice_auth_service = voice

    def outbound_call_forbidden(*args, **kwargs):
        raise AssertionError("Simulator attempted outbound telephony")

    monkeypatch.setattr(voice, "_twilio_configured", outbound_call_forbidden)
    monkeypatch.setattr(voice_auth, "_voice", lambda: voice)
    published = []

    async def record_event(envelope):
        published.append(envelope)

    monkeypatch.setattr(service, "broadcast", record_event)
    app = FastAPI()
    app.include_router(voice_auth.router)

    async def run_bulk_preset():
        service.stream.start(preset="money_laundering", tps=100)
        await asyncio.wait_for(service.stream._task, timeout=5)

    before = {a["account_id"]: a["balance"] for a in service.accounts()}
    asyncio.run(run_bulk_preset())
    assert {a["account_id"]: a["balance"] for a in service.accounts()} == before
    assert service.replay_ledger() == 0

    with TestClient(app) as client:
        pending = client.get("/voice/pending?browser_only=true").json()
        assert len(pending) == 12
        first, second = pending[:2]
        assert first["transaction"]["sender"] == "JAY"
        assert first["demo_voice_match"] == "mismatch"
        assert second["transaction"]["sender"] == "AKSH"
        assert second["demo_voice_match"] == "matched"
        assert first["tx_risk"]["level"] == "high"
        assert first["call_sid"] is None
        first_id, second_id = first["confirmation_id"], second["confirmation_id"]
        assert client.post(f"/voice/call/initiate/{first_id}").json()["call_sid"] is None

        jay_response = f"/voice/respond/{first_id}"
        for speech in ("Confirm", "Yes"):
            rejected = client.post(jay_response, json={"speech": speech})
            assert rejected.status_code == 422
            assert "Voice did not match" in rejected.json()["detail"]
        assert client.get(f"/voice/pending/{first_id}").json()["outcome"] is None
        assert client.post(f"/voice/confirm/{first_id}", json={"confirmed": True}).status_code == 422
        assert not [env for env in published if env["type"] == "VOICE_CONFIRMATION_RESULT"]
        assert service.wallet.get_balance("JAY") == before["JAY"]
        assert service.wallet.get_balance("AKSH") == before["AKSH"]

        aksh_response = f"/voice/respond/{second_id}"
        assert client.post(aksh_response, json={"speech": "Do not confirm"}).status_code == 422

        def confirm_payment():
            return client.post(aksh_response, json={"speech": "Yes"}).json()

        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = [pool.submit(confirm_payment) for _ in range(4)]
            approved, *duplicates = [response.result() for response in responses]
        assert approved["transaction"]["status"] == "success"
        assert all(response == approved for response in duplicates)
        assert [env for env in published if env["type"] == "VOICE_CONFIRMATION_RESULT"] == [approved]
        outstanding = client.get("/voice/pending?browser_only=true").json()
        assert outstanding[0]["confirmation_id"] == first_id
        assert len(outstanding) == 11
        amount = second["transaction"]["amount"]
        receiver = second["transaction"]["receiver"]
        assert service.wallet.get_balance("JAY") == before["JAY"]
        assert service.wallet.get_balance("AKSH") == before["AKSH"] - amount
        assert service.wallet.get_balance(receiver) == before[receiver] + amount

        canceled = client.post(jay_response, json={"speech": "Cancel"}).json()
        assert canceled["transaction"]["status"] == "withdrawn"
        assert service.wallet.get_balance("JAY") == before["JAY"]
        assert service.wallet.get_balance("AKSH") == before["AKSH"] - amount
        assert len(client.get("/voice/pending?browser_only=true").json()) == 10


def test_browser_transcription_reads_audio_without_approving_payment(service, monkeypatch):
    monkeypatch.setattr(settings, "SARVAM_API_KEY", "test-key")
    monkeypatch.setattr(settings, "SARVAM_STT_MODEL", "saaras:v2")
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_THRESHOLD", 60)
    monkeypatch.setattr(settings, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", 80)
    voice = VoiceAuthService(settings, service)
    service.voice_auth_service = voice
    monkeypatch.setattr(
        service, "_evaluate_transaction_risk",
        lambda tx, scores: {"score": 65.0, "level": "high", "flags": [], "reason": "High risk payment"},
    )
    held = service.process_transaction({"sender": "AKSH", "receiver": "PRIYA", "amount": 50000})
    confirmation_id = held["transaction"]["confirmation_id"]
    monkeypatch.setattr(voice_auth, "_voice", lambda: voice)
    app = FastAPI()
    app.include_router(voice_auth.router)
    path = f"/voice/pending/{confirmation_id}/transcribe"
    sample = b"test WebM recording"
    responses = iter([
        httpx.Response(200, json={"transcript": "  Yes, please confirm.  "}),
        httpx.Response(200, json={"transcript": "Cancel the payment."}),
        httpx.Response(200, json={"transcript": "Do not confirm."}),
        httpx.Response(200, json={"transcript": "Unconfirm."}),
        httpx.Response(200, json={"transcript": None}),
        httpx.Response(503),
    ])

    def sarvam_endpoint(request):
        assert str(request.url) == "https://api.sarvam.ai/speech-to-text"
        assert request.headers["api-subscription-key"] == "test-key"
        assert b'filename="response.webm"' in request.content
        assert b"Content-Type: audio/webm" in request.content
        assert b"en-IN" in request.content and b"saaras:v4" in request.content
        assert sample in request.content
        return next(responses)

    http_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient",
        lambda **options: http_client(transport=httpx.MockTransport(sarvam_endpoint), **options),
    )
    before = service.wallet.get_balance("AKSH")
    upload = {"audio": ("blob", sample, "audio/webm;codecs=opus")}

    with TestClient(app) as client:
        assert client.post("/voice/pending/missing/transcribe", files=upload).status_code == 404
        assert client.post(path, files={"audio": ("bad.txt", b"text", "text/plain")}).status_code == 415
        assert client.post(path, files={"audio": ("empty.webm", b"", "audio/webm")}).status_code == 422
        for transcript, decision in (
            ("Yes, please confirm.", "confirmed"),
            ("Cancel the payment.", "denied"),
            ("Do not confirm.", "unclear"),
            ("Unconfirm.", "unclear"),
            ("", "unclear"),
        ):
            response = client.post(path, files=upload)
            assert response.status_code == 200
            assert response.json() == {"transcript": transcript, "decision": decision}
        assert client.post(path, files=upload).status_code == 502
        assert client.get(f"/voice/pending/{confirmation_id}").json()["outcome"] is None
        assert service.wallet.get_balance("AKSH") == before

        approved = client.post(f"/voice/respond/{confirmation_id}", json={"speech": "Yes, please confirm."})
        assert approved.status_code == 200
        assert approved.json()["transaction"]["status"] == "success"
        assert client.post(path, files=upload).status_code == 404
