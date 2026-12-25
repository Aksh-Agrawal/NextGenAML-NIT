"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Pager, useSearch } from "@/components/bank/shared";
import { ErrorCard, LoadingState } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/utils";

const sentence = (action: string) => {
  const words = action.replaceAll("_", " ").replace("kyc", "KYC");
  return words[0].toUpperCase() + words.slice(1);
};

export default function AuditPage() {
  const [search, setSearch] = useSearch();
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useQuery({
    queryKey: ["audit", search, page], queryFn: () => api.audit(search, page), placeholderData: keepPreviousData, refetchInterval: 10_000,
  });

  return (
    <div className="console-page">
      <h1>Audit log</h1>
      <section className="card console-section" aria-label="Entries">
        <header>
          <h2>Who did what, newest first</h2>
          <input type="search" className="input-dark" aria-label="Search the audit log" placeholder="Person, action or ID" maxLength={80}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        </header>
        {error && !data ? <ErrorCard message={error.message} onRetry={() => void refetch()} /> : !data ? <LoadingState lines={8} /> : (
          <>
            <div className="console-table">
              <table className="table-dark">
                <thead><tr><th>Date</th><th>Who</th><th>Action</th><th>Account or payment</th><th>Detail</th></tr></thead>
                <tbody>
                  {data.items.map((entry) => (
                    <tr key={entry.id}>
                      <td>{formatDateTime(entry.at)}</td><td>{entry.actor}</td><td>{sentence(entry.action)}</td>
                      <td>{entry.target}</td><td>{entry.detail}</td>
                    </tr>
                  ))}
                  {data.items.length === 0 && <tr><td colSpan={5}>{search ? "Nothing matches this search." : "Nothing recorded yet."}</td></tr>}
                </tbody>
              </table>
            </div>
            <Pager page={page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
}
