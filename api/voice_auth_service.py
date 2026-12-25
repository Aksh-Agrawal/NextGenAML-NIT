"""Voice confirmation: the spoken prompt, the one-time sentence, and matching the payer's voice."""

from __future__ import annotations

import asyncio
import re
import secrets
from typing import Literal

from api.sarvam_client import SarvamClient
from api.speaker_verification import RecordingRejected, SpeakerVerifier
from simulator import payments

# Speech-to-text may return digits, number words, or words that sound like them.
SPOKEN_DIGITS = {
    "one": "1", "won": "1", "two": "2", "to": "2", "too": "2", "three": "3", "four": "4", "for": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "ate": "8", "nine": "9",
}


class VoiceAuthService:
    """Decides from a recording whether a waiting payment goes ahead. The payment itself lives in the database."""

    def __init__(self, settings, simulator_service, matcher: SpeakerVerifier | None = None):
        self.settings = settings
        self.simulator = simulator_service
        self.sarvam = SarvamClient(
            settings.SARVAM_API_KEY, settings.SARVAM_TTS_MODEL,
            settings.SARVAM_STT_MODEL, settings.SARVAM_TTS_SPEAKER,
        )
        self.matcher = matcher or SpeakerVerifier(settings)

    def prompt(self, payment: dict) -> str:
        """Read aloud to the customer, so it must never hint at a risk check."""
        payer, payee = (self.simulator.wallet.get(payment[side]).name for side in ("sender", "receiver"))
        amount = f"{payment['amount']:,.2f}".removesuffix(".00")
        return (
            f"Hello {payer}. Please verify your payment of {amount} rupees to {payee}. "
            "To go ahead with this payment, read the sentence on your screen aloud. To withdraw it, say cancel."
        )

    def new_challenge(self, payment: dict) -> dict:
        """Issue a one-time sentence. It replaces any earlier one for this payment."""
        code = "".join(secrets.SystemRandom().sample("123456789", 4))
        payments.set_challenge(payment["transaction_id"], code)
        name = self.simulator.wallet.get(payment["receiver"]).name
        return {"phrase": f"I confirm this payment to {name}. My code is {' '.join(code)}.",
                "expires_in": self.settings.VOICE_MATCH_CHALLENGE_SECONDS}

    async def verify(self, payment: dict, recording: bytes) -> dict:
        """Check the words, then the speaker, then settle or stop the payment."""
        payment_id = payment["transaction_id"]
        code = await asyncio.to_thread(payments.take_challenge, payment_id)
        if code is None:
            return self._result("retry", "The sentence expired. Try again with a new one.")

        transcript = await self.sarvam.speech_to_text(recording, language_code="en-IN", filename="response.wav")
        if self.classify_browser_response(transcript) == "denied":
            return self._result("cancelled", "Payment cancelled.", transcript, await self.cancel(payment_id))
        if not self.phrase_matches(transcript, code):
            return self._result("retry", "The words did not match the sentence. Try again.", transcript)
        try:
            score = await asyncio.to_thread(self.matcher.compare, payment["sender"], recording)
        except RecordingRejected as exc:
            return self._result("retry", str(exc), transcript)

        record = await self._decide(lambda: payments.record_voice(payment_id, score))
        if record["status"] == "pending_voice":
            left = self.settings.VOICE_MATCH_MAX_ATTEMPTS - record["voice_mismatches"]
            return self._result("mismatch", f"Voice did not match. Attempts left: {left}.", transcript)
        if record["status"] == "stopped":
            return self._result("stopped", "Voice did not match. The payment was stopped.", transcript, record)
        return self._result("approved", "Voice matched.", transcript, record)

    @staticmethod
    def _result(status: str, message: str, transcript: str = "", payment: dict | None = None) -> dict:
        """``payment`` is set once the payment is decided."""
        return {"status": status, "message": message, "transcript": transcript, "payment": payment}

    async def cancel(self, payment_id: str) -> dict:
        return await self._decide(lambda: (payments.cancel(payment_id), None))

    async def _decide(self, change) -> dict:
        """Save a decision in the worker thread, then tell the live feed if the payment is no longer waiting."""
        def run():
            record, alert = change()
            return record, None if record["status"] == "pending_voice" else self.simulator.finish_voice(record, alert)

        record, event = await asyncio.get_running_loop().run_in_executor(self.simulator._executor, run)
        if event:
            await self.simulator.broadcast(event)
        return record

    @staticmethod
    def phrase_matches(transcript: str, code: str) -> bool:
        words = re.sub(r"[^a-z0-9' ]", " ", transcript.lower().replace("\u2019", "'")).split()
        if "confirm" not in words or "code" not in words:
            return False
        if {"not", "don't", "dont", "cancel", "never"} & set(words):
            return False
        tail = words[len(words) - words[::-1].index("code"):]
        heard = "".join(SPOKEN_DIGITS.get(word, word if word.isdigit() else "") for word in tail)
        return heard == code

    @staticmethod
    def classify_browser_response(text: str) -> Literal["denied", "unclear"]:
        normalized = re.sub(r"[.,!?]", " ", text.lower())
        normalized = " ".join(normalized.split())
        if normalized in {
            "cancel", "no", "no cancel", "decline", "please cancel", "cancel payment",
            "cancel the payment", "cancel the transaction", "no please cancel",
        }:
            return "denied"
        return "unclear"
