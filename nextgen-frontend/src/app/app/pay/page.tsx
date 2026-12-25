"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { refreshPayments } from "@/components/customer/PaymentUpdates";
import { LoadProblem, Receipt } from "@/components/customer/PaymentViews";
import { VoiceConfirmation } from "@/components/customer/VoiceConfirmation";
import { useProfile } from "@/components/SessionGuard";
import { api, type Payee, type Payment } from "@/lib/api";
import { formatPaise, parseRupees } from "@/lib/utils";

export default function PayPage() {
  return <Suspense><Pay /></Suspense>;
}

function Pay() {
  const id = useSearchParams()?.get("id") ?? null;
  const { data: profile } = useProfile();
  if (!profile) return null;
  if (profile.kyc_status !== "active") {
    return (
      <>
        <h1>Send money</h1>
        <section className="customer-panel">
          <p>Set up your voice first. You use it to confirm every payment.</p>
          <Link href="/app/kyc" className="customer-button">Set up my voice</Link>
        </section>
      </>
    );
  }
  return id ? <Confirm key={id} id={id} /> : <NewPayment />;
}

/** The payment's own address, so a reload in the middle comes back to the same payment. */
function Confirm({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["transactions", id];
  const { data: payment, error, refetch } = useQuery({ queryKey, queryFn: () => api.transaction(id) });

  const show = (decided: Payment) => {
    queryClient.setQueryData(queryKey, decided);
    void refreshPayments(queryClient);
  };

  if (!payment) {
    return error ? <LoadProblem error={error} retry={() => void refetch()} /> : <p role="status">Loading the payment…</p>;
  }
  if (payment.status === "awaiting_voice") {
    return (
      <>
        <h1>Confirm with your voice</h1>
        <VoiceConfirmation payment={payment} onDecided={show} onProblem={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <h1>{payment.status === "success" ? "Receipt" : "Payment details"}</h1>
      <Receipt payment={payment} />
      <Link href="/app/pay" className="customer-button">Send another payment</Link>
      <Link href="/app">Back to home</Link>
    </>
  );
}

interface Draft { amount_paise: number; remark: string; idempotency_key: string }

function NewPayment() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: account } = useQuery({ queryKey: ["summary"], queryFn: api.summary });
  const { data: recent = [] } = useQuery({ queryKey: ["payees"], queryFn: api.recentPayees });
  const [payee, setPayee] = useState<Payee | null>(null);
  const [amount, setAmount] = useState("");
  const [remark, setRemark] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
      return;
    }
    setBusy(false);
  };

  const find = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const to = String(new FormData(event.currentTarget).get("to")).trim();
    void run(async () => setPayee(await api.findPayee(to)));
  };

  const review = (event: FormEvent) => {
    event.preventDefault();
    const amount_paise = parseRupees(amount);
    if (amount_paise === null) return setError("Enter an amount in rupees, for example 250 or 99.50.");
    if (account && amount_paise > account.balance_paise) {
      return setError(`Your balance is ${formatPaise(account.balance_paise)}. Enter a smaller amount.`);
    }
    setError("");
    // One key for each reviewed payment, so pressing Pay again cannot send it twice.
    setDraft({ amount_paise, remark: remark.trim(), idempotency_key: crypto.randomUUID() });
  };

  const send = () => void run(async () => {
    if (!payee || !draft) return;
    const payment = await api.pay({ to: payee.upi_id, ...draft });
    queryClient.setQueryData(["transactions", payment.transaction_id], payment);
    void refreshPayments(queryClient);
    router.push(`/app/pay?id=${payment.transaction_id}`);
  });

  const problem = error && <p role="alert" className="form-error">{error}</p>;

  if (!payee) {
    return (
      <>
        <h1>Send money</h1>
        <section className="customer-panel">
          <form className="account-form" onSubmit={find}>
            <label>
              UPI ID or mobile number
              <input name="to" required minLength={3} maxLength={80} autoComplete="off" autoCapitalize="none"
                spellCheck={false} placeholder="name@demo" />
            </label>
            {problem}
            <button type="submit" disabled={busy}>{busy ? "Finding…" : "Continue"}</button>
          </form>
        </section>
        {recent.length > 0 && (
          <section className="customer-panel">
            <h2>People you paid</h2>
            <ul className="payee-list">
              {recent.map((person) => (
                <li key={person.upi_id}>
                  <button type="button" onClick={() => { setError(""); setPayee(person); }}>
                    {person.name}<small>{person.upi_id}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  }

  if (!draft) {
    return (
      <>
        <h1>Pay {payee.name}</h1>
        <section className="customer-panel">
          <p>{payee.upi_id}</p>
          <form className="account-form" onSubmit={review}>
            <label>
              Amount in rupees
              <input className="amount-input" inputMode="decimal" autoComplete="off" required autoFocus maxLength={14}
                value={amount} onChange={(event) => { setError(""); setAmount(event.target.value); }} aria-describedby="balance-hint" />
              <small id="balance-hint">{account ? `Balance ${formatPaise(account.balance_paise)}` : "Loading your balance…"}</small>
            </label>
            <label>
              Note (optional)
              <input maxLength={80} autoComplete="off" value={remark} onChange={(event) => setRemark(event.target.value)} />
            </label>
            {problem}
            <button type="submit">Review payment</button>
          </form>
        </section>
        <button type="button" className="quiet-button" onClick={() => { setError(""); setPayee(null); }}>Choose someone else</button>
      </>
    );
  }

  return (
    <>
      <h1>Check the details</h1>
      <section className="customer-panel receipt">
        <strong>{formatPaise(draft.amount_paise)}</strong>
        <dl className="profile-list">
          <div><dt>To</dt><dd>{payee.name}</dd></div>
          <div><dt>UPI ID</dt><dd>{payee.upi_id}</dd></div>
          {draft.remark && <div><dt>Note</dt><dd>{draft.remark}</dd></div>}
        </dl>
        <p>Next you read one sentence aloud. No money moves before your voice matches.</p>
        {problem}
        <button type="button" className="customer-button" disabled={busy} onClick={send}>
          {busy ? "Starting…" : `Pay ${formatPaise(draft.amount_paise)}`}
        </button>
      </section>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => { setError(""); setDraft(null); }}>Change details</button>
    </>
  );
}
