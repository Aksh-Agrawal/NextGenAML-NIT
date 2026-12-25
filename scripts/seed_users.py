"""Create the bank admin and Aksh's customer login.

Run from the repository root:  python -m scripts.seed_users
Passwords are typed without being shown, or read from SEED_BANKADMIN_PASSWORD
and SEED_AKSH_PASSWORD. Running it again changes nothing.
"""

import getpass
import os

from sqlalchemy import select

from api import db, security
from api.config import settings
from api.models import Account, User
from api.speaker_verification import SpeakerVerifier
from simulator.seed_accounts import ensure_accounts


def has_voiceprint(account_id: str) -> bool:
    return SpeakerVerifier(settings).is_enrolled(account_id)


def ask_password(name: str) -> str:
    from_env = os.getenv(f"SEED_{name.upper()}_PASSWORD")
    if from_env:
        return from_env
    first = getpass.getpass(f"New password for {name}: ")
    if first != getpass.getpass("Type it again: "):
        raise ValueError("The two passwords were different. Nothing was created.")
    return first


def seed(read_password=ask_password) -> str:
    """Create whichever login is missing and return Aksh's customer ID."""
    db.migrate()
    with db.read() as session:
        admin = session.scalar(select(User).where(User.login_id == "bankadmin"))
        aksh = session.scalar(select(User).where(User.account_id == "AKSH"))
    # Ask before opening the write transaction, so typing never blocks the running app.
    admin_hash = None if admin else security.hash_password(read_password("bankadmin"))
    aksh_hash = None if aksh else security.hash_password(read_password("Aksh"))
    with db.write() as session:
        ensure_accounts(session)
        if admin_hash:
            session.add(User(role="bank_admin", login_id="bankadmin", password_hash=admin_hash))
            session.flush()
        if aksh_hash:
            aksh = User(role="customer", login_id=security.new_customer_id(session),
                        password_hash=aksh_hash, account_id="AKSH")
            session.add(aksh)
            if has_voiceprint("AKSH"):
                session.get(Account, "AKSH").kyc_status = "active"
    return aksh.login_id


if __name__ == "__main__":
    try:
        print(f"Bank admin username: bankadmin\nAksh's customer ID:  {seed()}")
    except ValueError as error:
        raise SystemExit(str(error)) from None
