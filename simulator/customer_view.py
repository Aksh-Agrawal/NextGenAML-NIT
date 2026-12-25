"""What a customer may know about a payment. Built field by field, so new internal fields never leak."""

from simulator.payments import FROZEN, NO_BALANCE

# Status in the database -> status and message for the customer.
STATUS = {
    "success": "success", "pending_voice": "awaiting_voice", "under_review": "under_review", "cancelled": "cancelled",
    "failed": "failed", "expired": "failed", "stopped": "failed", "rejected": "failed",
}
MESSAGES = {
    "success": "Payment complete.",
    "pending_voice": "Confirm this payment with your voice.",
    "under_review": "This payment is being reviewed by your bank.",
    "cancelled": "This payment was cancelled. No money was sent.",
    "failed": "This payment could not be completed. No money was sent.",
    "expired": "This payment waited too long for your voice. No money was sent.",
    "stopped": "Your voice did not match, so this payment was stopped. No money was sent.",
    "rejected": "Your bank did not approve this payment. No money was sent. Contact your bank.",
}


def customer_view(tx: dict, account_id: str, find_account) -> dict | None:
    """The payment as this customer sees it, or None when it is not theirs to see."""
    sent = tx["sender"] == account_id
    # A receiver hears about a payment only once the money has moved. Generated traffic is never shown.
    if tx["simulated"] or not sent and (tx["receiver"] != account_id or tx["status"] != "success"):
        return None
    other = find_account(tx["receiver"] if sent else tx["sender"])
    message = {
        NO_BALANCE: "Your balance is too low for this payment.",
        FROZEN: "Payments from this account are paused. Contact your bank.",
    }.get(tx["failure_reason"], MESSAGES[tx["status"]])
    return {
        "transaction_id": tx["transaction_id"],
        "direction": "out" if sent else "in",
        "counterparty": {"name": other.name, "upi_id": other.upi_id},
        "amount_paise": tx["amount_paise"],
        "remark": tx["remark"],
        "timestamp": tx["timestamp"],
        "status": STATUS[tx["status"]],
        "message": message,
    }
