"""What a customer may know about a payment. Built field by field, so new internal fields never leak."""

MESSAGES = {
    "success": "Payment complete.",
    "awaiting_voice": "Confirm this payment with your voice.",
    "under_review": "This payment is being reviewed by your bank.",
    "cancelled": "This payment was cancelled.",
    "failed": "This payment could not be completed.",
}
STATUS = {
    "success": "success",
    "pending_voice_confirmation": "awaiting_voice",
    "manual_review": "under_review",
    "withdrawn": "cancelled",
}


def customer_view(tx: dict, account_id: str, wallet) -> dict | None:
    """The payment as this customer sees it, or None when it is not theirs to see."""
    sent = tx["sender"] == account_id
    # A receiver hears about a payment only once the money has moved.
    if not sent and (tx["receiver"] != account_id or tx["status"] != "success"):
        return None
    other = wallet.get(tx["receiver"] if sent else tx["sender"])
    status = STATUS.get(tx["status"], "failed")
    message = MESSAGES[status]
    if (tx.get("failure_reason") or "").startswith("Insufficient balance"):
        message = "Your balance is too low for this payment."
    return {
        "transaction_id": tx["transaction_id"],
        "direction": "out" if sent else "in",
        "counterparty": {"name": other.name, "upi_id": other.upi_id} if other else None,
        "amount_paise": round(tx["amount"] * 100),
        "remark": tx["remark"],
        "timestamp": tx["timestamp"],
        "status": status,
        "message": message,
        "confirmation_id": tx.get("confirmation_id") if sent and status == "awaiting_voice" else None,
    }
