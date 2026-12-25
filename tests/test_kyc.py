"""What voice KYC opens: a wallet and a UPI ID. Voices are synthetic and the model is a stand-in."""

import re
from concurrent.futures import ThreadPoolExecutor

import pytest

from api import db
from api.models import Account, AuditLog
from tests.test_voice_match import OWNER, STRANGER, enroll, matcher, tone, wav  # noqa: F401


@pytest.fixture()
def new_customer(app, service, matcher, browser):  # noqa: F811
    """Signs up through the real pages' API and returns (browser, customer ID)."""
    service.voice_auth_service.matcher = matcher

    def make(name="Meera Shah", mobile="9812345678"):
        client = browser()
        details = {"name": name, "mobile": mobile, "password": "a long password"}
        login_id = client.post("/api/auth/signup", json=details).json()["login_id"]
        client.post("/api/auth/sign-in", json={"login_id": login_id, "password": details["password"]})
        return client, login_id
    return make


def test_kyc_opens_one_wallet_and_upi_id(new_customer):
    client, login_id = new_customer()
    before = client.get("/api/auth/me").json()
    assert (before["kyc_status"], before["upi_id"], before["balance_paise"]) == ("pending", None, 0)
    assert client.post("/api/customer/payments", json={
        "to": "priya@demo", "amount_paise": 100, "idempotency_key": "k" * 16}).status_code == 403

    reply = enroll(client)
    assert reply.json()["kyc_status"] == "active"
    after = client.get("/api/auth/me").json()
    assert after["balance_paise"] == 10_000_00
    assert re.fullmatch(r"meera\d{4}@demo", after["upi_id"])
    # The UPI ID is shared with payers, so it must not give away the sign-in ID.
    assert login_id[2:] not in after["upi_id"]

    assert enroll(client).status_code == 409
    assert client.get("/api/auth/me").json() == after


def test_failed_kyc_gives_the_reason_opens_nothing_and_can_be_retried(new_customer):
    client, _ = new_customer()
    failed = enroll(client, seconds=20)
    assert failed.status_code == 422 and "20 seconds" in failed.json()["detail"]
    assert client.get("/api/auth/me").json()["balance_paise"] == 0
    assert enroll(client).status_code == 200


def test_two_recordings_at_once_keep_the_first_voice_and_open_one_wallet(new_customer, matcher):  # noqa: F811
    client, login_id = new_customer()
    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(lambda pitch: enroll(client, pitch=pitch), (OWNER, STRANGER)))
    assert sorted(r.status_code for r in replies) == [200, 409]
    winner = (OWNER, STRANGER)[[r.status_code for r in replies].index(200)]
    assert matcher.compare(login_id, wav(tone(winner, 4))) > 0.9
    assert client.get("/api/auth/me").json()["balance_paise"] == 10_000_00
    with db.read() as session:
        assert session.query(AuditLog).filter_by(action="kyc_completed").count() == 1


def test_same_first_name_gets_a_different_upi_id(new_customer, monkeypatch):
    first, second = new_customer()[0], new_customer(mobile="9812345679")[0]
    digits = iter([1234, 1234, 5678])
    monkeypatch.setattr("api.routers.customer.secrets.randbelow", lambda _: next(digits))
    enroll(first), enroll(second)
    assert first.get("/api/auth/me").json()["upi_id"] == "meera1234@demo"
    assert second.get("/api/auth/me").json()["upi_id"] == "meera5678@demo"


def test_name_without_latin_letters_still_gets_a_upi_id(new_customer):
    client, _ = new_customer(name="मीरा शाह")
    enroll(client)
    assert re.fullmatch(r"user\d{4}@demo", client.get("/api/auth/me").json()["upi_id"])


def test_existing_balance_and_upi_id_are_kept(app, service, matcher, sign_in_as):  # noqa: F811
    service.voice_auth_service.matcher = matcher
    aksh = sign_in_as("AKSH", kyc_status="pending")
    assert enroll(aksh).status_code == 200
    with db.read() as session:
        account = session.get(Account, "AKSH")
        assert (account.upi_id, account.balance_paise) == ("aksh@demo", 1_00_000_00)
