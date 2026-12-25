"""Serve the built app for the browser tests, with a throwaway database and data files."""

import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
data = Path(tempfile.mkdtemp(prefix="nextgen-e2e-"))
os.environ["DATABASE_PATH"] = str(data / "test.db")
os.environ["VOICEPRINT_DB_PATH"] = str(data / "voiceprints.db")

from api.config import settings  # noqa: E402

settings.SIMULATOR_LEDGER_PATH = data / "ledger.jsonl"
settings.SIMULATOR_ALERTS_PATH = data / "alerts.jsonl"

import uvicorn  # noqa: E402
from api.main import app  # noqa: E402
from scripts.seed_users import seed  # noqa: E402

seed()
uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
