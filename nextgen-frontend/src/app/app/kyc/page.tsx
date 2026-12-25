"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { VoiceEnrollment } from "@/components/customer/VoiceEnrollment";
import { useProfile } from "@/components/SessionGuard";
import { api } from "@/lib/api";

export default function KycPage() {
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  const router = useRouter();
  const active = profile?.kyc_status === "active";

  useEffect(() => {
    if (active) router.replace("/app");
  }, [active, router]);

  if (!profile || active) return null;
  return (
    <>
      <h1>Set up your voice</h1>
      <p>Voice KYC (demo). You&apos;ll talk for two minutes, and then your account opens.</p>
      <section className="customer-panel">
        <h2>What we store</h2>
        <ul>
          <li>We store an encrypted voiceprint: numbers that describe your voice.</li>
          <li>We don&apos;t keep this recording.</li>
          <li>When you pay, you read a short sentence aloud. Sarvam, our speech provider, turns it into text.</li>
          <li>We don&apos;t ask for Aadhaar, PAN or any other identity number.</li>
        </ul>
      </section>
      <VoiceEnrollment send={api.voiceEnroll} onEnrolled={() => void queryClient.invalidateQueries({ queryKey: ["me"] })} />
    </>
  );
}
