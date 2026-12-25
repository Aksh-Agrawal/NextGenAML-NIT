import time

import pytest
from sqlalchemy import select

from api import db, security
from api.config import settings
from api.models import AuditLog, LoginSession, User
from conftest import PASSWORD


@pytest.fixture()
def rahul(sign_in_as):
    return sign_in_as("RAHUL")


def sign_in(client, login_id="NG-RAHUL", password=PASSWORD, **options):
    return client.post("/api/auth/sign-in", json={"login_id": login_id, "password": password}, **options)


def test_sign_in_sets_a_safe_cookie_and_stores_only_a_hash(rahul, browser):
    client = browser()
    reply = sign_in(client, " ng-rahul ")
    assert reply.status_code == 200
    assert reply.json() == {"role": "customer", "login_id": "NG-RAHUL", "name": "Rahul", "kyc_status": "active",
                            "upi_id": "rahul@demo", "balance_paise": 75_000_00}
    cookie = reply.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "secure" not in cookie
    token = client.cookies[security.COOKIE]
    with db.read() as session:
        assert token not in session.scalars(select(LoginSession.token_hash)).all()
    assert client.get("/api/auth/me").json()["login_id"] == "NG-RAHUL"


def test_cookie_is_secure_in_production(rahul, browser, monkeypatch):
    monkeypatch.setattr(settings, "IS_PRODUCTION", True)
    assert "secure" in sign_in(browser()).headers["set-cookie"].lower()


def test_unknown_id_and_wrong_password_look_the_same(rahul, browser):
    wrong, unknown = sign_in(browser(), password="not the password"), sign_in(browser(), "NG-NOBODY")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_repeated_failures_are_limited_even_with_the_right_password(rahul, browser):
    client = browser()
    assert [sign_in(client, password="wrong password").status_code for _ in range(6)] == [401] * 5 + [429]
    assert sign_in(client).status_code == 429


def test_successful_sign_ins_do_not_use_up_the_limit(rahul, browser):
    client = browser()
    assert {sign_in(client).status_code for _ in range(8)} == {200}


def test_one_address_cannot_try_many_ids(rahul, browser):
    client = browser()
    codes = [sign_in(client, f"NG-{n}").status_code for n in range(21)]
    assert codes == [401] * 20 + [429]


def test_sign_out_ends_the_session_on_the_server(rahul):
    token = rahul.cookies[security.COOKIE]
    assert rahul.post("/api/auth/sign-out").status_code == 200
    rahul.cookies.set(security.COOKIE, token)
    assert rahul.get("/api/auth/me").status_code == 401


def test_customer_id_can_be_typed_in_lowercase(rahul, browser):
    assert sign_in(browser(), "ng-rahul").status_code == 200


def test_answers_are_never_stored_by_the_browser(rahul, browser):
    # Otherwise the Back button shows private data after sign-out.
    for client in (rahul, browser()):
        assert client.get("/api/auth/me").headers["cache-control"] == "no-store"


def test_expired_session_is_refused(rahul):
    with db.write() as session:
        session.scalars(select(LoginSession)).one().expires_at = int(time.time()) - 1
    assert rahul.get("/api/auth/me").status_code == 401


def test_password_change_needs_the_old_one_and_ends_other_sessions(rahul, browser):
    other = browser()
    sign_in(other)
    change = lambda current, new: rahul.post("/api/auth/password", json={"current": current, "new": new})
    assert change("wrong password", "another password").status_code == 403
    assert change(PASSWORD, "short").status_code == 422
    assert change(PASSWORD, "another password").status_code == 200
    assert rahul.get("/api/auth/me").status_code == 200
    assert other.get("/api/auth/me").status_code == 401
    assert sign_in(browser()).status_code == 401
    assert sign_in(browser(), password="another password").status_code == 200


@pytest.mark.parametrize("origin", ["https://evil.example", "null", ""])
def test_requests_from_other_sites_are_refused(rahul, origin):
    reply = rahul.post("/api/auth/sign-out", headers={"origin": origin})
    assert reply.status_code == 403
    assert rahul.get("/api/auth/me").status_code == 200


def test_missing_origin_is_refused(rahul):
    del rahul.headers["origin"]
    assert rahul.post("/api/auth/sign-out").status_code == 403


def test_audit_records_sign_ins_without_secrets(rahul, browser):
    sign_in(browser(), password="wrong password")
    sign_in(browser(), "my-secret-typed-as-id")
    client = browser()
    sign_in(client)
    with db.read() as session:
        entries = [(a.actor, a.action) for a in session.scalars(select(AuditLog).order_by(AuditLog.id))]
        text = " ".join(f"{a.actor} {a.target} {a.detail}" for a in session.scalars(select(AuditLog)))
        secrets = [PASSWORD, "wrong password", "my-secret-typed-as-id", client.cookies[security.COOKIE],
                   session.scalars(select(User.password_hash)).first()]
    assert entries == [("NG-RAHUL", "sign_in_failed"), ("unknown", "sign_in_failed"), ("NG-RAHUL", "sign_in")]
    assert not [s for s in secrets if s in text]


def sign_up(client, **changes):
    return client.post("/api/auth/signup", json={
        "name": "Meera Shah", "mobile": "+91 98200 11223", "password": "a long password", **changes})


def test_signup_creates_a_customer_who_still_needs_kyc(browser):
    client = browser()
    reply = sign_up(client)
    assert reply.status_code == 201
    login_id = reply.json()["login_id"]
    assert security.COOKIE not in client.cookies
    profile = sign_in(client, login_id, "a long password").json()
    assert profile == {"role": "customer", "login_id": login_id, "name": "Meera Shah", "kyc_status": "pending",
                       "upi_id": None, "balance_paise": 0}
    with db.read() as session:
        account = session.scalar(select(User).where(User.login_id == login_id)).account
        assert (account.mobile, account.balance_paise, account.upi_id) == ("9820011223", 0, None)
    assert client.post("/api/customer/payments", json={"to": "priya@demo", "amount_paise": 100, "idempotency_key": "k" * 16}).status_code == 403


@pytest.mark.parametrize("changes", [
    {"name": " "}, {"name": "A\nB"}, {"name": "x" * 61}, {"mobile": "12345"}, {"mobile": "1234567890"},
    {"password": "short"}, {"role": "bank_admin"},
])
def test_signup_refuses_bad_details(browser, changes):
    assert sign_up(browser(), **changes).status_code == 422
    with db.read() as session:
        assert session.scalars(select(User)).all() == []


def test_one_account_per_mobile_number(browser):
    assert sign_up(browser()).status_code == 201
    assert sign_up(browser(), mobile="09820011223").status_code == 409


def test_signups_are_limited(browser):
    client = browser()
    codes = [sign_up(client, mobile=f"982001122{n}").status_code for n in range(6)]
    assert codes == [201] * 5 + [429]
