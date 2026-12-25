"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { LoadProblem, PaymentList, Receipt } from "@/components/customer/PaymentViews";
import { api } from "@/lib/api";

export default function TransactionsPage() {
  return <Suspense><Transactions /></Suspense>;
}

function Transactions() {
  const id = useSearchParams()?.get("id") ?? null;
  // The list stays in the page behind the detail view, so its filters and page survive.
  return (
    <>
      {id && <Detail id={id} />}
      <div className="stack" hidden={Boolean(id)}><History /></div>
    </>
  );
}

function Detail({ id }: { id: string }) {
  const { data: payment, error, refetch } = useQuery({ queryKey: ["transactions", id], queryFn: () => api.transaction(id) });
  return (
    <>
      <h1>Payment details</h1>
      {payment ? <Receipt payment={payment} />
        : error ? <LoadProblem error={error} retry={() => void refetch()} /> : <p role="status">Loading the payment…</p>}
      <Link href="/app/transactions">All transactions</Link>
    </>
  );
}

function History() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const timer = useRef<number>();
  const { data, error, refetch } = useQuery({
    queryKey: ["transactions", "list", filters, page],
    queryFn: () => api.transactions(filters, page),
    placeholderData: keepPreviousData,
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const change = (event: FormEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setFilters(Object.fromEntries(new FormData(form)) as Record<string, string>);
      setPage(1);
    }, 300);
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const filtered = Object.values(filters).some(Boolean);

  return (
    <>
      <h1>Transactions</h1>
      <form className="account-form history-filters" role="search" onChange={change} onSubmit={(event) => event.preventDefault()}>
        <label className="wide">Search<input type="search" name="search" maxLength={80} placeholder="Name, UPI ID or note" /></label>
        <label>
          Direction
          <select name="direction"><option value="">In and out</option><option value="out">Money out</option><option value="in">Money in</option></select>
        </label>
        <label>
          Status
          <select name="status">
            <option value="">Any status</option>
            <option value="success">Complete</option>
            <option value="awaiting_voice">Needs your voice</option>
            <option value="under_review">Being reviewed</option>
            <option value="cancelled">Cancelled</option>
            <option value="failed">Not sent</option>
          </select>
        </label>
        <label>From<input type="date" name="date_from" /></label>
        <label>To<input type="date" name="date_to" /></label>
      </form>
      {error ? <LoadProblem error={error} retry={() => void refetch()} /> : !data ? <p role="status">Loading your transactions…</p> : (
        <section className="customer-panel" aria-label="Results">
          {data.items.length > 0 ? <PaymentList payments={data.items} />
            : <p role="status">{filtered ? "No transactions match these filters." : "You have no transactions yet."}</p>}
          {pages > 1 && (
            <nav className="pager" aria-label="Pages">
              <button type="button" className="quiet-button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
              <span>Page {page} of {pages}</span>
              <button type="button" className="quiet-button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Older</button>
            </nav>
          )}
        </section>
      )}
    </>
  );
}
