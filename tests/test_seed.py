import subprocess
import sys

import pytest
from sqlalchemy import select

from api import db, security
from api.models import Account, User
from scripts import seed_users

PASSWORDS = {"bankadmin": "bank password one", "Aksh": "aksh password two"}


def rows():
    with db.read() as session:
        return [(u.login_id, u.role, u.account_id, u.password_hash) for u in session.scalars(select(User).order_by(User.id))]


def test_seed_creates_exactly_two_logins(monkeypatch):
    monkeypatch.setattr(seed_users, "has_voiceprint", lambda account_id: True)
    customer_id = seed_users.seed(PASSWORDS.__getitem__)
    (admin, admin_role, admin_account, admin_hash), (login, role, account, _) = rows()
    assert (admin, admin_role, admin_account) == ("bankadmin", "bank_admin", None)
    assert (login, role, account) == (customer_id, "customer", "AKSH")
    assert security.passwords.verify(PASSWORDS["bankadmin"], admin_hash)
    with db.read() as session:
        aksh = session.get(Account, "AKSH")
        assert (aksh.balance_paise, aksh.kyc_status) == (1_00_000_00, "active")
        assert aksh.base_risk < 0.3


def test_seeding_again_changes_nothing(monkeypatch):
    monkeypatch.setattr(seed_users, "has_voiceprint", lambda account_id: False)
    first = seed_users.seed(PASSWORDS.__getitem__)
    before = rows()

    def no_prompt(name):
        raise AssertionError("asked for a password again")

    assert seed_users.seed(no_prompt) == first
    assert rows() == before


def test_aksh_needs_kyc_without_a_voiceprint(monkeypatch):
    monkeypatch.setattr(seed_users, "has_voiceprint", lambda account_id: False)
    seed_users.seed(PASSWORDS.__getitem__)
    with db.read() as session:
        assert session.get(Account, "AKSH").kyc_status == "pending"


def test_short_password_is_refused():
    with pytest.raises(ValueError, match="10"):
        seed_users.seed(lambda name: "short")
    assert rows() == []


def test_command_reads_passwords_from_the_environment_and_never_prints_them(tmp_path):
    import os
    env = {**os.environ, "DATABASE_PATH": str(tmp_path / "cli.db"), "VOICEPRINT_DB_PATH": str(tmp_path / "v.db"),
           "SEED_BANKADMIN_PASSWORD": "env bank password", "SEED_AKSH_PASSWORD": "env aksh password"}
    done = subprocess.run([sys.executable, "-m", "scripts.seed_users"], env=env, capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    assert "NG" in done.stdout
    assert "password" not in (done.stdout + done.stderr).replace("SEED_", "").lower()
