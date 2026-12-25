"""Voice enrolment and matching, using synthetic voices and a stand-in model.

The stand-in turns a recording into its frequency profile, so two different
synthetic voices really do score differently. It says nothing about how well
the real CAM++ model separates people.
"""

import asyncio
import io
import time
import wave
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.config import settings
from api.routers import simulator, voice_auth
from api.speaker_verification import RecordingRejected, SpeakerVerifier, VoiceMatchUnavailable, keep_speech
from api.voice_auth_service import VoiceAuthService

TOKEN = {"x-operator-token": "operator-secret"}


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
def app(service, matcher, monkeypatch):
    for name, value in {
        "VOICE_AUTH_ENABLED": True, "VOICE_AUTH_THRESHOLD": 60, "VOICE_AUTH_MANUAL_REVIEW_THRESHOLD": 80,
        "VOICE_MATCH_ALL_PAYMENTS": True, "VOICE_MATCH_THRESHOLD": 0.6, "VOICE_MATCH_MAX_ATTEMPTS": 3,
        "API_SECRET_TOKEN": "operator-secret", "SARVAM_API_KEY": "test-key",
    }.items():
        monkeypatch.setattr(settings, name, value)
    voice = VoiceAuthService(settings, service, matcher)
    service.voice_auth_service = voice
    monkeypatch.setattr(service, "_evaluate_transaction_risk", lambda tx, scores: {
        "score": 10.0, "level": "low", "flags": [], "reason": "Normal transaction"})
    monkeypatch.setattr(voice_auth, "_voice", lambda: voice)
    monkeypatch.setattr(simulator, "_service", lambda: service)
    api = FastAPI()
    api.include_router(voice_auth.router)
    api.include_router(simulator.router)
    with TestClient(api) as client:
        yield client, voice, service


def enroll(client, account="RAHUL", pitch=OWNER, seconds=60, headers=TOKEN, consent="true"):
    return client.post(f"/voice/enrollments/{account}", headers=headers, data={"consent": consent},
                       files={"audio": ("kyc.wav", wav(tone(pitch, seconds)), "audio/wav")})


def pay(client):
    return client.post("/simulator/pay", json={"sender": "RAHUL", "receiver": "PRIYA", "amount": 500})


def speak(client, voice, monkeypatch, confirmation_id, pitch, words=None, challenge=True):
    phrase = client.post(f"/voice/pending/{confirmation_id}/challenge").json()["phrase"] if challenge else ""

    async def transcribe(*args, **kwargs):
        return phrase if words is None else words

    monkeypatch.setattr(voice.sarvam, "speech_to_text", transcribe)
    return client.post(f"/voice/pending/{confirmation_id}/verify",
                       files={"audio": ("r.wav", wav(tone(pitch, 4)), "audio/wav")})


def test_payment_needs_an_enrolled_matching_voice(app, monkeypatch):
    client, voice, service = app
    before = service.wallet.get_balance("RAHUL")
    assert pay(client).status_code == 409
    assert enroll(client).status_code == 200

    held = pay(client).json()
    assert held["transaction"]["status"] == "pending_voice_confirmation"
    assert held["alert"] is None
    assert "money laundering" not in held["transaction"]["voice_prompt"]
    assert service.wallet.get_balance("RAHUL") == before

    result = speak(client, voice, monkeypatch, held["transaction"]["confirmation_id"], OWNER).json()
    assert result["status"] == "approved" and result["score"] > 0.9
    assert result["envelope"]["transaction"]["status"] == "success"
    assert result["envelope"]["tx_risk"]["score"] == 10.0
    assert service.wallet.get_balance("RAHUL") == before - 500


def test_wrong_voice_is_stopped_after_three_attempts(app, monkeypatch):
    client, voice, service = app
    enroll(client)
    before = service.wallet.get_balance("RAHUL")
    cid = pay(client).json()["transaction"]["confirmation_id"]
    statuses = [speak(client, voice, monkeypatch, cid, STRANGER).json()["status"] for _ in range(3)]
    assert statuses == ["mismatch", "mismatch", "stopped"]
    assert service.wallet.get_balance("RAHUL") == before
    assert client.post(f"/voice/pending/{cid}/challenge").status_code == 409
    record = service.history()["items"][0]
    assert record["failure_reason"] == "Voice did not match the account holder"
    assert record["status"] == "withdrawn"


def test_another_enrolled_customer_cannot_approve(app, monkeypatch):
    client, voice, _ = app
    enroll(client)
    enroll(client, account="PRIYA", pitch=STRANGER)
    cid = pay(client).json()["transaction"]["confirmation_id"]
    assert speak(client, voice, monkeypatch, cid, STRANGER).json()["status"] == "mismatch"


def test_sentence_is_required_single_use_and_expires(app, monkeypatch):
    client, voice, service = app
    enroll(client)
    before = service.wallet.get_balance("RAHUL")
    cid = pay(client).json()["transaction"]["confirmation_id"]
    assert speak(client, voice, monkeypatch, cid, OWNER, words="yes confirm").json()["status"] == "retry"
    assert speak(client, voice, monkeypatch, cid, OWNER, challenge=False).json()["status"] == "retry"
    voice.new_challenge(cid)
    code, _ = voice._challenges[cid]
    voice._challenges[cid] = (code, time.monotonic() - 1)
    assert "expired" in speak(client, voice, monkeypatch, cid, OWNER, challenge=False).json()["message"]
    assert service.wallet.get_balance("RAHUL") == before
    assert speak(client, voice, monkeypatch, cid, OWNER, words="Cancel.").json()["status"] == "cancelled"


def test_simultaneous_responses_settle_once(app, monkeypatch):
    client, voice, service = app
    enroll(client)
    before = service.wallet.get_balance("RAHUL")
    cid = pay(client).json()["transaction"]["confirmation_id"]
    phrase = voice.new_challenge(cid)["phrase"]

    async def transcribe(*args, **kwargs):
        await asyncio.sleep(0.05)
        return phrase

    monkeypatch.setattr(voice.sarvam, "speech_to_text", transcribe)
    files = {"audio": ("r.wav", wav(tone(OWNER, 4)), "audio/wav")}
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(lambda _: client.post(f"/voice/pending/{cid}/verify", files=files), range(4)))
    assert sum(r.status_code == 200 and r.json()["status"] == "approved" for r in replies) == 1
    assert service.wallet.get_balance("RAHUL") == before - 500


def test_enrolment_is_guarded(app, monkeypatch):
    client, _, _ = app
    assert enroll(client, headers={}).status_code == 401
    assert enroll(client, consent="false").status_code == 422
    assert enroll(client, account="NOBODY").status_code == 404
    assert enroll(client, seconds=20).status_code == 422
    monkeypatch.setattr(settings, "API_SECRET_TOKEN", "changeme_in_production")
    assert enroll(client, headers={"x-operator-token": "changeme_in_production"}).status_code == 503
    monkeypatch.setattr(settings, "API_SECRET_TOKEN", "operator-secret")
    assert enroll(client).status_code == 200
    assert [a["account_id"] for a in client.get("/voice/enrollments").json()["accounts"]] == ["RAHUL"]
    assert client.delete("/voice/enrollments/RAHUL").status_code == 401
    assert client.delete("/voice/enrollments/RAHUL", headers=TOKEN).status_code == 200
    assert pay(client).status_code == 409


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
