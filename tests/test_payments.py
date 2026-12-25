"""Settlement, idempotency, restart, locks and customer history. Voices and Sarvam are stand-ins."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from api import db
from api.config import settings
from api.models import Account, AuditLog, Transaction
from simulator import payment_queries, payments
from simulator.service import SimulatorService
from tests.conftest import balance
from tests.test_voice_match import OWNER, STRANGER, enroll, matcher, pay, rahul, speak  # noqa: F401

SAFE = {"risk_score": 5.0, "risk_level": "low", "flags": [], "reason": "Normal", "sender_risk": 1.0, "receiver_risk": 1.0}


def hold(status="pending_voice", sender="RAHUL", paise=500_00, **changes):
    details = {"sender": sender, "receiver": "PRIYA", "amount_paise": paise, "simulated": True, **SAFE, **changes}
    return payments.create(details, hold=status)[0]["transaction_id"]


def change(account_id, **values):
    with db.write() as session:
        for name, value in values.items():
            setattr(session.get(Account, account_id), name, value)


# ── Money moves once, or not at all ───────────────────
def test_many_voice_matches_at_once_move_money_once():
    before = balance("RAHUL"), balance("PRIYA")
    payment_id = hold()

    def confirm(_):
        try:
            return payments.record_voice(payment_id, 0.9)[0]["status"]
        except payments.NotWaiting:
            return "refused"

    with ThreadPoolExecutor(8) as pool:
        assert sorted(pool.map(confirm, range(8))) == ["refused"] * 7 + ["success"]
    assert (balance("RAHUL"), balance("PRIYA")) == (before[0] - 500_00, before[1] + 500_00)


def test_two_waiting_payments_cannot_spend_the_same_money():
    change("RAHUL", balance_paise=700_00)
    first, second = hold(), hold()
    with ThreadPoolExecutor(2) as pool:
        done = list(pool.map(lambda pid: payments.record_voice(pid, 0.9)[0], (first, second)))
    assert sorted(p["status"] for p in done) == ["failed", "success"]
    assert balance("RAHUL") == 200_00


def test_a_failed_save_moves_nothing(monkeypatch):
    before = balance("RAHUL"), balance("PRIYA")

    def broken():
        raise RuntimeError("disk full")

    monkeypatch.setattr(payments, "now", broken)   # runs after the debit and credit
    with pytest.raises(RuntimeError):
        payments.create({"sender": "RAHUL", "receiver": "PRIYA", "amount_paise": 1, "simulated": True, **SAFE})
    assert (balance("RAHUL"), balance("PRIYA")) == before
    assert payment_queries.bank_history()["total"] == 0


@pytest.mark.parametrize("values, reason, message", [
    ({"frozen": True}, payments.FROZEN, "paused"),
    ({"balance_paise": 499_99}, payments.NO_BALANCE, "balance is too low"),
])
def test_payer_is_checked_again_when_the_money_would_move(rahul, service, monkeypatch, values, reason, message):  # noqa: F811
    enroll(rahul)
    payment_id = pay(rahul).json()["transaction_id"]
    change("RAHUL", **values)
    before = balance("RAHUL"), balance("PRIYA")
    result = speak(rahul, service, monkeypatch, payment_id, OWNER).json()
    assert result["payment"]["status"] == "failed" and message in result["payment"]["message"]
    assert payments.get(payment_id)["failure_reason"] == reason
    assert (balance("RAHUL"), balance("PRIYA")) == before


def test_the_database_refuses_a_negative_balance():
    with pytest.raises(Exception, match="balance_not_negative"):
        change("RAHUL", balance_paise=-1)


# ── The same payment twice ────────────────────────────
def test_double_click_makes_one_payment(rahul):  # noqa: F811
    enroll(rahul)
    key = uuid4().hex
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(lambda _: pay(rahul, idempotency_key=key), range(4)))
    assert len({r.json()["transaction_id"] for r in replies}) == 1
    assert rahul.get("/api/customer/transactions").json()["total"] == 1
    changed = pay(rahul, idempotency_key=key, amount_paise=900_00)
    assert changed.status_code == 409


def test_a_key_is_required_and_belongs_to_one_customer(rahul, sign_in_as, matcher):  # noqa: F811
    assert rahul.post("/api/customer/payments", json={"to": "priya@demo", "amount_paise": 100}).status_code == 422
    enroll(rahul)
    neha = sign_in_as("NEHA", kyc_status="pending")
    enroll(neha)
    key = uuid4().hex
    assert pay(rahul, idempotency_key=key).json()["transaction_id"] != pay(neha, idempotency_key=key).json()["transaction_id"]


# ── Restart ───────────────────────────────────────────
def test_restart_keeps_balances_history_and_waiting_payments(rahul, service, matcher, monkeypatch):  # noqa: F811
    from api import main
    from api.voice_auth_service import VoiceAuthService
    from graph_db.manager import GraphManager

    enroll(rahul)
    done, waiting = pay(rahul).json()["transaction_id"], pay(rahul).json()["transaction_id"]
    speak(rahul, service, monkeypatch, done, OWNER)
    after_first = balance("RAHUL")

    db.engine().dispose()
    restarted = SimulatorService(GraphManager(), service.inference, service.risk_engine)
    voice = restarted.voice_auth_service = VoiceAuthService(settings, restarted, matcher)
    voice.sarvam.api_key = "test-key"
    monkeypatch.setattr(main, "simulator_service", restarted)
    monkeypatch.setattr(main, "voice_auth_service", voice)
    assert restarted.restore() == 1
    assert restarted.gm.G["RAHUL"]["PRIYA"]["total_amount"] == 500
    assert restarted.wallet.count_between("RAHUL", "PRIYA") == 1

    assert balance("RAHUL") == after_first
    assert rahul.get(f"/api/customer/transactions/{done}").json()["status"] == "success"
    assert speak(rahul, restarted, monkeypatch, waiting, OWNER).json()["payment"]["status"] == "success"
    assert balance("RAHUL") == after_first - 500_00


def test_upgrade_keeps_existing_accounts(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from api.config import BASE_DIR

    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "old.db")
    config = Config(str(BASE_DIR / "alembic.ini"))
    with db.engine().execution_options(immediate=True).begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "0001")
    with sqlite3.connect(tmp_path / "old.db") as old:
        old.execute("INSERT INTO accounts VALUES ('X','Asha','9811111111','asha@demo',12345,0.1,'','','active',0,'2026')")
        old.execute("INSERT INTO users VALUES (1,'customer','NG1','hash','X','2026')")
    old.close()
    db.migrate()
    with db.read() as session:
        asha = session.get(Account, "X")
        assert (asha.balance_paise, asha.voice_failures, asha.voice_locked_until) == (12345, 0, 0)
    db.engine().dispose()


# ── Waiting, expiry and the voice lock ────────────────
def test_waiting_payment_expires(rahul, service, monkeypatch):  # noqa: F811
    enroll(rahul)
    payment_id = pay(rahul).json()["transaction_id"]
    with db.write() as session:
        session.get(Transaction, payment_id).expires_at = 1
    assert rahul.post(f"/api/customer/payments/{payment_id}/challenge").status_code == 409
    with pytest.raises(payments.NotWaiting):
        payments.record_voice(payment_id, 0.9)
    shown = rahul.get(f"/api/customer/transactions/{payment_id}").json()
    assert shown["status"] == "failed" and "waited too long" in shown["message"]


def test_five_mismatches_across_payments_lock_voice_payments(rahul, service, monkeypatch):  # noqa: F811
    enroll(rahul)
    first, second, third = (pay(rahul).json()["transaction_id"] for _ in range(3))
    for payment_id in (first,) * 3 + (second,) * 2:
        speak(rahul, service, monkeypatch, payment_id, STRANGER)
    # Locked: no new sentence, no new payment, and even the right voice is refused.
    refused = rahul.post(f"/api/customer/payments/{third}/challenge")
    assert refused.status_code == 409 and "15 minutes" in refused.json()["detail"]
    assert pay(rahul).status_code == 403
    with pytest.raises(payments.VoiceLocked):
        payments.record_voice(third, 0.99)
    with db.read() as session:
        assert session.query(AuditLog).filter_by(action="voice_locked", target="RAHUL").count() == 1

    change("RAHUL", voice_locked_until=1)
    assert speak(rahul, service, monkeypatch, third, OWNER).json()["status"] == "approved"


def test_a_match_resets_the_mismatch_count(rahul, service, monkeypatch):  # noqa: F811
    enroll(rahul)
    ids = [pay(rahul).json()["transaction_id"] for _ in range(3)]
    for payment_id in ids[:2]:
        speak(rahul, service, monkeypatch, payment_id, STRANGER)
        speak(rahul, service, monkeypatch, payment_id, STRANGER)
        assert speak(rahul, service, monkeypatch, payment_id, OWNER).json()["status"] == "approved"
    assert speak(rahul, service, monkeypatch, ids[2], STRANGER).json()["status"] == "mismatch"
    assert rahul.post(f"/api/customer/payments/{ids[2]}/challenge").status_code == 200


# ── What each customer sees ───────────────────────────
def test_payment_reaches_both_people_and_nobody_else(rahul, service, sign_in_as, monkeypatch):  # noqa: F811
    enroll(rahul)
    priya, neha = sign_in_as("PRIYA"), sign_in_as("NEHA")
    payment_id = pay(rahul, remark="Dinner").json()["transaction_id"]
    path = f"/api/customer/transactions/{payment_id}"
    assert priya.get(path).status_code == 404          # still waiting for Rahul's voice
    speak(rahul, service, monkeypatch, payment_id, OWNER)

    out, into = rahul.get(path).json(), priya.get(path).json()
    assert (out["direction"], out["counterparty"]["name"]) == ("out", "Priya")
    assert (into["direction"], into["counterparty"]["name"], into["remark"]) == ("in", "Rahul", "Dinner")
    assert neha.get(path).status_code == 404
    assert neha.get("/api/customer/transactions").json()["total"] == 0

    mine, hers = rahul.get("/api/customer/summary").json(), priya.get("/api/customer/summary").json()
    assert (mine["balance_paise"], mine["month_out_paise"], mine["month_in_paise"]) == (74_500_00, 500_00, 0)
    assert (hers["balance_paise"], hers["month_in_paise"]) == (62_500_00, 500_00)
    assert mine["trend"][-1]["amount_paise"] == 500_00 and len(mine["trend"]) == 14
    assert mine["top_payees"] == [{"name": "Priya", "upi_id": "priya@demo", "amount_paise": 500_00}]
    assert mine["recent"][0]["transaction_id"] == payment_id
    assert rahul.get("/api/customer/payees").json() == [{"name": "Priya", "upi_id": "priya@demo"}]


def test_history_filters_and_pages(rahul):  # noqa: F811
    enroll(rahul)
    rent = pay(rahul, to="neha@demo", remark="Rent 100%").json()
    for _ in range(3):
        pay(rahul)
    rahul.post(f"/api/customer/payments/{rent['transaction_id']}/cancel")

    def total(**params):
        return rahul.get("/api/customer/transactions", params=params).json()["total"]

    today = rent["timestamp"][:10]
    assert (total(), total(search="neha"), total(search="100%"), total(search="%")) == (4, 1, 1, 1)
    assert (total(status="cancelled"), total(status="awaiting_voice"), total(direction="in")) == (1, 3, 0)
    assert (total(date_to="2020-01-01"), total(date_from="2020-01-01")) == (0, 4)
    page = rahul.get("/api/customer/transactions", params={"page": 2, "limit": 3}).json()
    assert len(page["items"]) == 1 and page["total"] == 4
    assert rahul.get("/api/customer/transactions", params={"status": "under suspicion"}).status_code == 422
    assert today


def test_speech_checks_are_limited(rahul, service, monkeypatch):  # noqa: F811
    enroll(rahul)
    payment_id = pay(rahul).json()["transaction_id"]
    codes = [speak(rahul, service, monkeypatch, payment_id, OWNER, words="hello").status_code for _ in range(61)]
    assert codes == [200] * 60 + [429]


def test_payee_lookup_shows_only_name_and_upi_id(rahul):  # noqa: F811
    def look(to):
        return rahul.post("/api/customer/payees/lookup", json={"to": to})

    assert look("+91 98765 43211").json() == {"name": "Priya", "upi_id": "priya@demo"}
    assert look("nobody@demo").status_code == 404
    assert look("rahul@demo").status_code == 400


def test_new_customers_can_be_paid_only_after_kyc(rahul, browser, service, monkeypatch):  # noqa: F811
    meera = browser()
    details = {"name": "Meera Shah", "mobile": "9812345678", "password": "a long password"}
    login_id = meera.post("/api/auth/signup", json=details).json()["login_id"]
    meera.post("/api/auth/sign-in", json={"login_id": login_id, "password": details["password"]})
    enroll(rahul)
    assert pay(rahul, to="9812345678").status_code == 404
    enroll(meera, pitch=STRANGER)
    payment_id = pay(rahul, to="9812345678").json()["transaction_id"]
    speak(rahul, service, monkeypatch, payment_id, OWNER)
    assert meera.get("/api/customer/summary").json()["balance_paise"] == 10_500_00


def test_generated_traffic_never_touches_a_customer(rahul, service):  # noqa: F811
    before = balance("RAHUL")
    for _ in range(3):
        service.process_transaction({"sender": "NEHA", "receiver": "PRIYA", "amount": 10})
    assert "RAHUL" not in service.wallet.demo_ids()
    # Traffic generated before the account had a login stays out of the customer's history.
    payments.create({"sender": "RAHUL", "receiver": "PRIYA", "amount_paise": 100, "simulated": True, **SAFE})
    summary = rahul.get("/api/customer/summary").json()
    assert summary["recent"] == [] and summary["month_out_paise"] == 0
    assert rahul.get("/api/customer/transactions").json()["total"] == 0
    assert rahul.get("/api/customer/payees").json() == []
    before = balance("RAHUL")
    assert balance("RAHUL") == before
    assert all(item["simulated"] for item in payment_queries.bank_history()["items"])
