"use client";

import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Profile } from "@/lib/api";

export const homeFor = (role: Profile["role"]) => (role === "bank_admin" ? "/bank" : "/app");

export function useProfile() {
  return useQuery({ queryKey: ["me"], queryFn: api.me });
}

export async function signOut(signInPage: string) {
  try {
    await api.signOut();
  } catch {
    window.alert("You are still signed in, because the server didn't answer. Try again.");
    return;
  }
  // A full page load drops everything this page still holds in memory.
  window.location.replace(signInPage);
}

/** Keeps each side's pages for its own role. The server still checks every request. */
export function SessionGuard({ role, children }: { role: Profile["role"]; children: ReactNode }) {
  const { data: profile, error, refetch } = useProfile();
  const wrongSide = profile && profile.role !== role;

  useEffect(() => {
    if (wrongSide) window.location.replace(homeFor(profile.role));
  }, [wrongSide, profile]);

  useEffect(() => {
    // The browser's Back button can restore a private page after sign-out.
    const recheck = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", recheck);
    return () => window.removeEventListener("pageshow", recheck);
  }, []);

  if (profile && !wrongSide) return <>{children}</>;
  return (
    <div className="session-wait" role="status">
      {error ? (
        <>
          <p>{error.message}</p>
          <button type="button" className="btn-secondary" onClick={() => void refetch()}>Try again</button>
        </>
      ) : <p>Checking your sign-in…</p>}
    </div>
  );
}
