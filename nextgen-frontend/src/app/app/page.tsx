"use client";

import Link from "next/link";
import { Guilloche } from "@/components/customer/Guilloche";
import { useProfile } from "@/components/SessionGuard";
import { formatPaise } from "@/lib/utils";

export default function CustomerHome() {
  const { data: profile } = useProfile();
  if (!profile) return null;

  return (
    <>
      <h1>Hello, {profile.name}</h1>
      {profile.kyc_status === "active" ? (
        <>
          <section className="note-card" aria-label="Your account">
            <Guilloche />
            <p>Demo balance</p>
            <strong>{formatPaise(profile.balance_paise ?? 0)}</strong>
            <p className="note-foot">{profile.upi_id}</p>
          </section>
          <section className="customer-panel">
            <h2>Your account is open</h2>
            <p>Sending money isn&apos;t available in this app yet. Your UPI ID and QR code are on your profile.</p>
          </section>
        </>
      ) : (
        <>
          <section className="note-card" aria-label="Your account">
            <Guilloche />
            <p>Customer ID</p>
            <strong>{profile.login_id}</strong>
            <span className="kyc-tag">Voice KYC (demo): not done yet</span>
          </section>
          <section className="customer-panel">
            <h2>Next: set up your voice</h2>
            <p>You confirm payments with your voice. After a two-minute recording you get a UPI ID and ₹10,000 of demo money.</p>
            <Link href="/app/kyc" className="customer-button">Set up my voice</Link>
          </section>
        </>
      )}
    </>
  );
}
