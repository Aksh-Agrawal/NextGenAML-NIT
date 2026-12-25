import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from fastapi.testclient import TestClient

from api import db, security
from api.config import settings
from api.models import Account, User
from graph_db.manager import GraphManager
from ml.inference import InferenceEngine
from ml.risk_engine import RiskEngine
from simulator.alert_registry import AlertRegistry
from simulator.ledger import JsonlLedger
from simulator.seed_accounts import ensure_accounts
from simulator.service import SimulatorService

PASSWORD = "correct horse battery"


@pytest.fixture(scope="session")
def migrated_db(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "template.db"
    original, settings.DATABASE_PATH = settings.DATABASE_PATH, path
    db.migrate()
    with db.write() as session:
        ensure_accounts(session)
    db.engine().dispose()
    settings.DATABASE_PATH = original
    return path


@pytest.fixture(autouse=True)
def database(migrated_db, tmp_path, monkeypatch):
    """Every test gets its own database and never touches the real data folder."""
    path = tmp_path / "test.db"
    shutil.copy(migrated_db, path)
    monkeypatch.setattr(settings, "DATABASE_PATH", path)
    yield path
    db.engine().dispose()


@pytest.fixture(scope="session")
def graph_manager():
    gm = GraphManager()
    gm.load_from_csv(str(Path(__file__).resolve().parent.parent / "transaction.csv"))
    return gm


@pytest.fixture(scope="session")
def inference(graph_manager):
    ie = InferenceEngine(graph_manager)
    ie.initialize()
    return ie


@pytest.fixture(scope="session")
def risk_engine(graph_manager, inference):
    re = RiskEngine(graph_manager, inference)
    re.compute_patterns()
    return re


@pytest.fixture()
def service(graph_manager, inference, risk_engine, tmp_path):
    svc = SimulatorService(graph_manager, inference, risk_engine)
    # Isolate ledger + alert persistence from the repo's real data files.
    svc.ledger = JsonlLedger(tmp_path / "ledger.jsonl")
    svc.alert_registry = AlertRegistry(JsonlLedger(tmp_path / "alerts.jsonl"))
    return svc


@pytest.fixture()
def app(service, monkeypatch):
    """The real application, with the simulator swapped for an isolated one."""
    from api import main
    from api.voice_auth_service import VoiceAuthService

    voice = VoiceAuthService(settings, service)
    service.voice_auth_service = voice
    monkeypatch.setattr(main, "simulator_service", service)
    monkeypatch.setattr(main, "voice_auth_service", voice)
    # Without the context manager the lifespan (data load + model training) is skipped.
    return main.app


@pytest.fixture(scope="session")
def password_hash():
    return security.passwords.hash(PASSWORD)


@pytest.fixture()
def browser(app):
    """A signed-out browser on the app's own address."""
    return lambda: TestClient(app, headers={"origin": "http://testserver"})


@pytest.fixture()
def sign_in_as(browser, password_hash):
    """A signed-in browser: sign_in_as("bankadmin") or sign_in_as("RAHUL")."""
    def make(name, kyc_status="active"):
        customer = name != "bankadmin"
        with db.write() as session:
            user = User(
                role="customer" if customer else "bank_admin", login_id=f"NG-{name}" if customer else name,
                password_hash=password_hash, account_id=name if customer else None,
            )
            session.add(user)
            if customer:
                session.get(Account, name).kyc_status = kyc_status
            session.flush()
            token = security.create_session(session, user.id)
        client = browser()
        client.cookies.set(security.COOKIE, token)
        return client
    return make


@pytest.fixture()
def bank(sign_in_as):
    return sign_in_as("bankadmin")
