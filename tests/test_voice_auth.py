import asyncio
import base64
import json

import httpx
import pytest

from api.config import settings
from api.voice_auth_service import VoiceAuthService


def test_voice_confirmation_holds_then_settles(service, monkeypatch):
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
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

    with pytest.raises(ValueError, match="matching voice"):
        service.voice_auth_service._resolve_once(env["transaction"]["confirmation_id"], decision="confirmed")

    result, _ = service.voice_auth_service._resolve_once(
        env["transaction"]["confirmation_id"],
        decision="confirmed",
        transcript="I confirm this payment to Priya. My code is 4 8 2 7.",
        speaker_score=0.9,
    )

    assert result["type"] == "VOICE_CONFIRMATION_RESULT"
    assert result["transaction"]["status"] == "success"
    assert result["tx_risk"]["score"] == 65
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


def test_spoken_prompt_uses_sarvam_and_never_mentions_risk(app, service, sign_in_as, monkeypatch):
    monkeypatch.setattr(settings, "SARVAM_TTS_MODEL", "bulbul:v4-flash")
    voice = service.voice_auth_service
    confirmation = voice.hold_transaction(
        {"transaction_id": "UPI-AUDIO", "sender": "RAHUL", "receiver": "PRIYA", "amount": 50000},
        {"score": 65.0, "level": "high"},
    )
    audio_path = f"/api/customer/payments/{confirmation.confirmation_id}/audio"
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
    client = sign_in_as("RAHUL")
    voice.sarvam.api_key = ""
    unavailable = client.get(audio_path)
    assert unavailable.status_code == 503
    assert "SARVAM" not in unavailable.text
    voice.sarvam.api_key = "test-key"

    response = client.get(audio_path)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.content == wav
    request, = requests
    assert json.loads(request.content)["text"] == confirmation.prompt
    assert "50,000 rupees to Priya" in confirmation.prompt
    assert "launder" not in confirmation.prompt and "flag" not in confirmation.prompt

    confirmation.outcome = "denied"
    assert client.get(audio_path).status_code == 404
    assert len(requests) == 1


def test_risky_generated_payments_are_held(service, monkeypatch):
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_THRESHOLD", 60)
    monkeypatch.setattr(settings, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", 80)
    service.voice_auth_service = VoiceAuthService(settings, service)

    async def run_bulk_preset():
        service.stream.start(preset="money_laundering", tps=100)
        await asyncio.wait_for(service.stream._task, timeout=5)

    before = {a["account_id"]: a["balance"] for a in service.accounts()}
    asyncio.run(run_bulk_preset())
    assert {a["account_id"]: a["balance"] for a in service.accounts()} == before
    held = service.history()["items"]
    assert len(held) == 12
    # Which kind of hold depends on the graph's history; either way no money moves.
    assert {item["status"] for item in held} <= {"pending_voice_confirmation", "manual_review"}
    assert {item["sender"] for item in held} == {"JAY", "VIKAS"}
