"""The built-in demo accounts, account lookups, and the recent activity used as risk signals."""

from __future__ import annotations
import re
import threading
import time
from collections import defaultdict
from dataclasses import dataclass

from sqlalchemy import select

from api import db
from api.models import Account, User

# (account_id, name, mobile, upi_id, balance, base_risk)
SEED_ACCOUNTS_DATA = [
    ("RAHUL", "Rahul", "9876543210", "rahul@demo", 75_000, 0.15),
    ("PRIYA", "Priya", "9876543211", "priya@demo", 62_000, 0.12),
    ("AKASH", "Akash", "9876543212", "akash@demo", 120_000, 0.20),
    ("NEHA", "Neha", "9876543213", "neha@demo", 48_500, 0.10),
    ("AMAN", "Aman", "9876543214", "aman@demo", 90_000, 0.25),
    ("RIYA", "Riya", "9876543215", "riya@demo", 33_000, 0.10),
    ("VIKAS", "Vikas", "9876543216", "vikas@demo", 150_000_000, 0.76),
    ("SONIA", "Sonia", "9876543217", "sonia@demo", 56_750, 0.15),
    ("JAY", "Jay", "9876543218", "jay@demo", 110_000_000_000, 0.78),
    ("AKSH", "Aksh", "7647988651", "aksh@demo", 100_000, 0.15),
    ("PRATYUSH", "Pratyush", "9876543220", "pratyush@demo", 95_000, 0.14),
]

CITIES = ["Mumbai", "Delhi", "Bengaluru", "Pune", "Hyderabad", "Chennai"]


def normalize_mobile(value: str) -> str:
    """Ten digits, whether typed with +91, a leading zero, spaces or dashes."""
    digits = re.sub(r"\D", "", value)
    return re.sub(r"^(91|0)(?=\d{10}$)", "", digits)


def ensure_accounts(session) -> None:
    """Add any built-in account that is missing. Existing ones are never changed."""
    for acc in build_seed_accounts():
        if session.get(Account, acc.account_id) is None:
            session.add(Account(
                account_id=acc.account_id, name=acc.name, mobile=acc.mobile, upi_id=acc.upi_id,
                balance_paise=acc.balance * 100, base_risk=acc.base_risk, city=acc.city, avatar_color=acc.avatar_color,
            ))


@dataclass
class UPIAccount:
    """Static metadata for a dummy UPI user."""

    account_id: str
    name: str
    mobile: str
    upi_id: str
    balance: float
    base_risk: float
    city: str = "Mumbai"
    avatar_color: str = "#00e5ff"


def build_seed_accounts() -> list[UPIAccount]:
    """Create the seed account objects with deterministic avatar colors."""
    accounts = []
    palette = ["#00e5ff", "#8b5cf6", "#22c55e", "#ffaa00",
               "#ff3d71", "#4d8eff", "#14b8a6", "#f472b6",
               "#38bdf8", "#a3e635", "#fb7185"]
    for i, (acc_id, name, mobile, upi_id, balance, risk) in enumerate(SEED_ACCOUNTS_DATA):
        accounts.append(
            UPIAccount(
                account_id=acc_id,
                name=name,
                mobile=mobile,
                upi_id=upi_id,
                balance=balance,
                base_risk=risk,
                city=CITIES[i % len(CITIES)],
                avatar_color=palette[i % len(palette)],
            )
        )
    return accounts


class WalletStore:
    """Finds accounts in the database, and remembers recent payments in memory for the
    risk signals (repeated receiver, fan-in/out, layering, shared device/IP, geo anomaly)."""

    def __init__(self):
        self._history: dict[str, list[dict]] = defaultdict(list)
        self._lock = threading.Lock()

    # ── Accounts ───────────────────────────────────────
    def get(self, account_id: str) -> Account | None:
        with db.read() as session:
            return session.get(Account, account_id)

    def find_payee(self, to: str) -> Account | None:
        """By UPI ID or mobile number. People without a UPI ID have no wallet to receive money yet."""
        key = Account.upi_id == to.strip() if "@" in to else Account.mobile == normalize_mobile(to)
        with db.read() as session:
            return session.scalar(select(Account).where(key, Account.upi_id.is_not(None)))

    def demo_ids(self) -> list[str]:
        """Built-in accounts nobody signs in to. Generated traffic may only use these."""
        with db.read() as session:
            people = set(session.scalars(select(User.account_id)))
        return [row[0] for row in SEED_ACCOUNTS_DATA if row[0] not in people]

    def list_accounts(self) -> list[dict]:
        with db.read() as session:
            return [{
                "account_id": acc.account_id, "name": acc.name, "mobile": acc.mobile, "upi_id": acc.upi_id,
                "balance": acc.balance_paise / 100, "risk_score": round(acc.base_risk * 100, 1),
                "channel": "UPI", "city": acc.city, "avatar_color": acc.avatar_color,
            } for acc in session.scalars(select(Account).order_by(Account.name))]

    # ── History (for risk signals) ──────────────────────
    def record(self, tx: dict, at: float | None = None) -> None:
        """Record a settled transaction in the per-account history."""
        now = time.time() if at is None else at
        sender = str(tx["sender"]).upper()
        receiver = str(tx["receiver"]).upper()
        amount = float(tx["amount"])
        with self._lock:
            for acc, peer, direction in (
                (sender, receiver, "out"),
                (receiver, sender, "in"),
            ):
                hist = self._history[acc]
                hist.append({
                    "peer": peer,
                    "direction": direction,
                    "amount": amount,
                    "ts": now,
                    "device_id": tx.get("device_id", ""),
                    "ip": tx.get("ip", ""),
                    "location": tx.get("location", ""),
                })
                if len(hist) > 2000:
                    del hist[: len(hist) - 2000]

    def count_between(self, sender: str, receiver: str, window_seconds: float | None = None) -> int:
        """Count settled transfers sender -> receiver, optionally in a window."""
        sender = str(sender).upper()
        receiver = str(receiver).upper()
        with self._lock:
            entries = [
                e for e in self._history.get(sender, [])
                if e["peer"] == receiver and e["direction"] == "out"
            ]
        if window_seconds is not None:
            cutoff = time.time() - window_seconds
            entries = [e for e in entries if e["ts"] >= cutoff]
        return len(entries)

    def recent_txns(self, account_id: str, window_seconds: float) -> list[dict]:
        """All history entries for an account within a time window."""
        acc = str(account_id).upper()
        cutoff = time.time() - window_seconds
        with self._lock:
            return [e for e in self._history.get(acc, []) if e["ts"] >= cutoff]

    def distinct_accounts_for(self, key: str, value: str) -> int:
        """Count distinct accounts that ever used the same device_id / ip."""
        if not value:
            return 0
        with self._lock:
            accounts = set()
            for acc, hist in self._history.items():
                if any(e.get(key) == value for e in hist):
                    accounts.add(acc)
            return len(accounts)

    def typical_locations(self, account_id: str) -> set[str]:
        """Recent locations an account has transacted from."""
        acc = str(account_id).upper()
        with self._lock:
            recent = [e.get("location") for e in self._history.get(acc, [])[-5:] if e.get("location")]
        return set(recent)
