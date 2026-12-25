"use client";

import { Guilloche } from "@/components/customer/Guilloche";
import { useProfile } from "@/components/SessionGuard";

export default function CustomerHome() {
  const { data: profile } = useProfile();
  if (!profile) return null;
  const active = profile.kyc_status === "active";

  return (
    <>
      <h1>Hello, {profile.name}</h1>
      <section className="note-card" aria-label="Your account">
        <Guilloche />
        <p>Customer ID</p>
        <strong>{profile.login_id}</strong>
        <span className={active ? "kyc-tag kyc-tag--done" : "kyc-tag"}>
          Voice KYC (demo): {active ? "done" : "not done yet"}
        </span>
      </section>
      <section className="customer-panel">
        {active ? (
          <>
            <h2>Your account is active</h2>
            <p>Your balance and payments will appear here once payments open in this app.</p>
          </>
        ) : (
          <>
            <h2>Next: set up your voice</h2>
            <p>
              You will confirm payments with your voice, so your account opens after a two-minute recording.
              Voice setup isn&apos;t available in this app yet.
            </p>
          </>
        )}
      </section>
    </>
  );
}
