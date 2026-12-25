"use client";

import { useQuery } from "@tanstack/react-query";
import { PhoneCall, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { formatAmount, formatTimestamp } from "@/lib/utils";
import { LoadingState, StatPill } from "@/components/ui";

export function VoiceAuthDashboard() {
  const {
    data: pending = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["voicePending"],
    queryFn: api.voicePending,
    refetchInterval: 5_000,
  });
  const { data: stats } = useQuery({
    queryKey: ["voiceStats"],
    queryFn: api.voiceStats,
    refetchInterval: 5_000,
  });

  const active = pending.filter((item) => !item.outcome);

  return (
    <div className="card" style={{ overflow: "hidden" }}>
      <div
        className="flex items-center justify-between px-5 py-3 border-b"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex items-center gap-2">
          <PhoneCall size={14} style={{ color: "var(--accent-blue)" }} />
          <span style={{ fontSize: 13, fontWeight: 700 }}>
            Voice Verification Queue
          </span>
        </div>
        <button
          className="btn-icon"
          title="Refresh voice queue"
          onClick={() => refetch()}
          style={{ padding: 5 }}
        >
          <RefreshCw size={12} />
        </button>
      </div>

      <div className="p-4 space-y-4">
        <div className="flex gap-3 flex-wrap">
          <StatPill label="Pending" value={stats?.pending ?? 0} color="var(--accent-amber)" />
          <StatPill label="Confirmed" value={stats?.confirmed ?? 0} color="var(--accent-green)" />
          <StatPill label="Denied" value={stats?.denied ?? 0} color="var(--accent-red)" />
        </div>

        {isLoading ? (
          <LoadingState variant="skeleton" lines={4} />
        ) : active.length === 0 ? (
          <div
            className="flex items-center justify-center gap-2"
            style={{
              minHeight: 72,
              color: "var(--text-muted)",
              fontSize: 12,
              border: "1px dashed var(--border)",
              borderRadius: 8,
            }}
          >
            <ShieldCheck size={14} />
            No pending voice confirmations
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="table-dark">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Customer</th>
                  <th>Transaction</th>
                  <th>Risk</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th>Mismatches</th>
                </tr>
              </thead>
              <tbody>
                {active.map((item) => (
                  <tr key={item.confirmation_id}>
                    <td style={{ fontSize: 10, whiteSpace: "nowrap" }}>
                      {formatTimestamp(item.created_at)}
                    </td>
                    <td>
                      <div style={{ fontSize: 12, fontWeight: 700 }}>
                        {item.customer_name}
                      </div>
                    </td>
                    <td>
                      <div
                        style={{
                          fontSize: 12,
                          fontFamily: "JetBrains Mono, monospace",
                          color: "var(--accent-amber)",
                        }}
                      >
                        {formatAmount(item.transaction.amount)}
                      </div>
                      <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                        {item.transaction.sender} to {item.transaction.receiver}
                      </div>
                    </td>
                    <td
                      style={{
                        fontSize: 12,
                        fontFamily: "JetBrains Mono, monospace",
                        color:
                          item.tx_risk.score >= 80
                            ? "var(--accent-red)"
                            : "var(--accent-amber)",
                      }}
                    >
                      {item.tx_risk.score.toFixed(1)}%
                    </td>
                    <td>
                      <span className="soft-tag soft-tag-medium">
                        {item.status.split("_").join(" ")}
                      </span>
                    </td>
                    <td
                      style={{
                        fontSize: 11,
                        color: "var(--text-secondary)",
                        maxWidth: 260,
                      }}
                    >
                      {item.notes}
                    </td>
                    <td>{item.voice_mismatches ?? 0} of 3</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
