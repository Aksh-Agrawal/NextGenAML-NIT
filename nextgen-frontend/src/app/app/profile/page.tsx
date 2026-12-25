"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { VoiceChangePanel } from "@/components/customer/VoiceChangePanel";
import { signOut, useProfile } from "@/components/SessionGuard";
import { api } from "@/lib/api";

export default function ProfilePage() {
  const { data: profile } = useProfile();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!profile) return null;

  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setMessage(null);
    try {
      await api.changePassword(String(values.get("current")), String(values.get("new")));
      form.reset();
      setMessage({ ok: true, text: "Password changed. Your other devices are signed out." });
    } catch (failure) {
      setMessage({ ok: false, text: (failure as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>Profile</h1>
      <dl className="customer-panel profile-list">
        <div><dt>Name</dt><dd>{profile.name}</dd></div>
        <div><dt>Customer ID</dt><dd>{profile.login_id}</dd></div>
        <div><dt>Voice KYC (demo)</dt><dd>{profile.kyc_status === "active" ? "Done" : <Link href="/app/kyc">Set up my voice</Link>}</dd></div>
      </dl>
      {profile.upi_id && profile.kyc_status === "active" && (
        <section className="customer-panel upi-panel">
          <h2>Your UPI ID</h2>
          <QRCodeSVG
            value={`upi://pay?${new URLSearchParams({ pa: profile.upi_id, pn: profile.name, cu: "INR" })}`}
            size={176} marginSize={2} title={`QR code for ${profile.upi_id}`}
          />
          <strong>{profile.upi_id}</strong>
          <p>This is a demo ID. It can&apos;t receive real money.</p>
        </section>
      )}
      {profile.kyc_status === "active" && <VoiceChangePanel />}
      <section className="customer-panel">
        <h2>Change password</h2>
        <form method="post" className="account-form" onSubmit={changePassword}>
          {/* Lets a password manager update the right entry. */}
          <input type="text" name="username" autoComplete="username" value={profile.login_id} readOnly hidden />
          <label>
            Current password
            <input name="current" type="password" required maxLength={256} autoComplete="current-password" />
          </label>
          <label>
            New password
            <input name="new" type="password" required minLength={10} maxLength={256}
              autoComplete="new-password" aria-describedby="new-hint" />
            <small id="new-hint">At least 10 characters.</small>
          </label>
          {message && (
            <p role={message.ok ? "status" : "alert"} className={message.ok ? "form-ok" : "form-error"}>{message.text}</p>
          )}
          <button type="submit" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
        </form>
      </section>
      <button type="button" className="quiet-button" onClick={() => void signOut("/signin")}>Sign out</button>
    </>
  );
}
