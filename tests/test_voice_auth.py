import asyncio
import base64
import json

import httpx

from api.config import settings
from simulator import payment_queries, payments
from tests.conftest import balance


def test_spoken_prompt_uses_sarvam_and_never_mentions_risk(app, service, sign_in_as, monkeypatch):
    monkeypatch.setattr(settings, "SARVAM_TTS_MODEL", "bulbul:v4-flash")
    voice = service.voice_auth_service
    client = sign_in_as("RAHUL")
    payment, _ = payments.create({
        "sender": "RAHUL", "receiver": "PRIYA", "amount_paise": 50_000_00, "simulated": False, "risk_score": 65.0,
        "risk_level": "high", "flags": ["layering"], "reason": "High risk", "sender_risk": 65.0, "receiver_risk": 1.0,
    }, hold="pending_voice")
    audio_path = f"/api/customer/payments/{payment['transaction_id']}/audio"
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
    prompt = voice.prompt(payment)
    assert json.loads(request.content)["text"] == prompt
    assert "50,000 rupees to Priya" in prompt
    assert "launder" not in prompt and "flag" not in prompt

    payments.cancel(payment["transaction_id"])
    assert client.get(audio_path).status_code == 409
    assert len(requests) == 1


def test_risky_generated_payments_are_held(service, monkeypatch):
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", True)
    monkeypatch.setattr(settings, "VOICE_AUTH_THRESHOLD", 60)
    monkeypatch.setattr(settings, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", 80)
    async def run_bulk_preset():
        service.stream.start(preset="money_laundering", tps=100)
        await asyncio.wait_for(service.stream._task, timeout=5)

    before = {name: balance(name) for name in service.wallet.demo_ids()}
    asyncio.run(run_bulk_preset())
    assert {name: balance(name) for name in before} == before
    held = payment_queries.bank_history()["items"]
    assert len(held) == 12
    assert {(item["status"], item["simulated"]) for item in held} == {("under_review", True)}
    assert {item["sender"] for item in held} == {"JAY", "VIKAS"}
