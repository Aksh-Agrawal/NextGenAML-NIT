"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/utils";
import { LoadProblem } from "./PaymentViews";

const RESULT: Record<string, string> = {
  rejected: "Your bank did not approve your last request.",
  used: "Your new voice is saved.",
  expired: "Your last approval ran out before you recorded. Ask again to continue.",
};

/** Ask for a voice change, and see where the request stands. */
export function VoiceChangePanel() {
  const queryClient = useQueryClient();
  const { data: change, error, refetch } = useQuery({ queryKey: ["voiceChange"], queryFn: api.voiceChange, refetchInterval: 15_000 });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const ask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    setProblem("");
    try {
      queryClient.setQueryData(["voiceChange"], await api.requestVoiceChange(password));
    } catch (failure) {
      setProblem((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!change) return error ? <LoadProblem error={error} retry={() => void refetch()} /> : null;
  return (
    <section className="customer-panel">
      <h2>Change my voice</h2>
      {change.status === "requested" ? (
        <p role="status">Your bank is checking your request. Your current voice keeps working until you record a new one.</p>
      ) : change.status === "approved" ? (
        <>
          <p role="status">Approved. Record your new voice before {formatDateTime(change.expires_at! * 1000)}.</p>
          <Link href="/app/voice" className="customer-button">Record my new voice</Link>
        </>
      ) : (
        <>
          {change.status && <p role="status">{RESULT[change.status]}</p>}
          <p>Your bank approves the change first. Then you make a new two-minute recording.</p>
          <form className="account-form" onSubmit={ask}>
            <label>
              Your password
              <input name="password" type="password" required maxLength={256} autoComplete="current-password" />
            </label>
            {problem && <p role="alert" className="form-error">{problem}</p>}
            <button type="submit" disabled={busy}>{busy ? "Sending…" : "Ask to change my voice"}</button>
          </form>
        </>
      )}
    </section>
  );
}
