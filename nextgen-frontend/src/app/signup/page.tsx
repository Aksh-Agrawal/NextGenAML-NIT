"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { AccountPage } from "@/components/customer/AccountPage";
import { Guilloche } from "@/components/customer/Guilloche";
import { api } from "@/lib/api";

export default function SignUpPage() {
  const [customerId, setCustomerId] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const created = await api.signUp({
        name: String(form.get("name")), mobile: String(form.get("mobile")), password: String(form.get("password")),
      });
      setCustomerId(created.login_id);
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  };

  if (customerId) {
    return (
      <AccountPage title="Save your customer ID" intro="You need this ID and your password every time you sign in.">
        <section className="note-card" role="status">
          <Guilloche />
          <p>Customer ID</p>
          <strong>{customerId}</strong>
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(customerId).then(() => setCopied(true), () => undefined)}
          >
            {copied ? "Copied" : "Copy ID"}
          </button>
        </section>
        <Link href="/signin" className="customer-button">Go to sign in</Link>
      </AccountPage>
    );
  }

  return (
    <AccountPage title="Open an account" intro="This is a demo bank. No real money moves, and we never ask for Aadhaar or PAN.">
      <form method="post" className="account-form" onSubmit={submit}>
        <label>
          Full name
          <input name="name" required minLength={2} maxLength={60} autoComplete="name" />
        </label>
        <label>
          Mobile number
          <input name="mobile" type="tel" inputMode="tel" required maxLength={20} autoComplete="tel"
            aria-describedby="mobile-hint" />
          <small id="mobile-hint">10 digits. We don&apos;t send messages to it.</small>
        </label>
        <label>
          Password
          <input name="password" type="password" required minLength={10} maxLength={256} autoComplete="new-password"
            aria-describedby="password-hint" />
          <small id="password-hint">At least 10 characters.</small>
        </label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Opening account…" : "Open account"}</button>
      </form>
      <p>Already have an account? <Link href="/signin">Sign in</Link></p>
    </AccountPage>
  );
}
