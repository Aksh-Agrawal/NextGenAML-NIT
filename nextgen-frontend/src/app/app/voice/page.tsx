"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { refreshPayments } from "@/components/customer/PaymentUpdates";
import { LoadProblem } from "@/components/customer/PaymentViews";
import { VoiceEnrollment } from "@/components/customer/VoiceEnrollment";
import { api } from "@/lib/api";

export default function NewVoicePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const { data: change, error, refetch } = useQuery({ queryKey: ["voiceChange"], queryFn: api.voiceChange });

  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ["voiceChange"] });
    void refreshPayments(queryClient);
    router.push("/app/profile");
  };

  if (!change) return error ? <LoadProblem error={error} retry={() => void refetch()} /> : <p role="status">Loading…</p>;
  return (
    <>
      <h1>Record my new voice</h1>
      {change.status === "approved" ? (
        <>
          <p>This replaces your current voice. Payments still waiting for your voice are cancelled.</p>
          <section className="customer-panel account-form">
            <label>
              Your password
              <input type="password" maxLength={256} autoComplete="current-password" value={password}
                onChange={(event) => setPassword(event.target.value)} />
            </label>
          </section>
          <VoiceEnrollment ready={password !== ""} send={(recording) => api.recordNewVoice(recording, password)} onEnrolled={done} />
        </>
      ) : (
        <section className="customer-panel">
          <p>Your bank has to approve a voice change first.</p>
          <Link href="/app/profile" className="customer-button">Go to my profile</Link>
        </section>
      )}
    </>
  );
}
