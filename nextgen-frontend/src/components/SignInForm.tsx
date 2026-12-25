"use client";

import { useState, type FormEvent } from "react";
import { homeFor } from "@/components/SessionGuard";
import { api } from "@/lib/api";

export function SignInForm({ idLabel, idHint }: { idLabel: string; idHint?: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const profile = await api.signIn(String(form.get("login_id")), String(form.get("password")));
      window.location.assign(homeFor(profile.role));
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  };

  // method="post" keeps the password out of the address bar if the form is sent before the page is ready.
  return (
    <form method="post" className="account-form" onSubmit={submit}>
      <label>
        {idLabel}
        <input name="login_id" required maxLength={64} autoComplete="username" autoCapitalize="none"
          spellCheck={false} aria-describedby={idHint ? "id-hint" : undefined} />
        {idHint && <small id="id-hint">{idHint}</small>}
      </label>
      <label>
        Password
        <input name="password" type="password" required maxLength={256} autoComplete="current-password" />
      </label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
