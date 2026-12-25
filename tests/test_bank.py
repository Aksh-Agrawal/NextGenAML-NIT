"""The bank console: reviews, customers, freezing, voice changes and the audit log. Voices and Sarvam are stand-ins."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from api import db
from api.models import Account, AuditLog, VoiceChange
from simulator import payments
from tests.conftest import PASSWORD, balance
from tests.test_payments import change, hold
from tests.test_voice_match import OWNER, STRANGER, enroll, matcher, pay, rahul, speak, tone, wav  # noqa: F401

NOTE = {"note": "Checked with the customer"}


def audit_rows(action):
    with db.read() as session:
        return [(row.actor, row.target, row.detail) for row in session.query(AuditLog).filter_by(action=action)]


def decide(client, payment_id, decision, body=NOTE):
    return client.post(f"/api/bank/reviews/{payment_id}/{decision}", json=body)


# ── Reviews ───────────────────────────────────────────
def test_risky_customer_payment_is_approved_by_the_bank(rahul, service, bank, monkeypatch):  # noqa: F811
    enroll(rahul)
    monkeypatch.setattr(service, "_evaluate_transaction_risk", lambda tx, scores: {
        "score": 95.0, "level": "critical", "flags": ["layering"], "reason": "High risk transaction"})
    hold("under_review", sender="NEHA")   # generated and older, but customers come first
    before = balance("RAHUL"), balance("PRIYA")
    payment_id = pay(rahul).json()["transaction_id"]
    assert decide(bank, payment_id, "approve").status_code == 409     # no voice yet, so nothing to approve
    speak(rahul, service, monkeypatch, payment_id, OWNER)

    waiting = bank.get("/api/bank/reviews").json()
    assert waiting["total"] == 2
    first = waiting["items"][0]
    assert (first["transaction_id"], first["sender_name"], first["receiver_name"]) == (payment_id, "Rahul", "Priya")
    assert first["voice_score"] > 0.9 and first["review"] is None

    with rahul.websocket_connect("/ws/live") as live:
        assert decide(bank, payment_id, "approve").json()["status"] == "success"
        assert live.receive_json()["payment"]["status"] == "success"
    assert (balance("RAHUL"), balance("PRIYA")) == (before[0] - 500_00, before[1] + 500_00)
    assert audit_rows("payment_approved") == [("bankadmin", payment_id, "")]
    decided = bank.get("/api/bank/reviews", params={"waiting": False}).json()
    assert decided["total"] == 1
    assert decided["items"][0]["review"]["note"] == NOTE["note"]
    # The note may explain a suspicion, so the customer never sees it.
    assert NOTE["note"] not in rahul.get("/api/customer/transactions").text


def test_rejecting_moves_nothing_and_stays_neutral(rahul, bank):  # noqa: F811
    change("RAHUL", kyc_status="active")
    payment_id = hold("under_review", simulated=False)
    before = balance("RAHUL"), balance("PRIYA")
    assert decide(bank, payment_id, "reject").json()["status"] == "rejected"
    assert decide(bank, payment_id, "approve").status_code == 409
    assert (balance("RAHUL"), balance("PRIYA")) == before
    assert audit_rows("payment_rejected") == [("bankadmin", payment_id, "")]
    shown = rahul.get(f"/api/customer/transactions/{payment_id}").json()
    assert (shown["status"], shown["message"]) == (
        "failed", "Your bank did not approve this payment. No money was sent. Contact your bank.")


def test_many_decisions_at_once_count_once():
    before = balance("RAHUL")
    payment_id = hold("under_review")

    def attempt(n):
        try:
            return payments.review(payment_id, "approve" if n % 2 else "reject", "Double click", "bankadmin")["status"]
        except payments.AlreadyDecided:
            return "refused"

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(attempt, range(8)))
    assert results.count("refused") == 7
    assert before - balance("RAHUL") == (500_00 if "success" in results else 0)
    assert len(audit_rows("payment_approved") + audit_rows("payment_rejected")) == 1


@pytest.mark.parametrize("values, reason", [({"frozen": True}, payments.FROZEN), ({"balance_paise": 1}, payments.NO_BALANCE)])
def test_approval_rechecks_the_payer(bank, values, reason):
    payment_id = hold("under_review")
    change("RAHUL", **values)
    before = balance("RAHUL"), balance("PRIYA")
    result = decide(bank, payment_id, "approve").json()
    assert (result["status"], result["failure_reason"]) == ("failed", reason)
    assert (balance("RAHUL"), balance("PRIYA")) == before
    assert audit_rows("payment_approved") == [("bankadmin", payment_id, f"No money moved: {reason}")]


@pytest.mark.parametrize("body", [{}, {"note": ""}, {"note": "        "}, {"note": "x" * 501}])
def test_a_note_is_required(bank, body):
    payment_id = hold("under_review")
    assert decide(bank, payment_id, "approve", body).status_code == 422
    assert payments.get(payment_id)["status"] == "under_review"


@pytest.mark.parametrize("status", ["pending_voice", "stopped"])
def test_the_bank_cannot_replace_the_voice_check(bank, status):
    change("RAHUL", kyc_status="active")
    payment_id = hold(status, simulated=False)
    assert payments.get(payment_id)["status"] == status
    before = balance("RAHUL")
    assert decide(bank, payment_id, "approve").status_code == 409
    assert balance("RAHUL") == before


# ── Customers and freezing ────────────────────────────
def test_customers_are_people_with_a_login(rahul, bank):  # noqa: F811
    enroll(rahul)
    pay(rahul)
    found = bank.get("/api/bank/customers").json()
    assert (found["total"], found["items"][0]["name"]) == (1, "Rahul")
    assert bank.get("/api/bank/customers", params={"search": "nobody"}).json()["total"] == 0
    detail = bank.get("/api/bank/customers/RAHUL").json()
    assert detail["kyc_status"] == "active" and detail["voice_enrolled_at"] and 0 <= detail["risk_score"] <= 100
    assert len(detail["payments"]) == 1
    assert not {"password_hash", "voiceprint", "secret"} & set(detail)
    assert bank.get("/api/bank/customers/PRIYA").status_code == 404
    assert bank.post("/api/bank/customers/PRIYA/freeze").status_code == 404


def test_a_frozen_customer_cannot_pay_until_unfrozen(rahul, service, bank, monkeypatch):  # noqa: F811
    enroll(rahul)
    waiting = pay(rahul).json()["transaction_id"]
    before = balance("RAHUL")
    assert bank.post("/api/bank/customers/RAHUL/freeze").json()["frozen"] is True
    bank.post("/api/bank/customers/RAHUL/freeze")                     # a double click is recorded once
    refused = pay(rahul)
    assert refused.status_code == 403 and "Contact your bank" in refused.json()["detail"]
    assert speak(rahul, service, monkeypatch, waiting, OWNER).json()["payment"]["status"] == "failed"
    assert balance("RAHUL") == before
    assert bank.post("/api/bank/customers/RAHUL/unfreeze").json()["frozen"] is False
    assert pay(rahul).status_code == 200
    assert audit_rows("account_frozen") == audit_rows("account_unfrozen") == [("bankadmin", "RAHUL", "")]


# ── Voice changes ─────────────────────────────────────
def ask(client, password=PASSWORD):
    return client.post("/api/customer/voice-change", json={"password": password})


def record(client, pitch=STRANGER, password=PASSWORD, seconds=60):
    return client.post("/api/customer/voice-change/recording", data={"consent": "true", "password": password},
                       files={"audio": ("new.wav", wav(tone(pitch, seconds)), "audio/wav")})


def answer(bank, decision):
    request, = bank.get("/api/bank/voice-changes").json()
    return bank.post(f"/api/bank/voice-changes/{request['id']}/{decision}")


def test_voice_change_needs_password_bank_and_password_again(rahul, service, bank, matcher, monkeypatch):  # noqa: F811
    enroll(rahul)
    waiting = pay(rahul).json()["transaction_id"]
    assert record(rahul).status_code == 409
    assert ask(rahul, "a wrong password").status_code == 403
    assert ask(rahul).json()["status"] == "requested"
    assert ask(rahul).status_code == 409
    assert record(rahul).status_code == 409                            # not approved yet
    assert answer(bank, "approve").status_code == 200
    assert bank.get("/api/bank/voice-changes").json() == []
    assert record(rahul, password="a wrong password").status_code == 403
    assert record(rahul, seconds=10).status_code == 422                # a bad recording keeps the approval
    assert matcher.compare("RAHUL", wav(tone(OWNER, 4))) > 0.9         # the old voice still works

    assert record(rahul).json()["status"] == "used"
    assert payments.get(waiting)["status"] == "cancelled"
    assert record(rahul, pitch=OWNER).status_code == 409               # one approval, one recording
    old, new = pay(rahul).json()["transaction_id"], pay(rahul).json()["transaction_id"]
    assert speak(rahul, service, monkeypatch, old, OWNER).json()["status"] == "mismatch"
    assert speak(rahul, service, monkeypatch, new, STRANGER).json()["status"] == "approved"
    assert audit_rows("voice_change_requested") == audit_rows("voice_changed") == [("NG-RAHUL", "RAHUL", "")]
    assert audit_rows("voice_change_approved") == [("bankadmin", "RAHUL", "")]


def test_two_recordings_at_once_use_one_approval(rahul, bank, matcher):  # noqa: F811
    enroll(rahul)
    ask(rahul)
    answer(bank, "approve")
    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(lambda _: record(rahul).status_code, range(2)))
    assert sorted(replies) == [200, 409]


def test_rejected_and_expired_changes_save_no_voice(rahul, bank, matcher):  # noqa: F811
    enroll(rahul)
    ask(rahul)
    answer(bank, "reject")
    assert record(rahul).status_code == 409
    assert ask(rahul).json()["status"] == "requested"                 # can ask again
    answer(bank, "approve")
    with db.write() as session:
        session.query(VoiceChange).filter_by(status="approved").update({"expires_at": 1})
    assert rahul.get("/api/customer/voice-change").json()["status"] == "expired"
    assert record(rahul).status_code == 409
    assert matcher.compare("RAHUL", wav(tone(OWNER, 4))) > 0.9
    assert ask(rahul).json()["status"] == "requested"


def test_a_frozen_customer_cannot_change_the_voice(rahul, bank, matcher):  # noqa: F811
    enroll(rahul)
    ask(rahul)
    answer(bank, "approve")
    bank.post("/api/bank/customers/RAHUL/freeze")
    assert record(rahul).status_code == 403
    assert matcher.compare("RAHUL", wav(tone(OWNER, 4))) > 0.9


# ── Audit log ─────────────────────────────────────────
def test_audit_log_lists_newest_first_and_holds_no_secrets(rahul, bank, browser):  # noqa: F811
    enroll(rahul)
    ask(rahul, "a wrong password")
    ask(rahul)
    answer(bank, "approve")
    browser().post("/api/auth/sign-in", json={"login_id": "bankadmin", "password": "guess-the-password"})
    browser().post("/api/auth/sign-in", json={"login_id": "bankadmin", "password": PASSWORD})
    log = bank.get("/api/bank/audit").json()
    assert [row["action"] for row in log["items"]] == [
        "sign_in", "sign_in_failed", "voice_change_approved", "voice_change_requested", "kyc_completed"]
    assert bank.get("/api/bank/audit", params={"search": "voice change"}).json()["total"] == 2
    assert bank.get("/api/bank/audit", params={"search": "RAHUL", "limit": 1}).json()["total"] == 3
    text = bank.get("/api/bank/audit").text
    assert PASSWORD not in text and "guess-the-password" not in text and "a wrong password" not in text
