"""Database tables. Money is whole paise; expiry times are Unix seconds."""

from datetime import datetime, timezone

from sqlalchemy import CheckConstraint, ForeignKey, String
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
