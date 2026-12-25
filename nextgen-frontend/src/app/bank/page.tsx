"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Users,
  ArrowLeftRight,
  AlertTriangle,
  Cpu,
  TrendingUp,
  Upload,
  Database,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { PolarAngleAxis, RadialBarChart, RadialBar } from "recharts";
import { api } from "@/lib/api";
import { formatAmount, getRiskFromScore } from "@/lib/utils";
import {
  RiskBadge,
  ProbabilityBar,
  LoadingState,
  ErrorCard,
} from "@/components/ui";
import { MiniGraph } from "@/components/MiniGraph";
import { DashboardAnalytics } from "@/components/DashboardAnalytics";
import { AmbientBackdrop } from "@/components/AmbientBackdrop";
import { useEffect, useRef, useState } from "react";

function DashboardMetric({
  title,
  icon: Icon,
  value,
  detail,
  tone = "blue",
  children,
}: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  detail?: string;
  tone?: "blue" | "alert" | "risk";
  children?: ReactNode;
}) {
  return (
    <section className="card dashboard-kpi" data-tone={tone}>
      <h2 className="dashboard-metric-title">
        <span><Icon size={16} aria-hidden="true" /></span>
        {title}
      </h2>
      <div className="dashboard-metric-body">
        <div className="dashboard-metric-value">{value}</div>
        {children}
      </div>
      {detail && <p className="dashboard-metric-detail">{detail}</p>}
    </section>
  );
}

export default function DashboardPage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState<string | null>(null);

  const {
    data: stats,
    isLoading: statsLoading,
    error: statsError,
    refetch: refetchStats,
  } = useQuery({
    queryKey: ["graphStats"],
    queryFn: api.graphStats,
    refetchInterval: 30_000,
  });

  const { data: dashboard, isLoading: dashLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.dashboard,
    refetchInterval: 30_000,
  });

  const { data: alerts = [], isLoading: alertsLoading } = useQuery({
    queryKey: ["alerts", 0.5],
    queryFn: () => api.alerts(0.5, 50),
    refetchInterval: 5_000,
    staleTime: 0,
  });

  const {
    data: uploadStatus,
    isLoading: uploadStatusLoading,
    refetch: refetchUploadStatus,
  } = useQuery({
    queryKey: ["uploadStatus"],
    queryFn: api.uploadStatus,
    refetchInterval: 30_000,
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) =>
      api.uploadTransactions(file, ({ percent, message }) => {
        setUploadProgress(percent);
        setUploadStage(message);
      }),
    onMutate: () => {
      setUploadProgress(4);
      setUploadStage("Preparing upload...");
    },
    onSuccess: async (response) => {
      setUploadError(null);
      setUploadProgress(100);
      setUploadStage("Update complete");
      setUploadNotice(
        `Loaded ${response.filename} (${response.rows.toLocaleString()} rows)`,
      );
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["graphStats"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["alerts"] }),
        queryClient.invalidateQueries({ queryKey: ["health"] }),
        refetchStats(),
        refetchUploadStatus(),
      ]);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "Upload failed";
      setUploadError(message);
      setUploadNotice(null);
      setUploadStage("Upload failed");
    },
  });

  const [latestAlerts, setLatestAlerts] = useState<typeof alerts>([]);

  useEffect(() => {
    if (alerts.length > 0) {
      setLatestAlerts(alerts);
    }
  }, [alerts]);

  useEffect(() => {
    if (!uploadMutation.isPending || uploadProgress < 90) {
      return;
    }

    const timer = window.setInterval(() => {
      setUploadProgress((current) => (current < 96 ? current + 1 : current));
    }, 1500);

    return () => window.clearInterval(timer);
  }, [uploadMutation.isPending, uploadProgress]);

  const auc = dashboard?.system_risk_score
    ? Number(dashboard.system_risk_score.toFixed(1))
    : 82.4;
  const aucGaugeData = [
    { name: "AUC", value: auc, fill: "var(--accent-blue)" },
  ];

  const alertRate = stats
    ? (stats.flagged_accounts / Math.max(stats.total_accounts, 1)) * 100
    : 0;
  if (statsError) {
    return (
      <div className="flex items-center justify-center h-full">
        <ErrorCard
          message="Failed to connect to backend API. Is the server running?"
          onRetry={() => refetchStats()}
        />
      </div>
    );
  }

  return (
    <div className="financial-dashboard">
      <AmbientBackdrop variant="dashboard" />
      <header className="financial-dashboard-hero">
        <div>
          <h1>Financial Intelligence</h1>
          <p>Real-time AML monitoring for X-Bank of India</p>
        </div>
        <div className="dashboard-hero-actions">
          <span className="dashboard-live-count">
            <span className="live-dot" aria-hidden="true" />
            Live
          </span>
          <a className="btn-ghost" href="#transaction-upload">
            <Upload size={15} aria-hidden="true" />
            Import transactions
          </a>
        </div>
      </header>

      <div className="financial-dashboard-kpis">
        <DashboardMetric
          title="Accounts"
          icon={Users}
          value={statsLoading ? (
            <span className="skeleton dashboard-metric-skeleton" />
          ) : (
            (stats?.total_accounts ?? 0).toLocaleString("en-US")
          )}
          detail="Accounts monitored"
        />
        <DashboardMetric
          title="Transactions"
          icon={ArrowLeftRight}
          value={statsLoading ? (
            <span className="skeleton dashboard-metric-skeleton" />
          ) : (
            (stats?.total_transactions ?? 0).toLocaleString("en-US")
          )}
          detail={stats ? `${formatAmount(stats.total_volume)} total volume` : "Total volume"}
        />
        <DashboardMetric
          title="Flagged accounts"
          icon={AlertTriangle}
          tone="risk"
          value={statsLoading ? (
            <span className="skeleton dashboard-metric-skeleton" />
          ) : (
            (stats?.flagged_accounts ?? 0).toLocaleString("en-US")
          )}
          detail={`${formatAmount(stats?.suspicious_volume ?? 0)} suspicious volume`}
        />
        <DashboardMetric
          title="Model AUC score"
          icon={Cpu}
          value={`${auc.toFixed(1)}%`}
        >
          <div className="dashboard-metric-gauge" aria-hidden="true">
            <RadialBarChart
              width={88}
              height={56}
              cx="50%"
              cy="75%"
              innerRadius={32}
              outerRadius={40}
              startAngle={180}
              endAngle={0}
              data={aucGaugeData}
            >
              <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
              <RadialBar
                background={{ fill: "var(--bg-surface)" }}
                dataKey="value"
                cornerRadius={4}
                isAnimationActive={false}
              />
            </RadialBarChart>
          </div>
        </DashboardMetric>
        <DashboardMetric
          title="Alert rate"
          icon={TrendingUp}
          tone="alert"
          value={`${alertRate.toFixed(1)}%`}
          detail="Flagged accounts / total"
        >
          <div className="progress-track dashboard-metric-rate" aria-hidden="true">
            <div className="progress-fill" style={{ width: `${alertRate}%` }} />
          </div>
        </DashboardMetric>
      </div>

      <DashboardAnalytics
        trends={dashboard?.trends}
        riskDistribution={stats?.risk_distribution}
        trendsLoading={dashLoading}
        riskLoading={statsLoading}
      />

      <div className="financial-dashboard-feed">
        <section className="card dashboard-panel" aria-labelledby="dashboard-alert-title">
          <div className="dashboard-panel-heading">
            <h2 id="dashboard-alert-title">Real-Time Alert Feed</h2>
            <span className="dashboard-live-count">
              <span className="live-dot" aria-hidden="true" />
              {latestAlerts.length} alerts
            </span>
          </div>
          {alertsLoading ? (
            <LoadingState variant="skeleton" lines={6} />
          ) : latestAlerts.length === 0 ? (
            <p className="financial-dashboard-empty">No alerts detected</p>
          ) : (
            <div className="dashboard-table-scroll">
              <table className="table-dark dashboard-alert-table" aria-labelledby="dashboard-alert-title">
                <thead>
                  <tr>
                    <th scope="col">Account ID</th>
                    <th scope="col">Risk Score</th>
                    <th scope="col">Probability</th>
                    <th scope="col">Pattern</th>
                    <th scope="col">Level</th>
                  </tr>
                </thead>
                <tbody>
                  {latestAlerts.map((alert, index) => {
                    const level = getRiskFromScore(alert.risk_score);
                    const scoreColor =
                      alert.risk_score >= 75
                        ? "var(--accent-red)"
                        : alert.risk_score >= 50
                          ? "var(--accent-amber)"
                          : "var(--accent-blue)";

                    return (
                      <tr
                        key={`${alert.account_id}-${index}`}
                        className={level === "critical" ? "critical-row" : undefined}
                      >
                        <td className="dashboard-account">{alert.account_id}</td>
                        <td className="dashboard-score" style={{ color: scoreColor }}>
                          {alert.risk_score.toFixed(1)}
                        </td>
                        <td className="dashboard-probability">
                          <ProbabilityBar value={alert.risk_score / 100} />
                        </td>
                        <td className="dashboard-pattern" title={alert.pattern_detected}>
                          {alert.pattern_detected}
                        </td>
                        <td><RiskBadge level={level} size="sm" /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card dashboard-panel" aria-labelledby="dashboard-network-title">
          <div className="dashboard-panel-heading">
            <h2 id="dashboard-network-title">Network Risk Topology</h2>
            <span>Top 20 flagged</span>
          </div>
          <MiniGraph alerts={latestAlerts.slice(0, 20)} />
        </section>
      </div>

      {/* Recent Suspicious Activity */}
      {dashboard?.recent_activity && dashboard.recent_activity.length > 0 && (
        <motion.div
          className="card"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.6, duration: 0.4 }}
        >
          <div
            className="flex items-center justify-between px-5 py-4 border-b"
            style={{ borderColor: "var(--border)" }}
          >
            <h2 className="dashboard-recent-title">Recent Suspicious Transactions</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="table-dark">
              <thead>
                <tr>
                  <th>Sender</th>
                  <th>Receiver</th>
                  <th>Amount</th>
                  <th>Timestamp</th>
                  <th>Pattern</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.recent_activity.slice(0, 5).map((tx) => (
                  <tr key={tx.id}>
                    <td
                      style={{
                        fontFamily: "JetBrains Mono, monospace",
                        fontSize: 12,
                      }}
                    >
                      {tx.sender}
                    </td>
                    <td
                      style={{
                        fontFamily: "JetBrains Mono, monospace",
                        fontSize: 12,
                      }}
                    >
                      {tx.receiver}
                    </td>
                    <td
                      style={{
                        fontFamily: "JetBrains Mono, monospace",
                        fontSize: 12,
                        color: "var(--accent-amber)",
                      }}
                    >
                      {formatAmount(tx.amount)}
                    </td>
                    <td
                      style={{
                        fontFamily: "JetBrains Mono, monospace",
                        fontSize: 11,
                        color: "var(--text-muted)",
                      }}
                    >
                      {new Date(tx.timestamp).toLocaleString("en-IN")}
                    </td>
                    <td
                      style={{ fontSize: 12, color: "var(--text-secondary)" }}
                    >
                      {tx.pattern}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}
      {/* CSV Upload Banner */}
      <div id="transaction-upload" className="card financial-dashboard-upload p-5">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="space-y-3 min-w-0">
            <div className="flex items-center gap-2">
              <div
                style={{
                  padding: 8,
                  borderRadius: 10,
                  background: "var(--parchment)",
                }}
              >
                <Database size={16} style={{ color: "var(--accent-blue)" }} />
              </div>
              <div>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                  }}
                >
                  Upload your transaction CSV
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Replace the demo dataset with your own file. The graph,
                  alerts, and risk scores refresh after upload.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                <CheckCircle2
                  size={12}
                  style={{
                    color: uploadStatus?.loaded
                      ? "var(--accent-green)"
                      : "var(--text-muted)",
                  }}
                />
                {uploadStatusLoading
                  ? "Checking dataset..."
                  : uploadStatus?.loaded
                    ? `${uploadStatus.rows.toLocaleString()} rows loaded`
                    : "No uploaded dataset yet"}
              </span>
              {uploadStatus?.accounts != null && (
                <span
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {uploadStatus.accounts.toLocaleString()} accounts ·{" "}
                  {uploadStatus.edges.toLocaleString()} edges
                </span>
              )}
              {uploadStatus?.columns?.length ? (
                <span
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {uploadStatus.columns.join(", ")}
                </span>
              ) : null}
            </div>

            {uploadNotice && (
              <div
                className="flex items-center gap-2 text-[12px]"
                style={{ color: "var(--accent-green)" }}
              >
                <CheckCircle2 size={14} />
                {uploadNotice}
              </div>
            )}
            {uploadError && (
              <div
                className="flex items-center gap-2 text-[12px]"
                style={{ color: "var(--accent-red)" }}
              >
                <AlertCircle size={14} />
                {uploadError}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 min-w-0 shrink-0 xl:w-[300px]">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              aria-label="Transaction CSV file"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setSelectedFile(file);
                setUploadError(null);
                setUploadNotice(null);
                setUploadProgress(0);
                setUploadStage(null);
              }}
              className="block w-full text-[12px] text-[var(--text-secondary)] file:mr-4 file:rounded-lg file:border-0 file:px-4 file:py-2 file:text-[12px] file:font-semibold"
            />

            <div className="flex items-center gap-2">
              <button
                className="btn-primary flex items-center gap-2"
                style={{ padding: "8px 12px", fontSize: 12, minWidth: 132 }}
                onClick={() => uploadMutation.mutate(selectedFile as File)}
                disabled={!selectedFile || uploadMutation.isPending}
              >
                {uploadMutation.isPending ? (
                  <Loader2 size={14} className="animate-spin-slow" />
                ) : (
                  <Upload size={14} />
                )}
                {uploadMutation.isPending ? "Uploading..." : "Upload CSV"}
              </button>
              {selectedFile ? (
                <span
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {selectedFile.name}
                </span>
              ) : (
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Select a transaction file
                </span>
              )}
            </div>

            {(uploadMutation.isPending || uploadProgress > 0) && (
              <div
                className="space-y-2"
                role="status"
                aria-live="polite"
                aria-label="Upload progress"
              >
                <div className="flex items-center justify-between gap-3 text-[11px]">
                  <span style={{ color: "var(--text-secondary)" }}>
                    {uploadStage ?? "Waiting to upload..."}
                  </span>
                  <span
                    className="font-mono"
                    style={{ color: "var(--accent-blue)" }}
                  >
                    {Math.round(uploadProgress)}%
                  </span>
                </div>
                <div
                  className="progress-track"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(uploadProgress)}
                  role="progressbar"
                >
                  <div
                    className="progress-fill"
                    style={{
                      width: `${uploadProgress}%`,
                      background:
                        uploadError != null
                          ? "var(--accent-red)"
                          : "var(--accent-ink)",
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

    </div>
  );
}
