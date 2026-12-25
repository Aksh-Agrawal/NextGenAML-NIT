import pytest

from api import db
from api.models import User
from simulator.seed_accounts import WalletStore


@pytest.fixture(name="w")
def wallet():
    return WalletStore()


@pytest.mark.parametrize("to, found", [
    ("priya@demo", "PRIYA"), ("PRIYA@Demo ", "PRIYA"), ("+91 98765 43211", "PRIYA"), ("09876543211", "PRIYA"),
    ("nobody@demo", None), ("9000000000", None), ("PRIYA", None),
])
def test_payee_is_found_by_upi_id_or_mobile(w, to, found):
    payee = w.find_payee(to)
    assert (payee.account_id if payee else None) == found


def test_generated_traffic_skips_accounts_with_a_login(w):
    assert len(w.demo_ids()) == 11
    with db.write() as session:
        session.add(User(role="customer", login_id="NG1", password_hash="x", account_id="AKSH"))
    assert "AKSH" not in w.demo_ids() and len(w.demo_ids()) == 10


def test_count_between_and_recent(w):
    assert w.count_between("RAHUL", "PRIYA") == 0
    w.record({"sender": "RAHUL", "receiver": "PRIYA", "amount": 100,
              "device_id": "D1", "ip": "1.1.1.1", "location": "Mumbai"})
    w.record({"sender": "RAHUL", "receiver": "PRIYA", "amount": 200,
              "device_id": "D2", "ip": "1.1.1.1", "location": "Mumbai"})
    assert w.count_between("RAHUL", "PRIYA") == 2
    assert len(w.recent_txns("RAHUL", 300)) == 2
    assert len(w.recent_txns("PRIYA", 300)) == 2


def test_shared_device_ip_detection(w):
    # record() logs both the sender and the receiver of every transfer
    w.record({"sender": "RAHUL", "receiver": "PRIYA", "amount": 100,
              "device_id": "D9", "ip": "1.1.1.1", "location": ""})
    w.record({"sender": "AKASH", "receiver": "NEHA", "amount": 100,
              "device_id": "D9", "ip": "1.1.1.1", "location": ""})
    w.record({"sender": "AMAN", "receiver": "RIYA", "amount": 100,
              "device_id": "D8", "ip": "1.1.1.2", "location": ""})
    assert w.distinct_accounts_for("device_id", "D9") == 4
    assert w.distinct_accounts_for("ip", "1.1.1.1") == 4
    assert w.distinct_accounts_for("device_id", "D8") == 2


def test_typical_locations(w):
    assert w.typical_locations("RAHUL") == set()
    w.record({"sender": "RAHUL", "receiver": "PRIYA", "amount": 100,
              "device_id": "", "ip": "", "location": "Pune"})
    w.record({"sender": "RAHUL", "receiver": "NEHA", "amount": 100,
              "device_id": "", "ip": "", "location": "Pune"})
    assert w.typical_locations("RAHUL") == {"Pune"}
