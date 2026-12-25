"""Application configuration loaded from environment variables."""

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


class Settings:
    # Render sets RENDER itself, so a deployed app is never treated as local.
    IS_PRODUCTION: bool = os.getenv("APP_ENV", "") == "production" or "RENDER" in os.environ

    # --- Accounts, sessions and money ---
    DATABASE_PATH: Path = Path(os.getenv("DATABASE_PATH", str(BASE_DIR / "data" / "nextgen.db")))
    SESSION_HOURS: int = int(os.getenv("SESSION_HOURS", "8"))
    API_DOCS: bool = not IS_PRODUCTION and os.getenv("API_DOCS", "false").strip().lower() in (
        "1", "true", "yes", "on",
    )

    # --- Memgraph ---
    MEMGRAPH_HOST: str = os.getenv("MEMGRAPH_HOST", "127.0.0.1")
    MEMGRAPH_PORT: int = int(os.getenv("MEMGRAPH_PORT", "7687"))

    # --- FastAPI ---
    API_HOST: str = os.getenv("API_HOST", "0.0.0.0")
    API_PORT: int = int(os.getenv("API_PORT", "8089"))

    # --- GNN Model ---
    GNN_MODEL_TYPE: str = os.getenv("GNN_MODEL_TYPE", "graphsage")
    GNN_FRAUD_THRESHOLD: float = float(os.getenv("GNN_FRAUD_THRESHOLD", "0.75"))

    # --- Risk fusion ---
    USE_ADAPTIVE_FUSION: bool = os.getenv("USE_ADAPTIVE_FUSION", "true").strip().lower() in (
        "1", "true", "yes", "on",
    )
    CHECKPOINTS_DIR: Path = BASE_DIR / "ml" / "checkpoints"

    # --- Training ---
    BATCH_SIZE: int = int(os.getenv("BATCH_SIZE", "64"))
    NUM_EPOCHS: int = int(os.getenv("NUM_EPOCHS", "50"))
    LEARNING_RATE: float = float(os.getenv("LEARNING_RATE", "0.001"))

    # --- Paths ---
    DATA_DIR: Path = BASE_DIR / "data"
    TRANSACTION_CSV: Path = DATA_DIR / "uploaded_transactions.csv"
    UPLOADED_BEHAVIORAL_CSV: Path = DATA_DIR / "uploaded_behavioral_transactions.csv"
    SAVED_MODELS_DIR: Path = BASE_DIR / "saved_models"
    LOGS_DIR: Path = BASE_DIR / "logs"

    # --- Google Gemini ---
    GOOGLE_API_KEY: str = os.getenv("GOOGLE_API_KEY", "")
    GROK_API_KEY: str = os.getenv("GROK_API_KEY", "")
    VOICE_AUTH_LLM_PROVIDER: str = os.getenv("VOICE_AUTH_LLM_PROVIDER", "gemini")

    # --- Voice confirmation ---
    VOICE_AUTH_ENABLED: bool = os.getenv("VOICE_AUTH_ENABLED", "true").strip().lower() in (
        "1", "true", "yes", "on",
    )
    VOICE_AUTH_THRESHOLD: float = float(os.getenv("VOICE_AUTH_THRESHOLD", "60"))
    VOICE_AUTH_MANUAL_REVIEW_THRESHOLD: float = float(
        os.getenv("VOICE_AUTH_MANUAL_REVIEW_THRESHOLD", "80")
    )
    # Voice matching (CAM++ via sherpa-onnx). See scripts/setup_voice_match.py.
    VOICE_MATCH_MODEL_PATH: Path = Path(os.getenv(
        "VOICE_MATCH_MODEL_PATH",
        str(BASE_DIR / "models" / "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx"),
    ))
    VOICE_MATCH_THRESHOLD: float = float(os.getenv("VOICE_MATCH_THRESHOLD", "0.6"))
    VOICE_MATCH_MAX_ATTEMPTS: int = int(os.getenv("VOICE_MATCH_MAX_ATTEMPTS", "3"))
    VOICE_MATCH_CHALLENGE_SECONDS: int = int(os.getenv("VOICE_MATCH_CHALLENGE_SECONDS", "60"))
    VOICEPRINT_KEY: str = os.getenv("VOICEPRINT_KEY", "")
    VOICEPRINT_DB_PATH: Path = Path(os.getenv("VOICEPRINT_DB_PATH", str(DATA_DIR / "voiceprints.db")))
    SARVAM_API_KEY: str = os.getenv("SARVAM_API_KEY", "")
    SARVAM_TTS_MODEL: str = os.getenv("SARVAM_TTS_MODEL", "bulbul:v4-flash")
    if SARVAM_TTS_MODEL == "bulbul:v2":
        SARVAM_TTS_MODEL = "bulbul:v4-flash"
    SARVAM_TTS_SPEAKER: str = os.getenv("SARVAM_TTS_SPEAKER", "")
    SARVAM_STT_MODEL: str = os.getenv("SARVAM_STT_MODEL", "saaras:v4")

    # --- Transaction Simulator ---
    SIMULATOR_REPLAY_LEDGER: bool = os.getenv("SIMULATOR_REPLAY_LEDGER", "false").strip().lower() in (
        "1", "true", "yes", "on",
    )
    SIMULATOR_LEDGER_PATH: Path = BASE_DIR / "data" / "simulator_ledger.jsonl"
    SIMULATOR_ALERTS_PATH: Path = BASE_DIR / "data" / "simulator_alerts.jsonl"
    SIMULATOR_MAX_TPS: int = int(os.getenv("SIMULATOR_MAX_TPS", "100"))

    # --- CORS ---
    FRONTEND_ORIGINS: list[str] = [
        origin.strip()
        for origin in os.getenv(
            "FRONTEND_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000",
        ).split(",")
        if origin.strip()
    ]


settings = Settings()

# Ensure directories exist
settings.DATA_DIR.mkdir(exist_ok=True)
settings.SAVED_MODELS_DIR.mkdir(exist_ok=True)
settings.LOGS_DIR.mkdir(exist_ok=True)
settings.CHECKPOINTS_DIR.mkdir(exist_ok=True)
