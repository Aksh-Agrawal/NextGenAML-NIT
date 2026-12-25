"use client";

import { useState, type FormEvent } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Decision, type HeldPayment } from "@/lib/api";
import { formatDateTime, formatPaise } from "@/lib/utils";
import { ErrorCard, LoadingState, RiskBadge } from "@/components/ui";
import { Pager } from "./shared";

/** Payments the bank must approve or reject before any money moves. */
export function ReviewQueue() {
  const queryClient = useQueryClient();
  const [waiting, setWaiting] = useState(true);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState("");
  const { data, error, refetch } = useQuery({
    queryKey: ["reviews", waiting, page],
    queryFn: () => api.reviews(waiting, page),
    refetchInterval: 5_000,
    placeholderData: keepPreviousData,
  });

  const show = (next: boolean) => {
    setWaiting(next);
    setPage(1);
  };
  const decided = (message: string) => {
    setResult(message);
    void queryClient.invalidateQueries({ queryKey: ["reviews"] });
  };
  // The last decision on a page leaves it empty, so step back to one that has payments.
  if (data && data.items.length === 0 && data.page === page && page > 1) setPage(Math.max(1, Math.ceil(data.total / data.limit)));

  return (
    <section className="card console-section" aria-labelledby="review-title">
      <header>
        <h2 id="review-title">Payment reviews</h2>
        <div className="console-tabs">
          <button type="button" aria-pressed={waiting} onClick={() => show(true)}>Waiting</button>
          <button type="button" aria-pressed={!waiting} onClick={() => show(false)}>Decided</button>
        </div>
      </header>
      <p role="status" className="console-result">{result}</p>
      {error && !data ? <ErrorCard message={error.message} onRetry={() => void refetch()} /> : !data ? <LoadingState lines={3} /> : (
        <>
          {data.items.length === 0 && <p className="console-empty">{waiting ? "No payments are waiting for a decision." : "No decisions yet."}</p>}
          <ul className="review-list">
            {data.items.map((payment) => (
              <li key={payment.transaction_id}>
                <Payment payment={payment} />
                {payment.review ? (
                  <p className="review-decision">
                    <strong>{payment.review.decision === "approve" ? "Approved" : "Rejected"}</strong> by {payment.review.decided_by},{" "}
                    {formatDateTime(payment.review.decided_at)}. {payment.status === "failed" && `No money moved: ${payment.failure_reason}. `}
                    Note: {payment.review.note}
                  </p>
                ) : waiting && <DecisionForm payment={payment} onDecided={decided} />}
              </li>
            ))}
          </ul>
          <Pager page={page} limit={data.limit} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}

function Payment({ payment }: { payment: HeldPayment }) {
  return (
    <div className="review-payment">
      <p className="review-title">
        <strong>{formatPaise(payment.amount_paise)}</strong> from {payment.sender_name} to {payment.receiver_name}
        {payment.simulated && <span className="soft-tag soft-tag-low">Simulated</span>}
      </p>
      <p><RiskBadge level={payment.risk_level} size="sm" /> Risk {payment.risk_score.toFixed(0)} of 100. {payment.reason}</p>
      {payment.flags.length > 0 && <p>Signals: {payment.flags.join(", ").replaceAll("_", " ")}</p>}
      <p>
        {payment.voice_score === null ? "No voice check: generated payment" : `Voice matched, similarity ${payment.voice_score.toFixed(2)}`}
        {payment.remark && `. Payment note: ${payment.remark}`}
      </p>
      <p className="review-id">{payment.transaction_id}, {formatDateTime(payment.timestamp)}</p>
    </div>
  );
}

function DecisionForm({ payment, onDecided }: { payment: HeldPayment; onDecided: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const decide = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") as Decision;
    const note = String(new FormData(event.currentTarget).get("note"));
    setBusy(true);
    setProblem("");
    try {
      const saved = await api.decideReview(payment.transaction_id, decision, note);
      const what = `${formatPaise(payment.amount_paise)} from ${payment.sender_name}`;
      onDecided(saved.status === "success" ? `Approved. ${what} was sent.`
        : saved.status === "rejected" ? `Rejected. ${what} was not sent.`
          : `Approved, but no money moved: ${saved.failure_reason}.`);
    } catch (failure) {
      setProblem((failure as Error).message);
      setBusy(false);
    }
  };

  return (
    <form className="review-form" onSubmit={decide}>
      <label>
        Reason for your decision
        <textarea name="note" className="input-dark" rows={2} required minLength={5} maxLength={500} />
      </label>
      {problem && <p role="alert" className="console-problem">{problem}</p>}
      <div>
        <button type="submit" value="approve" className="btn-primary" disabled={busy}>Approve</button>
        <button type="submit" value="reject" className="btn-danger" disabled={busy}>Reject</button>
      </div>
    </form>
  );
}
