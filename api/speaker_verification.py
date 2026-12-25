"""Speaker enrolment and 1:1 voice matching for payment confirmation.

Recordings are 16 kHz mono 16-bit WAV (the browser converts them). Only an
encrypted voiceprint is stored; the audio itself is never written to disk.
"""

from __future__ import annotations

import io
import json
import sqlite3
import threading
import wave
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

SAMPLE_RATE = 16_000
FRAME = SAMPLE_RATE // 50            # 20 ms
ENROLL_CHUNK_SECONDS = 6
MIN_ENROLL_SPEECH_SECONDS = 45
MIN_VERIFY_SPEECH_SECONDS = 1.5
# Each chunk must resemble the other chunks on average, or more than one person spoke.
MIN_ENROLL_CONSISTENCY = 0.5


class VoiceMatchUnavailable(RuntimeError):
    """The server is not set up for voice matching."""


class RecordingRejected(ValueError):
    """The recording cannot be used. The message is safe to show the user."""


def read_wav(data: bytes) -> np.ndarray:
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, SAMPLE_RATE):
                raise RecordingRejected("Audio must be 16 kHz mono 16-bit WAV.")
            frames = wav.readframes(wav.getnframes())
    except (wave.Error, EOFError):
        raise RecordingRejected("The recording is not a valid WAV file.") from None
    return np.frombuffer(frames[: len(frames) // 2 * 2], dtype="<i2").astype(np.float32) / 32768.0


def keep_speech(samples: np.ndarray) -> np.ndarray:
    """Drop silence using frame energy, keeping 100 ms around each loud frame."""
    count = len(samples) // FRAME
    if count == 0:
        return samples[:0]
    frames = samples[: count * FRAME].reshape(count, FRAME)
    level = np.sqrt(np.mean(frames ** 2, axis=1))
    quiet, loud = np.percentile(level, [10, 95])
    active = level > max(0.004, min(3 * quiet, 0.25 * loud))
    active = np.convolve(active, np.ones(11), mode="same") > 0 if count >= 11 else active
    return frames[active].reshape(-1)


def _unit(vector) -> np.ndarray:
    vector = np.asarray(vector, dtype=np.float32)
    norm = float(np.linalg.norm(vector))
    if not np.isfinite(norm) or norm == 0:
        raise RecordingRejected("The recording could not be analysed. Record it again.")
    return vector / norm


class SpeakerVerifier:
    def __init__(self, settings):
        self.settings = settings
        self._extractor = None
        self._lock = threading.Lock()

    # ── Setup ──────────────────────────────────────────
    @property
    def model_name(self) -> str:
        return Path(self.settings.VOICE_MATCH_MODEL_PATH).name

    def problem(self) -> str | None:
        """Why voice matching cannot run, or None when it is ready."""
        try:
            self._cipher()
            self._load()
        except VoiceMatchUnavailable as exc:
            return str(exc)
        return None

    def _cipher(self):
        try:
            from cryptography.fernet import Fernet
            return Fernet(self.settings.VOICEPRINT_KEY)
        except ImportError:
            raise VoiceMatchUnavailable("The cryptography package is not installed.") from None
        except ValueError:
            raise VoiceMatchUnavailable("VOICEPRINT_KEY is missing or invalid. Run scripts/setup_voice_match.py.") from None

    def _load(self):
        with self._lock:
            if self._extractor is None:
                path = Path(self.settings.VOICE_MATCH_MODEL_PATH)
                if not path.is_file():
                    raise VoiceMatchUnavailable("The voice model is missing. Run scripts/setup_voice_match.py.")
                try:
                    import sherpa_onnx
                except ImportError:
                    raise VoiceMatchUnavailable("The sherpa-onnx package is not installed.") from None
                self._extractor = sherpa_onnx.SpeakerEmbeddingExtractor(
                    sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(path), num_threads=2)
                )
            return self._extractor

    def embed(self, samples: np.ndarray) -> np.ndarray:
        extractor = self._load()
        with self._lock:
            stream = extractor.create_stream()
            stream.accept_waveform(sample_rate=SAMPLE_RATE, waveform=samples)
            stream.input_finished()
            if not extractor.is_ready(stream):
                raise RecordingRejected("The recording is too short.")
            return _unit(extractor.compute(stream))

    # ── Enrolment ──────────────────────────────────────
    def enroll(self, account_id: str, recording: bytes) -> dict:
        cipher = self._cipher()
        speech = keep_speech(read_wav(recording))
        seconds = len(speech) / SAMPLE_RATE
        if seconds < MIN_ENROLL_SPEECH_SECONDS:
            raise RecordingRejected(
                f"Only {seconds:.0f} seconds of speech were found. "
                f"At least {MIN_ENROLL_SPEECH_SECONDS} are needed. Record again in a quiet place."
            )
        size = ENROLL_CHUNK_SECONDS * SAMPLE_RATE
        chunks = np.stack([self.embed(speech[i:i + size]) for i in range(0, len(speech) - size + 1, size)])
        voiceprint = _unit(chunks.mean(axis=0))
        likeness = ((chunks @ chunks.T).sum(axis=1) - 1) / (len(chunks) - 1)
        if float(likeness.min()) < MIN_ENROLL_CONSISTENCY:
            raise RecordingRejected(
                "The voice changed during the recording. Only the account holder should speak, with little background noise."
            )
        account_id = account_id.upper()
        enrolled_at = datetime.now(timezone.utc).isoformat()
        # The account is inside the encrypted payload so rows cannot be swapped between accounts.
        secret = cipher.encrypt(json.dumps(
            {"account": account_id, "model": self.model_name, "voiceprint": voiceprint.tolist()}
        ).encode())
        with closing(self._db()) as db, db:
            db.execute(
                "INSERT OR REPLACE INTO voiceprints VALUES (?, ?, ?, ?)",
                (account_id, self.model_name, enrolled_at, secret),
            )
        return {"account_id": account_id, "enrolled_at": enrolled_at, "speech_seconds": round(seconds, 1)}

    def list_enrolled(self) -> list[dict]:
        with closing(self._db()) as db:
            rows = db.execute(
                "SELECT account_id, enrolled_at FROM voiceprints WHERE model = ?", (self.model_name,)
            ).fetchall()
        return [{"account_id": account, "enrolled_at": at} for account, at in rows]

    def is_enrolled(self, account_id: str) -> bool:
        return any(row["account_id"] == account_id.upper() for row in self.list_enrolled())

    def delete(self, account_id: str) -> bool:
        with closing(self._db()) as db, db:
            return db.execute("DELETE FROM voiceprints WHERE account_id = ?", (account_id.upper(),)).rowcount > 0

    # ── Verification ───────────────────────────────────
    def compare(self, account_id: str, recording: bytes) -> float:
        """Cosine similarity between a recording and this account's voiceprint."""
        account_id = account_id.upper()
        with closing(self._db()) as db:
            row = db.execute(
                "SELECT secret FROM voiceprints WHERE account_id = ? AND model = ?", (account_id, self.model_name)
            ).fetchone()
        if row is None:
            raise RecordingRejected(f"{account_id} has no enrolled voice.")
        from cryptography.fernet import InvalidToken
        try:
            stored = json.loads(self._cipher().decrypt(row[0]))
        except InvalidToken:
            raise VoiceMatchUnavailable("The stored voiceprint cannot be read with the current VOICEPRINT_KEY.") from None
        if stored["account"] != account_id or stored["model"] != self.model_name:
            raise VoiceMatchUnavailable("The stored voiceprint does not belong to this account.")
        speech = keep_speech(read_wav(recording))
        if len(speech) < MIN_VERIFY_SPEECH_SECONDS * SAMPLE_RATE:
            raise RecordingRejected("Not enough speech was heard. Read the whole sentence.")
        return float(self.embed(speech) @ _unit(stored["voiceprint"]))

    def _db(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.settings.VOICEPRINT_DB_PATH, timeout=10)
        db.execute(
            "CREATE TABLE IF NOT EXISTS voiceprints "
            "(account_id TEXT PRIMARY KEY, model TEXT NOT NULL, enrolled_at TEXT NOT NULL, secret BLOB NOT NULL)"
        )
        return db
