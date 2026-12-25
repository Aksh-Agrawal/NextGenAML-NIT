"""Serve the built app for the browser tests, with a throwaway database."""

import io
import os
import sys
import tempfile
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
data = Path(tempfile.mkdtemp(prefix="nextgen-e2e-"))
os.environ["DATABASE_PATH"] = str(data / "test.db")
os.environ["VOICEPRINT_DB_PATH"] = str(data / "voiceprints.db")

from api.config import settings  # noqa: E402

import numpy as np  # noqa: E402
import uvicorn  # noqa: E402
from cryptography.fernet import Fernet  # noqa: E402
from api import speaker_verification  # noqa: E402
from api.main import app, voice_auth_service  # noqa: E402
from scripts.seed_users import seed  # noqa: E402



class StandInModel:
    """Every recording gives the same voice. The real model is not tested here."""
    def create_stream(self):
        return self

    def accept_waveform(self, sample_rate, waveform):
        pass

    def input_finished(self):
        pass

    def is_ready(self, stream):
        return True

    def compute(self, stream):
        return np.ones(8)


class StandInSarvam:
    """Plays half a second of silence, and "hears" the sentence that was shown last."""
    phrase = ""

    async def text_to_speech(self, text, language_code):
        audio = io.BytesIO()
        with wave.open(audio, "wb") as wav:
            wav.setparams((1, 2, 16_000, 0, "NONE", ""))
            wav.writeframes(bytes(16_000))
        return audio.getvalue()

    async def speech_to_text(self, recording, language_code, filename):
        return self.phrase


def remember_phrase(payment, new_challenge=voice_auth_service.new_challenge):
    challenge = new_challenge(payment)
    sarvam.phrase = challenge["phrase"]
    return challenge


sarvam = voice_auth_service.sarvam = StandInSarvam()
voice_auth_service.new_challenge = remember_phrase
settings.VOICEPRINT_KEY = Fernet.generate_key().decode()
voice_auth_service.matcher._extractor = StandInModel()
# Chrome's test microphone beeps, and the tests cannot wait two real minutes.
speaker_verification.ENROLL_CHUNK_SECONDS = 1
speaker_verification.MIN_ENROLL_SPEECH_SECONDS = 2

seed()
uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
