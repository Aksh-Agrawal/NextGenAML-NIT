import Link from "next/link";
import type { Payment } from "@/lib/api";
import { formatPaise } from "@/lib/utils";

const STATUS = {
  success: "Paid",
  awaiting_voice: "Needs your voice",
  under_review: "Being reviewed",
  cancelled: "Cancelled",
  failed: "Not sent",
} satisfies Record<Payment["status"], string>;

const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const moment = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

const statusText = ({ status, direction }: Payment) => (direction === "in" ? "Received" : STATUS[status]);
const signedAmount = ({ amount_paise, direction }: Payment) => `${direction === "in" ? "+" : "−"}${formatPaise(amount_paise)}`;

export function PaymentList({ payments }: { payments: Payment[] }) {
  return (
    <ul className="payment-list">
      {payments.map((payment) => (
        <li key={payment.transaction_id}>
          <Link href={`/app/transactions?id=${payment.transaction_id}`}>
            <span>{payment.counterparty.name}</span>
            <span className={payment.status === "success" ? `amount-${payment.direction}` : "amount-unsent"}>{signedAmount(payment)}</span>
            <small>{day.format(new Date(payment.timestamp))}</small>
            <small className={`status-${payment.status}`}>{statusText(payment)}</small>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The receipt, and the detail view of any payment. */
export function Receipt({ payment }: { payment: Payment }) {
  const incoming = payment.direction === "in";
  return (
    <section className="customer-panel receipt" aria-label="Payment details">
      <p role="status" className={`receipt-status status-${payment.status}`}>
        {incoming ? "Money received." : payment.message}
      </p>
      <strong>{formatPaise(payment.amount_paise)}</strong>
      <dl className="profile-list">
        <div><dt>{incoming ? "From" : "To"}</dt><dd>{payment.counterparty.name}</dd></div>
        <div><dt>UPI ID</dt><dd>{payment.counterparty.upi_id}</dd></div>
        {payment.remark && <div><dt>Note</dt><dd>{payment.remark}</dd></div>}
        <div><dt>Date</dt><dd>{moment.format(new Date(payment.timestamp))}</dd></div>
        <div><dt>Transaction ID</dt><dd>{payment.transaction_id}</dd></div>
      </dl>
      {payment.status === "awaiting_voice" && (
        <Link href={`/app/pay?id=${payment.transaction_id}`} className="customer-button">Confirm with my voice</Link>
      )}
    </section>
  );
}

export function LoadProblem({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <section className="customer-panel">
      <p role="alert" className="form-error">{error.message}</p>
      <button type="button" className="quiet-button" onClick={retry}>Try again</button>
    </section>
  );
}
