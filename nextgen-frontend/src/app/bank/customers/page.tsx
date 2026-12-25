"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pager, useSearch } from "@/components/bank/shared";
import { ErrorCard, LoadingState } from "@/components/ui";
import { api, type BankCustomer, type Decision } from "@/lib/api";
import { formatDateTime, formatPaise } from "@/lib/utils";

export default function CustomersPage() {
  return <Suspense><Customers /></Suspense>;
}

function Customers() {
  const id = useSearchParams()?.get("id") ?? null;
  return (
    <div className="console-page">
      {id ? <Detail key={id} id={id} /> : (
        <>
          <h1>Customers</h1>
          <VoiceRequests />
          <CustomerList />
        </>
      )}
    </div>
  );
}

const Status = ({ customer }: { customer: BankCustomer }) => (
  customer.frozen ? <span className="soft-tag soft-tag-high">Frozen</span> : <>Active</>
);
const kyc = (customer: BankCustomer) => (customer.kyc_status === "active" ? "Done" : "Not done");

function VoiceRequests() {
  const queryClient = useQueryClient();
  const { data: requests = [], error } = useQuery({ queryKey: ["voiceChanges"], queryFn: api.voiceChanges, refetchInterval: 10_000 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const decide = async (id: number, decision: Decision) => {
    setBusy(true);
    setProblem("");
    try {
      await api.decideVoiceChange(id, decision);
    } catch (failure) {
      setProblem((failure as Error).message);
    }
    await queryClient.invalidateQueries({ queryKey: ["voiceChanges"] });
    setBusy(false);
  };

  return (
    <section className="card console-section" aria-labelledby="voice-title">
      <header><h2 id="voice-title">Voice change requests</h2></header>
      {(problem || error) && <p role="alert" className="console-problem">{problem || error?.message}</p>}
      {requests.length === 0 ? <p className="console-empty">No requests are waiting.</p> : (
        <ul className="review-list">
          {requests.map((request) => (
            <li key={request.id} className="voice-request">
              <p><Link href={`/bank/customers?id=${request.account_id}`}>{request.name}</Link> asked {formatDateTime(request.requested_at)}</p>
              <div>
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void decide(request.id, "approve")}>Approve</button>
                <button type="button" className="btn-danger" disabled={busy} onClick={() => void decide(request.id, "reject")}>Reject</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CustomerList() {
  const [search, setSearch] = useSearch();
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useQuery({
    queryKey: ["customers", search, page], queryFn: () => api.customers(search, page), placeholderData: keepPreviousData,
  });

  return (
    <section className="card console-section" aria-label="All customers">
      <header>
        <h2>All customers</h2>
        <input type="search" className="input-dark" aria-label="Search customers" placeholder="Name, mobile, UPI ID or customer ID"
          maxLength={80} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      </header>
      {error && !data ? <ErrorCard message={error.message} onRetry={() => void refetch()} /> : !data ? <LoadingState lines={4} /> : (
        <>
          <div className="console-table">
            <table className="table-dark">
              <thead><tr><th>Name</th><th>Customer ID</th><th>UPI ID</th><th>Balance</th><th>Voice KYC</th><th>Account</th></tr></thead>
              <tbody>
                {data.items.map((customer) => (
                  <tr key={customer.account_id}>
                    <td><Link href={`/bank/customers?id=${customer.account_id}`}>{customer.name}</Link></td>
                    <td>{customer.login_id}</td>
                    <td>{customer.upi_id ?? "None yet"}</td>
                    <td>{formatPaise(customer.balance_paise)}</td>
                    <td>{kyc(customer)}</td>
                    <td><Status customer={customer} /></td>
                  </tr>
                ))}
                {data.items.length === 0 && <tr><td colSpan={6}>{search ? "No customer matches this search." : "No customers yet."}</td></tr>}
              </tbody>
            </table>
          </div>
          <Pager page={page} limit={data.limit} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}

function Detail({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const { data: customer, error, refetch } = useQuery({ queryKey: ["customer", id], queryFn: () => api.customer(id), refetchInterval: 10_000 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const setFrozen = async (frozen: boolean) => {
    setBusy(true);
    setProblem("");
    try {
      await api.setFrozen(id, frozen);
      await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: ["customers"] })]);
    } catch (failure) {
      setProblem((failure as Error).message);
    }
    setBusy(false);
  };

  const back = <Link href="/bank/customers" className="console-back">All customers</Link>;
  if (!customer) return <>{back}{error ? <ErrorCard message={error.message} onRetry={() => void refetch()} /> : <LoadingState lines={6} />}</>;

  const facts: Array<[string, string]> = [
    ["Customer ID", customer.login_id],
    ["Mobile", customer.mobile],
    ["UPI ID", customer.upi_id ?? "None yet"],
    ["Balance", formatPaise(customer.balance_paise)],
    ["Risk score", `${customer.risk_score.toFixed(0)} of 100`],
    ["Voice KYC", kyc(customer)],
    ["Voice enrolled", customer.voice_enrolled_at ? formatDateTime(customer.voice_enrolled_at) : "No"],
    ["Voice payments", customer.voice_locked_until ? `Paused until ${formatDateTime(customer.voice_locked_until * 1000)}` : "Allowed"],
    ["Voice change", customer.voice_change ?? "Never requested"],
    ["Joined", formatDateTime(customer.created_at)],
  ];
  return (
    <>
      {back}
      <h1>{customer.name}</h1>
      <section className="card console-section" aria-label="Account">
        <header>
          <h2><Status customer={customer} /></h2>
          <button type="button" className={customer.frozen ? "btn-primary" : "btn-danger"} disabled={busy}
            onClick={() => void setFrozen(!customer.frozen)}>
            {customer.frozen ? "Unfreeze account" : "Freeze account"}
          </button>
        </header>
        {problem && <p role="alert" className="console-problem">{problem}</p>}
        <p className="console-empty">A frozen customer can sign in but cannot send money.</p>
        <dl className="console-facts">
          {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
      <section className="card console-section" aria-labelledby="payments-title">
        <header><h2 id="payments-title">Latest payments</h2></header>
        {customer.payments.length === 0 ? <p className="console-empty">No payments yet.</p> : (
          <div className="console-table">
            <table className="table-dark">
              <thead><tr><th>Date</th><th>Other account</th><th>Amount</th><th>Status</th><th>Risk</th></tr></thead>
              <tbody>
                {customer.payments.map((payment) => {
                  const sent = payment.sender === customer.account_id;
                  return (
                    <tr key={payment.transaction_id}>
                      <td>{formatDateTime(payment.timestamp)}</td>
                      <td>{sent ? `To ${payment.receiver}` : `From ${payment.sender}`}</td>
                      <td>{formatPaise(payment.amount_paise)}</td>
                      <td>{payment.status.replace("_", " ")}{payment.failure_reason && `: ${payment.failure_reason}`}</td>
                      <td>{payment.risk_score.toFixed(0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
