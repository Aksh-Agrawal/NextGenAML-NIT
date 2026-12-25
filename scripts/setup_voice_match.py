"""Download the CAM++ speaker model and print the secrets voice matching needs.

Run once from the repository root:  python scripts/setup_voice_match.py
"""

import secrets
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from api.config import settings  # noqa: E402

# "recongition" is how the release tag is really spelled.
MODEL_URL = (
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/"
    "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx"
)


def main() -> None:
    path = Path(settings.VOICE_MATCH_MODEL_PATH)
    if path.is_file():
        print(f"Model already present: {path}")
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(".part")
        print("Downloading the voice model (about 30 MB) ...")
        urllib.request.urlretrieve(MODEL_URL, partial)
        partial.replace(path)
        print(f"Saved {path}")

    import sherpa_onnx
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(
        sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(path), num_threads=2)
    )
    print(f"Model loads correctly (voiceprint size {extractor.dim}).")

    from cryptography.fernet import Fernet
    lines = []
    if not settings.VOICEPRINT_KEY:
        lines.append(f"VOICEPRINT_KEY={Fernet.generate_key().decode()}")
    if settings.API_SECRET_TOKEN in {"", "changeme_in_production"}:
        lines.append(f"API_SECRET_TOKEN={secrets.token_urlsafe(24)}")
    if not settings.SARVAM_API_KEY:
        lines.append("SARVAM_API_KEY=<your Sarvam key>")
    if lines:
        print("\nAdd these lines to .env, then restart the API. Do not commit them:\n")
        print("\n".join(lines))
        print("\nKeep VOICEPRINT_KEY safe. Without it, everyone must enrol again.")


if __name__ == "__main__":
    main()
