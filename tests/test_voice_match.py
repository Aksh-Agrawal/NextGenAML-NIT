"""Voice enrolment and matching, using synthetic voices and a stand-in model.

The stand-in turns a recording into its frequency profile, so two different
synthetic voices really do score differently. It says nothing about how well
the real CAM++ model separates people.
"""

import asyncio
import io
import json
import wave
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import numpy as np
import pytest
from cryptography.fernet import Fernet

from api.config import settings
from api.speaker_verification import RecordingRejected, SpeakerVerifier, VoiceMatchUnavailable, keep_speech
from api import db
from api.models import Transaction
from api.voice_auth_service import VoiceAuthService
from simulator import payment_queries, payments
from tests.conftest import balance


class FrequencyExtractor:
    def create_stream(self):
        return self

    def accept_waveform(self, sample_rate, waveform):
        self.samples = waveform

    def input_finished(self):
        pass

    def is_ready(self, stream):
        return True

    def compute(self, stream):
        spectrum = np.abs(np.fft.rfft(self.samples, n=16_000 * 6))
        return [float(band.sum()) for band in np.array_split(spectrum[:6000], 60)]


def tone(pitch, seconds):
    t = np.arange(int(16_000 * seconds)) / 16_000
    return 0.2 * np.sin(2 * np.pi * pitch * t)


def wav(samples, rate=16_000):
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes((np.asarray(samples) * 32767).astype("<i2").tobytes())
    return out.getvalue()


OWNER, STRANGER = 220, 610


@pytest.fixture()
def matcher(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "VOICEPRINT_DB_PATH", tmp_path / "voices.db")
    monkeypatch.setattr(settings, "VOICEPRINT_KEY", Fernet.generate_key().decode())
    verifier = SpeakerVerifier(settings)
    verifier._extractor = FrequencyExtractor()
    return verifier


@pytest.fixture()
def rahul(app, service, matcher, sign_in_as, monkeypatch):
    """Rahul, signed in, before voice KYC."""
    for name, value in {
        "VOICE_AUTH_ENABLED": True, "VOICE_AUTH_THRESHOLD": 60, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD": 80,
        "VOICE_MATCH_THRESHOLD": 0.6, "VOICE_MATCH_MAX_ATTEMPTS": 3,
    }.items():
        monkeypatch.setattr(settings, name, value)
    service.voice_auth_service.matcher = matcher
    service.voice_auth_service.sarvam.api_key = "test-key"
    monkeypatch.setattr(service, "_evaluate_transaction_risk", lambda tx, scores: {
        "score": 10.0, "level": "low", "flags": [], "reason": "Normal transaction"})
    return sign_in_as("RAHUL", kyc_status="pending")


def enroll(client, pitch=OWNER, seconds=60, consent="true"):
    return client.post("/api/customer/kyc/voice", data={"consent": consent},
                       files={"audio": ("kyc.wav", wav(tone(pitch, seconds)), "audio/wav")})


def pay(client, to="priya@demo", **extra):
    return client.post("/api/customer/payments", json={
        "to": to, "amount_paise": 500_00, "idempotency_key": uuid4().hex, **extra})


def speak(client, service, monkeypatch, payment_id, pitch, words=None, challenge=True):
    path = f"/api/customer/payments/{payment_id}"
    phrase = client.post(f"{path}/challenge").json()["phrase"] if challenge else ""

    async def transcribe(*args, **kwargs):
        return phrase if words is None else words

    monkeypatch.setattr(service.voice_auth_service.sarvam, "speech_to_text", transcribe)
    return client.post(f"{path}/verify", files={"audio": ("r.wav", wav(tone(pitch, 4)), "audio/wav")})


def test_payment_needs_kyc_then_a_matching_voice(rahul, service, monkeypatch):
    before = balance("RAHUL")
    assert pay(rahul).status_code == 403
    assert enroll(rahul).json()["kyc_status"] == "active"

    held = pay(rahul).json()
    assert held["status"] == "awaiting_voice"
    assert balance("RAHUL") == before

    result = speak(rahul, service, monkeypatch, held["transaction_id"], OWNER).json()
    assert result["status"] == "approved"
    assert result["payment"]["status"] == "success"
    assert balance("RAHUL") == before - 500_00


def test_voice_is_required_even_when_risk_checks_are_switched_off(rahul, service, monkeypatch):
    enroll(rahul)
    monkeypatch.setattr(settings, "VOICE_AUTH_ENABLED", False)
    assert pay(rahul).json()["status"] == "awaiting_voice"


def test_wrong_voice_is_stopped_after_three_attempts(rahul, service, monkeypatch):
    enroll(rahul)
    before = balance("RAHUL")
    cid = pay(rahul).json()["transaction_id"]
    statuses = [speak(rahul, service, monkeypatch, cid, STRANGER).json()["status"] for _ in range(3)]
    assert statuses == ["mismatch", "mismatch", "stopped"]
    assert balance("RAHUL") == before
    assert rahul.post(f"/api/customer/payments/{cid}/challenge").status_code == 409
    record = payments.get(cid)
    assert record["failure_reason"] == "Voice did not match the account holder"
    assert record["status"] == "stopped"
    assert [alert["reason"] for alert in payment_queries.alerts(10)] == ["Voice did not match the account holder"]


def test_customer_b_cannot_touch_customer_a(rahul, service, sign_in_as, monkeypatch):
    enroll(rahul)
    cid = pay(rahul).json()["transaction_id"]
    priya = sign_in_as("PRIYA", kyc_status="pending")
    enroll(priya, pitch=STRANGER)
    path = f"/api/customer/payments/{cid}"
    files = {"audio": ("r.wav", wav(tone(STRANGER, 4)), "audio/wav")}
    replies = [priya.get(f"{path}/audio"), priya.post(f"{path}/challenge"),
               priya.post(f"{path}/verify", files=files), priya.post(f"{path}/cancel")]
    assert [r.status_code for r in replies] == [404] * 4
    assert payments.get(cid)["status"] == "pending_voice"


def test_the_browser_cannot_choose_the_payer(rahul):
    enroll(rahul)
    assert pay(rahul, sender="PRIYA").status_code == 422


@pytest.mark.parametrize("amount", [0, -100, 0.5, "500", 10**15])
def test_bad_amounts_are_refused(rahul, amount):
    assert rahul.post("/api/customer/payments", json={
        "to": "priya@demo", "amount_paise": amount, "idempotency_key": uuid4().hex}).status_code == 422


def test_payee_is_found_however_the_mobile_is_typed(rahul):
    enroll(rahul)
    for mobile in ("9876543211", "+91 98765 43211", "09876543211"):
        assert pay(rahul, to=mobile).json()["counterparty"]["name"] == "Priya"


def test_live_feed_is_private_and_carries_no_risk_data(rahul, service, sign_in_as, bank, monkeypatch):
    enroll(rahul)
    priya, neha = sign_in_as("PRIYA"), sign_in_as("NEHA")
    with rahul.websocket_connect("/ws/live") as mine, priya.websocket_connect("/ws/live") as receiver, \
            neha.websocket_connect("/ws/live") as other:
        cid = pay(rahul).json()["transaction_id"]
        assert mine.receive_json()["payment"]["status"] == "awaiting_voice"
        speak(rahul, service, monkeypatch, cid, OWNER)
        done = mine.receive_json()
        assert done["payment"]["status"] == "success"
        assert set(done["payment"]) == {"transaction_id", "direction", "counterparty", "amount_paise", "remark",
                                        "timestamp", "status", "message"}
        # Priya's first event is the settled payment: she never hears about the held one.
        assert receiver.receive_json()["payment"]["status"] == "success"
        other.send_text("ping")
        assert other.receive_json() == {"type": "PONG"}


def test_live_feed_stops_after_sign_out(rahul, service):
    enroll(rahul)
    with rahul.websocket_connect("/ws/live") as ws:
        rahul.post("/api/auth/sign-out")
        asyncio.run(service.publish({"sender": "RAHUL", "receiver": "PRIYA", "amount": 10}))
        assert ws.receive()["type"] == "websocket.close"


def test_risky_payment_needs_a_voice_and_then_the_bank(rahul, service, monkeypatch):
    enroll(rahul)
    monkeypatch.setattr(service, "_evaluate_transaction_risk", lambda tx, scores: {
        "score": 95.0, "level": "critical", "flags": ["layering"], "reason": "High risk transaction"})
    before = balance("RAHUL"), balance("PRIYA")
    held = pay(rahul)
    assert held.json()["status"] == "awaiting_voice"
    reply = speak(rahul, service, monkeypatch, held.json()["transaction_id"], OWNER)
    assert reply.json()["payment"]["message"] == "This payment is being reviewed by your bank."
    assert (balance("RAHUL"), balance("PRIYA")) == before
    assert payment_queries.alerts(10)[0]["reason"] == "Manual review required before settlement"
    for text in (held.text, reply.text, rahul.get("/api/customer/transactions").text, rahul.get("/api/customer/summary").text):
        assert not [word for word in ("risk", "fraud", "layering", "critical", "launder", "suspicious", "alert", "score", "flag")
                    if word in text.lower()]


def test_sentence_is_required_single_use_and_expires(rahul, service, monkeypatch):
    enroll(rahul)
    before = balance("RAHUL")
    cid = pay(rahul).json()["transaction_id"]
    assert speak(rahul, service, monkeypatch, cid, OWNER, words="yes confirm").json()["status"] == "retry"
    assert speak(rahul, service, monkeypatch, cid, OWNER, challenge=False).json()["status"] == "retry"
    rahul.post(f"/api/customer/payments/{cid}/challenge")
    with db.write() as session:
        session.get(Transaction, cid).challenge_expires_at = 1
    assert "expired" in speak(rahul, service, monkeypatch, cid, OWNER, challenge=False).json()["message"]
    assert balance("RAHUL") == before
    assert speak(rahul, service, monkeypatch, cid, OWNER, words="Cancel.").json()["status"] == "cancelled"


def test_customer_can_cancel(rahul, service):
    enroll(rahul)
    cid = pay(rahul).json()["transaction_id"]
    assert rahul.post(f"/api/customer/payments/{cid}/cancel").json()["status"] == "cancelled"


def test_simultaneous_responses_settle_once(rahul, service, monkeypatch):
    voice = service.voice_auth_service
    enroll(rahul)
    before = balance("RAHUL")
    cid = pay(rahul).json()["transaction_id"]
    phrase = voice.new_challenge(payments.get(cid))["phrase"]

    async def transcribe(*args, **kwargs):
        await asyncio.sleep(0.05)
        return phrase

    monkeypatch.setattr(voice.sarvam, "speech_to_text", transcribe)
    files = {"audio": ("r.wav", wav(tone(OWNER, 4)), "audio/wav")}
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(
            lambda _: rahul.post(f"/api/customer/payments/{cid}/verify", files=files), range(4)))
    assert sum(r.status_code == 200 and r.json()["status"] == "approved" for r in replies) == 1
    assert balance("RAHUL") == before - 500_00


def test_enrolment_needs_consent_and_speech_and_happens_once(rahul, matcher):
    assert enroll(rahul, consent="false").status_code == 422
    assert enroll(rahul, seconds=20).status_code == 422
    assert enroll(rahul).status_code == 200
    assert [a["account_id"] for a in matcher.list_enrolled()] == ["RAHUL"]
    assert enroll(rahul, pitch=STRANGER).status_code == 409


def test_setup_problems_are_not_explained_to_customers(rahul, monkeypatch):
    monkeypatch.setattr(settings, "VOICEPRINT_KEY", "")
    reply = enroll(rahul)
    assert reply.status_code == 503
    assert "VOICEPRINT_KEY" not in reply.text


def test_recording_with_two_people_is_rejected(matcher):
    with pytest.raises(RecordingRejected, match="voice changed"):
        matcher.enroll("RAHUL", wav(np.concatenate([tone(OWNER, 30), tone(STRANGER, 30)])))


def test_voiceprint_is_encrypted_and_bound_to_its_account(matcher):
    matcher.enroll("RAHUL", wav(tone(OWNER, 60)))
    with matcher._db() as db:
        secret, = db.execute("SELECT secret FROM voiceprints").fetchone()
        assert b"voiceprint" not in secret
        db.execute("UPDATE voiceprints SET account_id = 'PRIYA'")
    with pytest.raises(VoiceMatchUnavailable):
        matcher.compare("PRIYA", wav(tone(OWNER, 4)))


def test_missing_setup_is_reported(matcher, monkeypatch, tmp_path):
    assert matcher.problem() is None
    monkeypatch.setattr(settings, "VOICEPRINT_KEY", "")
    assert "VOICEPRINT_KEY" in matcher.problem()
    monkeypatch.setattr(settings, "VOICEPRINT_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(settings, "VOICE_MATCH_MODEL_PATH", tmp_path / "none.onnx")
    assert "model is missing" in SpeakerVerifier(settings).problem()


def test_silence_is_removed():
    quiet = np.random.default_rng(0).normal(0, 0.0005, 16_000 * 5)
    assert len(keep_speech(quiet.astype(np.float32))) == 0
    mixed = np.concatenate([quiet, tone(OWNER, 3), quiet]).astype(np.float32)
    assert 2.9 < len(keep_speech(mixed)) / 16_000 < 3.4


@pytest.mark.parametrize("heard, ok", [
    ("I confirm this payment to Rahul. My code is 4 8 2 7.", True),
    ("I confirm this payment to Rahul, my code is 4827", True),
    ("i confirm this payment to rahul my code is four eight two seven", True),
    ("I confirm this payment to Rahul. My code is for ate to seven.", True),
    ("I confirm this payment to Rahul. My code is 4 8 2 6.", False),
    ("I do not confirm this payment to Rahul. My code is 4 8 2 7.", False),
    ("I don\u2019t confirm this payment. My code is 4 8 2 7.", False),
    ("4 8 2 7", False),
    ("", False),
])
def test_phrase_matching(heard, ok):
    assert VoiceAuthService.phrase_matches(heard, "4827") is ok


def test_unreadable_speech_service_reply_is_not_shown(rahul, service, monkeypatch):
    enroll(rahul)
    cid = pay(rahul).json()["transaction_id"]

    async def broken(*args, **kwargs):
        raise json.JSONDecodeError("Expecting value", "<html>", 0)

    monkeypatch.setattr(service.voice_auth_service.sarvam, "speech_to_text", broken)
    rahul.post(f"/api/customer/payments/{cid}/challenge")
    reply = rahul.post(f"/api/customer/payments/{cid}/verify",
                       files={"audio": ("r.wav", wav(tone(OWNER, 4)), "audio/wav")})
    assert reply.status_code == 503
    assert "Expecting" not in reply.text
