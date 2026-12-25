"use client";

import { useEffect, useRef, useState } from "react";

/** What was typed, a moment after typing stops. */
export function useSearch() {
  const [search, setSearch] = useState("");
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [search, (value: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSearch(value), 300);
  }] as const;
}

export function Pager({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages === 1) return null;
  return (
    <nav className="console-pager" aria-label="Pages">
      <button type="button" className="btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>Page {page} of {pages}</span>
      <button type="button" className="btn-ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
