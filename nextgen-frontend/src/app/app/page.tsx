"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Guilloche } from "@/components/customer/Guilloche";
import { LoadProblem, PaymentList } from "@/components/customer/PaymentViews";
import { SpendingTrend } from "@/components/customer/SpendingTrend";
import { useProfile } from "@/components/SessionGuard";
import { api } from "@/lib/api";
import { formatPaise } from "@/lib/utils";

export default function CustomerHome() {
  const { data: profile } = useProfile();
  if (!profile) return null;

  return (
    <>
      <h1>Hello, {profile.name}</h1>
      {profile.kyc_status === "active" ? <Account /> : (
        <>
          <section className="note-card" aria-label="Your account">
            <Guilloche />
            <p>Customer ID</p>
            <strong>{profile.login_id}</strong>
            <span className="kyc-tag">Voice KYC (demo): not done yet</span>
          </section>
          <section className="customer-panel">
            <h2>Next: set up your voice</h2>
            <p>You confirm payments with your voice. After a two-minute recording you get a UPI ID and ₹10,000 of demo money.</p>
            <Link href="/app/kyc" className="customer-button">Set up my voice</Link>
          </section>
        </>
      )}
    </>
  );
}

function Account() {
  const { data: account, error, refetch } = useQuery({ queryKey: ["summary"], queryFn: api.summary });
  if (error && !account) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!account) return <p role="status">Loading your account…</p>;

  return (
    <>
      <section className="note-card" aria-label="Your account">
        <Guilloche />
        <p>Demo balance</p>
        <strong>{formatPaise(account.balance_paise)}</strong>
        <p className="note-foot">{account.upi_id}</p>
      </section>
      <Link href="/app/pay" className="customer-button">Send money</Link>
      <dl className="customer-panel month-totals">
        <div><dt>Money in this month</dt><dd>{formatPaise(account.month_in_paise)}</dd></div>
        <div><dt>Money out this month</dt><dd>{formatPaise(account.month_out_paise)}</dd></div>
      </dl>
      <SpendingTrend trend={account.trend} />
      {account.top_payees.length > 0 && (
        <section className="customer-panel">
          <h2>Paid most this month</h2>
          <dl className="profile-list">
            {account.top_payees.map((payee) => (
              <div key={payee.upi_id}><dt>{payee.name}</dt><dd>{formatPaise(payee.amount_paise)}</dd></div>
            ))}
          </dl>
        </section>
      )}
      <section className="customer-panel">
        <h2>Recent transactions</h2>
        {account.recent.length > 0 ? (
          <>
            <PaymentList payments={account.recent} />
            <Link href="/app/transactions">See all transactions</Link>
          </>
        ) : <p>Nothing here yet. Your first payment will show up here.</p>}
      </section>
    </>
  );
}
