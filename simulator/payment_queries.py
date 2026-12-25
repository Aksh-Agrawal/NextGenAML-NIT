"""Reading payments: for the bank, for one customer, and to rebuild the graph after a restart."""

from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import aliased

from api import db
from api.models import Account, Alert, Review, Transaction as T
from simulator.customer_view import STATUS, customer_view
from simulator.payments import alert_to_dict, to_dict

INDIA = timezone(timedelta(hours=5, minutes=30))
TREND_DAYS = 14


# ── Bank ──────────────────────────────────────────────
def bank_history(*, account=None, date_from=None, date_to=None, risk_level=None, sender=None, receiver=None,
                 min_amount=None, max_amount=None, page=1, limit=50) -> dict:
    conditions = [condition for value, condition in (
        (date_from, T.created_at >= (date_from or "")), (date_to, T.created_at <= (date_to or "")),
        (account, or_(T.sender == account, T.receiver == account)), (risk_level, T.risk_level == risk_level),
        (sender, T.sender.icontains(sender or "", autoescape=True)),
        (receiver, T.receiver.icontains(receiver or "", autoescape=True)),
        (min_amount, T.amount_paise >= (min_amount or 0) * 100), (max_amount, T.amount_paise <= (max_amount or 0) * 100),
    ) if value is not None and value != ""]
    with db.read() as session:
        found = db.page(session, select(T).where(*conditions).order_by(T.created_at.desc()), page, limit)
        found["items"] = [to_dict(row.Transaction) for row in found["items"]]
        return found


def reviews(*, waiting: bool, page: int, limit: int) -> dict:
    """Held payments: customers' first, then the oldest. Or the decided ones, newest first."""
    payer, payee = aliased(Account), aliased(Account)
    query = (select(T, payer.name, payee.name, Review)
             .join(payer, payer.account_id == T.sender).join(payee, payee.account_id == T.receiver)
             .outerjoin(Review))
    query = query.where(T.status == "under_review") if waiting else query.where(Review.decision.is_not(None))
    order = (T.simulated, T.created_at) if waiting else (Review.decided_at.desc(),)
    with db.read() as session:
        found = db.page(session, query.order_by(*order), page, limit)
        found["items"] = [{
            **to_dict(payment), "sender_name": sender, "receiver_name": receiver,
            "review": review and {"decision": review.decision, "note": review.note, "decided_by": review.decided_by,
                                  "decided_at": review.decided_at},
        } for payment, sender, receiver, review in found["items"]]
        return found


def alerts(limit: int) -> list[dict]:
    with db.read() as session:
        rows = session.execute(select(Alert, T).join(T).order_by(Alert.id.desc()).limit(limit)).all()
        return [alert_to_dict(alert, payment) for alert, payment in rows]


def waiting_for_voice() -> list[dict]:
    with db.read() as session:
        rows = session.execute(select(T, Account.name).join(Account, Account.account_id == T.sender)
                               .where(T.status == "pending_voice").order_by(T.created_at.desc())).all()
        return [{**to_dict(payment), "customer_name": name} for payment, name in rows]


def voice_stats() -> dict:
    with db.read() as session:
        counts = dict(session.execute(select(T.status, func.count()).where(~T.simulated).group_by(T.status)).all())
    return {
        "pending": counts.get("pending_voice", 0),
        "confirmed": counts.get("success", 0) + counts.get("under_review", 0) + counts.get("rejected", 0),
        "denied": counts.get("cancelled", 0) + counts.get("stopped", 0),
    }


def settled(limit: int) -> list[dict]:
    """The newest settled payments, oldest first."""
    with db.read() as session:
        rows = session.scalars(select(T).where(T.status == "success").order_by(T.settled_at.desc()).limit(limit)).all()
        return [to_dict(payment) for payment in reversed(rows)]


# ── One customer ──────────────────────────────────────
def _mine(account_id: str):
    """Payments this customer may see, with the other person. A receiver sees only settled ones, nobody generated ones."""
    other = case((T.sender == account_id, T.receiver), else_=T.sender)
    return (select(T, Account).join(Account, Account.account_id == other)
            .where(~T.simulated, or_(T.sender == account_id, (T.receiver == account_id) & (T.status == "success"))))


def _view(row, account_id: str) -> dict:
    payment, other = row
    return customer_view(to_dict(payment), account_id, lambda _: other)


def customer_payment(account_id: str, payment_id: str) -> dict | None:
    with db.read() as session:
        row = session.execute(_mine(account_id).where(T.transaction_id == payment_id)).first()
        return _view(row, account_id) if row else None


def _start_of(day: date) -> str:
    """Midnight in India, in the form the database stores."""
    return datetime.combine(day, time(), INDIA).astimezone(timezone.utc).isoformat()


def customer_history(account_id: str, *, search="", direction=None, status=None, date_from: date | None = None,
                     date_to: date | None = None, page=1, limit=20) -> dict:
    query = _mine(account_id)
    if search:
        query = query.where(or_(*(column.icontains(search, autoescape=True)
                                  for column in (Account.name, Account.upi_id, T.remark, T.transaction_id))))
    if direction:
        query = query.where((T.sender if direction == "out" else T.receiver) == account_id)
    if status:
        query = query.where(T.status.in_([stored for stored, shown in STATUS.items() if shown == status]))
    if date_from:
        query = query.where(T.created_at >= _start_of(date_from))
    if date_to:
        query = query.where(T.created_at < _start_of(date_to + timedelta(days=1)))
    with db.read() as session:
        found = db.page(session, query.order_by(T.created_at.desc()), page, limit)
        found["items"] = [_view(row, account_id) for row in found["items"]]
        return found


def recent_payees(account_id: str, limit: int = 6) -> list[dict]:
    with db.read() as session:
        rows = session.execute(select(Account.name, Account.upi_id).join(T, T.receiver == Account.account_id)
                               .where(T.sender == account_id, T.status == "success", ~T.simulated)
                               .group_by(Account.account_id).order_by(func.max(T.settled_at).desc()).limit(limit)).all()
        return [{"name": name, "upi_id": upi_id} for name, upi_id in rows]


def customer_summary(account_id: str) -> dict:
    today = datetime.now(INDIA).date()
    first_day = today - timedelta(days=TREND_DAYS - 1)
    this_month = (T.status == "success", ~T.simulated, T.settled_at >= _start_of(today.replace(day=1)))
    spent = func.sum(T.amount_paise)
    with db.read() as session:
        day = func.date(T.settled_at, "+330 minutes")
        by_day = dict(session.execute(select(day, spent).where(
            T.sender == account_id, T.status == "success", ~T.simulated, T.settled_at >= _start_of(first_day)).group_by(day)).all())
        top = session.execute(select(Account.name, Account.upi_id, spent).join(T, T.receiver == Account.account_id)
                              .where(T.sender == account_id, *this_month)
                              .group_by(Account.account_id).order_by(spent.desc()).limit(4)).all()
        account = session.get(Account, account_id)
        return {
            "balance_paise": account.balance_paise, "upi_id": account.upi_id,
            "month_out_paise": session.scalar(select(spent).where(T.sender == account_id, *this_month)) or 0,
            "month_in_paise": session.scalar(select(spent).where(T.receiver == account_id, *this_month)) or 0,
            "trend": [{"date": str(d), "amount_paise": by_day.get(str(d), 0)}
                      for d in (first_day + timedelta(days=n) for n in range(TREND_DAYS))],
            "top_payees": [{"name": name, "upi_id": upi_id, "amount_paise": amount} for name, upi_id, amount in top],
            "recent": [_view(row, account_id) for row in db.page(session, _mine(account_id).order_by(T.created_at.desc()), 1, 5)["items"]],
        }
