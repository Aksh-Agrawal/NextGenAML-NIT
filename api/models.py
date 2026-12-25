"""Database tables. Money is whole paise; expiry times are Unix seconds."""

from datetime import datetime, timezone

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Index, String, UniqueConstraint, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Base(DeclarativeBase):
    pass


class Account(Base):
    """A customer or demo payee, together with their wallet."""
    __tablename__ = "accounts"
    __table_args__ = (
        CheckConstraint("balance_paise >= 0", name="balance_not_negative"),
        CheckConstraint("kyc_status IN ('pending', 'active')", name="kyc_status_known"),
    )

    account_id: Mapped[str] = mapped_column(primary_key=True)
    name: Mapped[str]
    mobile: Mapped[str] = mapped_column(unique=True)
    upi_id: Mapped[str | None] = mapped_column(String(collation="NOCASE"), unique=True)
    balance_paise: Mapped[int] = mapped_column(default=0)
    base_risk: Mapped[float]
    city: Mapped[str] = mapped_column(default="")
    avatar_color: Mapped[str] = mapped_column(default="")
    kyc_status: Mapped[str] = mapped_column(default="pending")
    frozen: Mapped[bool] = mapped_column(default=False)
    voice_failures: Mapped[int] = mapped_column(default=0, server_default="0")      # in a row, across payments
    voice_locked_until: Mapped[int] = mapped_column(default=0, server_default="0")
    created_at: Mapped[str] = mapped_column(default=now)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "(role = 'customer' AND account_id IS NOT NULL) OR (role = 'bank_admin' AND account_id IS NULL)",
            name="only_customers_have_accounts",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    role: Mapped[str]
    login_id: Mapped[str] = mapped_column(String(collation="NOCASE"), unique=True)
    password_hash: Mapped[str]
    account_id: Mapped[str | None] = mapped_column(ForeignKey("accounts.account_id"), unique=True)
    created_at: Mapped[str] = mapped_column(default=now)
    account: Mapped[Account | None] = relationship(lazy="joined")


class LoginSession(Base):
    __tablename__ = "sessions"

    token_hash: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[int] = mapped_column(index=True)
    user: Mapped[User] = relationship(lazy="joined")


class Transaction(Base):
    """One payment. A held payment is a row whose status is still waiting."""
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="amount_positive"),
        CheckConstraint("sender != receiver", name="two_accounts"),
        CheckConstraint(
            "status IN ('pending_voice', 'under_review', 'success', 'failed', 'cancelled', 'expired', 'stopped', 'rejected')",
            name="status_known",
        ),
        UniqueConstraint("sender", "idempotency_key"),
        Index("ix_transactions_sender_created_at", "sender", "created_at"),
        Index("ix_transactions_receiver_created_at", "receiver", "created_at"),
        Index("ix_transactions_status_expires_at", "status", "expires_at"),
    )

    transaction_id: Mapped[str] = mapped_column(primary_key=True)
    sender: Mapped[str] = mapped_column(ForeignKey("accounts.account_id"))
    receiver: Mapped[str] = mapped_column(ForeignKey("accounts.account_id"))
    amount_paise: Mapped[int]
    remark: Mapped[str] = mapped_column(default="")
    status: Mapped[str]
    failure_reason: Mapped[str | None]                       # for the bank; customers get neutral wording
    simulated: Mapped[bool]
    idempotency_key: Mapped[str | None]
    created_at: Mapped[str] = mapped_column(default=now, index=True)
    settled_at: Mapped[str | None]
    expires_at: Mapped[int | None]

    device_id: Mapped[str] = mapped_column(default="")
    ip: Mapped[str] = mapped_column(default="")
    location: Mapped[str] = mapped_column(default="")
    risk_score: Mapped[float]
    risk_level: Mapped[str]
    flags: Mapped[list] = mapped_column(JSON)
    reason: Mapped[str]
    sender_risk: Mapped[float]
    receiver_risk: Mapped[float]

    challenge: Mapped[str | None]                            # the one-time code, removed when used
    challenge_expires_at: Mapped[int | None]
    voice_mismatches: Mapped[int] = mapped_column(default=0)
    voice_score: Mapped[float | None]


class Alert(Base):
    """Bank only."""
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(primary_key=True)
    transaction_id: Mapped[str] = mapped_column(ForeignKey("transactions.transaction_id"), index=True)
    severity: Mapped[str]
    reason: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=now)


class Review(Base):
    """The bank's decision on a held payment. The primary key allows only one."""
    __tablename__ = "reviews"
    __table_args__ = (CheckConstraint("decision IN ('approve', 'reject')", name="decision_known"),)

    transaction_id: Mapped[str] = mapped_column(ForeignKey("transactions.transaction_id"), primary_key=True)
    decision: Mapped[str]
    note: Mapped[str]
    decided_by: Mapped[str]
    decided_at: Mapped[str] = mapped_column(default=now, index=True)


class VoiceChange(Base):
    """A customer's request to replace their voice."""
    __tablename__ = "voice_changes"
    __table_args__ = (
        CheckConstraint("status IN ('requested', 'approved', 'rejected', 'used', 'expired')", name="status_known"),
        Index("one_open_voice_change", "account_id", unique=True,
              sqlite_where=text("status IN ('requested', 'approved')")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.account_id"), index=True)
    status: Mapped[str] = mapped_column(default="requested")
    requested_at: Mapped[str] = mapped_column(default=now)
    decided_by: Mapped[str | None]
    expires_at: Mapped[int | None]                           # set on approval


class Report(Base):
    """A SAR draft that a bank admin generated."""
    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[str]
    risk_score: Mapped[float]
    report_text: Mapped[str]
    created_by: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=now)


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[str] = mapped_column(default=now, index=True)
    actor: Mapped[str]
    action: Mapped[str]
    target: Mapped[str] = mapped_column(default="")
    detail: Mapped[str] = mapped_column(default="")


class RateHit(Base):
    __tablename__ = "rate_hits"

    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(index=True)
    at: Mapped[int]
