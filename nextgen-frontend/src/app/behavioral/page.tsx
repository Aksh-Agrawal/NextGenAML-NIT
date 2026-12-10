"use client";

import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import {
  Fingerprint,
  TrendingUp,
  Clock,
  ArrowRightLeft,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Search,
  X,
  Layers,
  Activity,
  Zap,
  Upload,
  Database,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { api, type BehavioralTier } from "@/lib/api";
import { formatNumber } from "@/lib/utils";
import { LoadingState, ErrorCard } from "@/components/ui";

function getTierBadgeClass(tier: BehavioralTier) {
  switch (tier) {
    case "High-Risk":
      return "badge-critical";
    case "Elevated":
      return "badge-high";
    case "Watch":
      return "badge-medium";
    case "Trusted":
    default:
      return "badge-low";
  }
}

function getScoreColor(score: number) {
  if (score >= 75) return "var(--accent-red)";
  if (score >= 50) return "var(--accent-orange, #FF7A00)";
  if (score >= 25) return "var(--accent-amber)";
  return "var(--accent-green, #00E599)";
}

function formatHours(value: number | null) {
  return value === null ? "—" : `${value} h`;
}

export default function BehavioralPage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [selectedTier, setSelectedTier] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // 0. Fetch Dataset Status
  const {
    data: datasetStatus,
    isLoading: datasetStatusLoading,
    isError: datasetStatusError,
    refetch: refetchDatasetStatus,
  } = useQuery({
    queryKey: ["behavioralStatus"],
    queryFn: api.behavioralStatus,
    refetchInterval: 30_000,
  });

  // Upload Mutation
  const uploadMutation = useMutation({
    mutationFn: (file: File) => api.uploadBehavioralCsv(file),
    onSuccess: async (data) => {
      setUploadError(null);
      setUploadNotice(
        `Ingested "${data.filename}": ${data.rows.toLocaleString()} transactions, ${data.accounts.toLocaleString()} accounts dynamically profiled across 4 tiers.`,
      );
      setSelectedFile(null);
      setSelectedAccountId(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await Promise.all([
        refetchDatasetStatus(),
        queryClient.invalidateQueries({ queryKey: ["behavioralStats"] }),
        queryClient.invalidateQueries({ queryKey: ["behavioralProfiles"] }),
        queryClient.invalidateQueries({ queryKey: ["behavioralProfile"] }),
      ]);
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Behavioral upload failed";
      setUploadError(msg);
      setUploadNotice(null);
    },
  });

  // 1. Fetch Stats
  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ["behavioralStats"],
    queryFn: api.behavioralStats,
    refetchInterval: 30_000,
  });

  // 2. Fetch Profiles List
  const {
    data: profiles = [],
    isLoading: profilesLoading,
    error: profilesError,
    refetch: refetchProfiles,
  } = useQuery({
    queryKey: ["behavioralProfiles", selectedTier, searchQuery],
    queryFn: () =>
      api.behavioralProfiles({
        tier: selectedTier,
        search: searchQuery || undefined,
        limit: 100,
      }),
    refetchInterval: 30_000,
  });

  // 3. Fetch Selected Profile Detail
  const { data: activeProfile, error: detailError, refetch: refetchProfile } = useQuery({
    queryKey: ["behavioralProfile", selectedAccountId],
    queryFn: () => (selectedAccountId ? api.behavioralProfile(selectedAccountId) : null),
    enabled: !!selectedAccountId,
  });

  // Chart data preparation for selected account
  const chartData = activeProfile?.full_timeline
    .filter((tx) => tx.currency === activeProfile.currency)
    .map((tx, index) => ({
      index: index + 1,
      amount: tx.amount,
      baseline: tx.volume_baseline,
    })) ?? [];

  return (
    <div className="p-6 space-y-6 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div
              style={{
                padding: "8px",
                borderRadius: "10px",
                background: "rgba(0,229,255,0.12)",
                border: "1px solid rgba(0,229,255,0.25)",
              }}
            >
              <Fingerprint size={22} style={{ color: "var(--accent-blue)" }} />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-text-primary">
              Dynamic Behavioral Profiling
            </h1>
            <span
              style={{
                fontSize: "11px",
                padding: "3px 8px",
                borderRadius: "6px",
                background: "rgba(168,85,247,0.15)",
                color: "#C084FC",
                border: "1px solid rgba(168,85,247,0.3)",
                fontWeight: 600,
              }}
            >
              EWMA Dynamic Baselining
            </span>
          </div>
          <p className="text-sm text-text-muted">
            Outgoing transaction baselines for{" "}
            <span className="text-text-primary font-medium">Volume</span>,{" "}
            <span className="text-text-primary font-medium">Frequency</span>, and{" "}
            <span className="text-text-primary font-medium">Transfer Basis</span> against an account&apos;s own historical norm.
          </p>
        </div>

        {/* Architectural Context Pill */}
        <div
          style={{
            padding: "8px 14px",
            borderRadius: "8px",
            background: "rgba(255,255,255,0.03)",
            border: "1px solid var(--border)",
            fontSize: "12px",
            color: "var(--text-muted)",
          }}
          className="flex items-center gap-2"
        >
          <Zap size={14} style={{ color: "var(--accent-amber)" }} />
          <span>Transaction history</span>
        </div>
      </div>

      {/* KPI Cards: 4 Tiers + Stats */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {/* Total Accounts */}
        <div className="card p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs uppercase tracking-wider text-text-muted">Profiled Accounts</span>
            <Layers size={15} className="text-text-muted" />
          </div>
          <div className="text-2xl font-bold font-mono text-text-primary">
            {stats ? formatNumber(stats.total_profiles) : "—"}
          </div>
          <div className="text-xs text-text-muted mt-1">
            Avg Score: <span className="font-mono text-text-primary">{stats?.avg_score ?? "—"}</span>
          </div>
        </div>

        {/* Trusted Tier */}
        <div className="card p-4 border-emerald-500/20 bg-emerald-500/5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs uppercase tracking-wider text-emerald-400">Trusted Tier</span>
            <ShieldCheck size={16} className="text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-400">
            {stats ? formatNumber(stats.trusted) : "—"}
          </div>
          <div className="text-xs text-text-muted mt-1">Score &lt; 25 (Normal drift)</div>
        </div>

        {/* Watch Tier */}
        <div className="card p-4 border-amber-500/20 bg-amber-500/5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs uppercase tracking-wider text-amber-400">Watch Tier</span>
            <Activity size={16} className="text-amber-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-amber-400">
            {stats ? formatNumber(stats.watch) : "—"}
          </div>
          <div className="text-xs text-text-muted mt-1">Score 25 – 49.9 (Mild delta)</div>
        </div>

        {/* Elevated Tier */}
        <div className="card p-4 border-orange-500/20 bg-orange-500/5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs uppercase tracking-wider text-orange-400">Elevated Tier</span>
            <TrendingUp size={16} className="text-orange-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-orange-400">
            {stats ? formatNumber(stats.elevated) : "—"}
          </div>
          <div className="text-xs text-text-muted mt-1">Score 50 – 74.9 (High surge)</div>
        </div>

        {/* High-Risk Tier */}
        <div className="card p-4 border-rose-500/20 bg-rose-500/5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs uppercase tracking-wider text-rose-400">High-Risk Tier</span>
            <ShieldAlert size={16} className="text-rose-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-rose-400">
            {stats ? formatNumber(stats.high_risk) : "—"}
          </div>
          <div className="text-xs text-rose-300/80 mt-1">
            Score &ge; 75
          </div>
        </div>
      </div>

      {/* CSV Upload Card */}
      <div
        className="card p-5"
        style={{
          background:
            "linear-gradient(135deg, rgba(0,229,255,0.07), rgba(168,85,247,0.09))",
          borderColor: "rgba(0,229,255,0.25)",
        }}
      >
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="space-y-3 min-w-0">
            <div className="flex items-center gap-2">
              <div
                style={{
                  padding: 8,
                  borderRadius: 10,
                  background: "rgba(0,229,255,0.14)",
                }}
              >
                <Database size={18} style={{ color: "var(--accent-blue)" }} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: "var(--text-primary)",
                    }}
                  >
                    Upload Transaction CSV for Dynamic Behavioral Model
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: "2px 6px",
                      borderRadius: 4,
                      background: "rgba(0,229,255,0.15)",
                      color: "var(--accent-blue)",
                      fontWeight: 600,
                    }}
                  >
                    Auto-Normalized
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Upload an IBM AML or NextGenAML CSV. Include a sender account, amount, and timestamp.
                  Bank columns are needed for the cross-bank factor.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                <CheckCircle2
                  size={12}
                  style={{
                    color: datasetStatus?.loaded
                      ? "var(--accent-green)"
                      : "var(--text-muted)",
                  }}
                />
                {datasetStatusLoading
                  ? "Checking dataset..."
                  : datasetStatusError
                    ? "Dataset unavailable"
                    : datasetStatus?.loaded
                      ? `${datasetStatus.rows.toLocaleString()} transactions (${datasetStatus.filename})`
                      : "No transactions loaded"}
              </span>
              <span
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                {datasetStatus?.accounts.toLocaleString() ?? "—"} accounts profiled
              </span>
              <span
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                style={{
                  background: "rgba(244,63,94,0.1)",
                  border: "1px solid rgba(244,63,94,0.25)",
                  color: "#FB7185",
                }}
              >
                {stats?.high_risk ?? "—"} High-Risk Tier
              </span>
              <span
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full"
                style={{
                  background: "rgba(249,115,22,0.1)",
                  border: "1px solid rgba(249,115,22,0.25)",
                  color: "#FB923C",
                }}
              >
                {stats?.elevated ?? "—"} Elevated Tier
              </span>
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

          <div className="flex flex-col gap-3 shrink-0 min-w-[280px]">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setSelectedFile(file);
                setUploadError(null);
                setUploadNotice(null);
              }}
              className="block w-full text-[12px] text-[var(--text-secondary)] file:mr-4 file:rounded-lg file:border-0 file:bg-[rgba(255,255,255,0.08)] file:px-4 file:py-2 file:text-[12px] file:font-semibold file:text-white hover:file:bg-[rgba(255,255,255,0.12)]"
            />

            <div className="flex items-center gap-2">
              <button
                className="btn-ghost flex items-center gap-2"
                style={{
                  padding: "8px 14px",
                  fontSize: 12,
                  minWidth: 160,
                  background: "rgba(0,229,255,0.12)",
                  borderColor: "rgba(0,229,255,0.3)",
                  color: "var(--accent-blue)",
                }}
                onClick={() => { if (selectedFile) uploadMutation.mutate(selectedFile); }}
                disabled={!selectedFile || uploadMutation.isPending}
              >
                {uploadMutation.isPending ? (
                  <Loader2 size={14} className="animate-spin-slow" />
                ) : (
                  <Upload size={14} />
                )}
                {uploadMutation.isPending
                  ? "Profiling & Baselining..."
                  : "Upload & Profile CSV"}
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
                  Select CSV to profile
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Area: Table + Selected Profile Drawer */}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left / Center Table (7 or 12 cols depending on drawer) */}
        <div className={selectedAccountId ? "lg:col-span-7" : "lg:col-span-12"}>
          <div className="card flex flex-col">
            {/* Filters Bar */}
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
              {/* Tier Filter Tabs */}
              <div className="flex items-center gap-1.5 p-1 rounded-lg bg-black/30 border border-border text-xs">
                {["all", "High-Risk", "Elevated", "Watch", "Trusted"].map((t) => (
                  <button
                    key={t}
                    onClick={() => setSelectedTier(t)}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                      selectedTier.toLowerCase() === t.toLowerCase()
                        ? "bg-accent-blue text-black font-semibold shadow-sm"
                        : "text-text-muted hover:text-text-primary"
                    }`}
                  >
                    {t === "all" ? "All Accounts" : t}
                  </button>
                ))}
              </div>

              {/* Search Box */}
              <div className="relative min-w-[220px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                <input
                  type="text"
                  placeholder="Search account ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg bg-black/20 border border-border text-text-primary focus:outline-none focus:border-accent-blue"
                />
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              {profilesLoading ? (
                <div className="p-8">
                  <LoadingState variant="skeleton" lines={8} />
                </div>
              ) : profilesError ? (
                <div className="p-8">
                  <ErrorCard
                    message={profilesError.message}
                    onRetry={() => void Promise.all([refetchProfiles(), refetchStats(), refetchDatasetStatus()])}
                  />
                </div>
              ) : profiles.length === 0 ? (
                <div className="p-12 text-center text-text-muted">
                  <AlertTriangle size={28} className="mx-auto mb-2 opacity-40" />
                  No accounts found matching current filters.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-black/20 text-[10px] uppercase tracking-wider text-text-muted">
                      <th className="py-3 px-4">Account ID</th>
                      <th className="py-3 px-4">Behavioral Score</th>
                      <th className="py-3 px-4">Tier</th>
                      <th className="py-3 px-4">Volume (vs EWMA)</th>
                      <th className="py-3 px-4">Frequency</th>
                      <th className="py-3 px-4">Transfer Basis</th>
                      <th className="py-3 px-4 text-center">Ground Truth</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-xs font-mono">
                    {profiles.map((p) => {
                      const isSelected = selectedAccountId === p.account_id;
                      const scoreColor = getScoreColor(p.behavioral_score);

                      return (
                        <tr
                          key={p.account_id}
                          onClick={() => setSelectedAccountId(p.account_id)}
                          className={`cursor-pointer transition-colors hover:bg-white/[0.03] ${
                            isSelected ? "bg-accent-blue/10 border-l-2 border-l-accent-blue" : ""
                          }`}
                        >
                          <td className="py-3 px-4 font-semibold text-text-primary">
                            {p.account_id}
                          </td>

                          {/* Behavioral Score Pill */}
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-sm" style={{ color: scoreColor }}>
                                {p.behavioral_score.toFixed(1)}
                              </span>
                              <div className="w-14 h-1.5 rounded-full bg-black/40 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${p.behavioral_score}%`,
                                    background: scoreColor,
                                  }}
                                />
                              </div>
                            </div>
                          </td>

                          {/* Tier Badge */}
                          <td className="py-3 px-4">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${getTierBadgeClass(p.tier)}`}>
                              {p.tier}
                            </span>
                          </td>

                          {/* Volume vs Baseline */}
                          <td className="py-3 px-4">
                            <div className="text-[11px] text-text-primary">
                              {p.latest_amount.toLocaleString(undefined, { maximumFractionDigits: 1 })} {p.currency}
                            </div>
                            <div className="text-[10px] text-text-muted">
                              Base: {p.volume_baseline.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                            </div>
                          </td>

                          {/* Frequency Velocity */}
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-1 text-[11px] text-text-primary">
                              <Clock size={11} className="text-text-muted" />
                              <span>{formatHours(p.latest_interval_hours)}</span>
                            </div>
                            <div className="text-[10px] text-text-muted">
                              Base: {formatHours(p.avg_interval_hours)}
                            </div>
                          </td>

                          {/* Basis Cross-Bank */}
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-1 text-[11px] text-text-primary">
                              <ArrowRightLeft size={11} className="text-text-muted" />
                              <span>{p.cross_bank_ratio === null ? "No bank data" : `${(p.cross_bank_ratio * 100).toFixed(0)}% Cross-Bank`}</span>
                            </div>
                            <div className="text-[10px] text-text-muted capitalize">
                              {p.primary_format}
                            </div>
                          </td>

                          {/* Laundering Label */}
                          <td className="py-3 px-4 text-center">
                            {p.is_laundering_flagged ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-500/20 text-red-400 border border-red-500/30">
                                Illicit Flag
                              </span>
                            ) : (
                              <span className="text-text-muted text-[10px]">
                                {p.is_laundering_flagged === null ? "Unlabeled" : "Unflagged"}
                              </span>
                            )}
                          </td>

                          {/* Inspect Button */}
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedAccountId(p.account_id);
                              }}
                              className="px-2.5 py-1 text-[11px] rounded bg-white/[0.06] hover:bg-accent-blue/20 hover:text-accent-blue transition-colors"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        {/* Right Detail Inspector Drawer (5 cols) */}
        {selectedAccountId && (
          <div className="lg:col-span-5">
            <AnimatePresence mode="wait">
              <motion.div
                key={selectedAccountId}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                transition={{ duration: 0.25 }}
                className="card p-5 space-y-5 sticky top-6"
              >
                {/* Header */}
                <div className="flex items-start justify-between border-b border-border pb-4">
                  <div>
                    <div className="text-xs text-text-muted uppercase tracking-wider">
                      Account Behavioral Profile
                    </div>
                    <div className="text-lg font-bold font-mono text-text-primary mt-0.5">
                      {selectedAccountId}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeProfile && (
                      <span className={`px-2.5 py-1 rounded text-xs font-semibold ${getTierBadgeClass(activeProfile.tier)}`}>
                        {activeProfile.tier}
                      </span>
                    )}
                    <button
                      onClick={() => setSelectedAccountId(null)}
                      aria-label="Close account behavioral profile"
                      className="p-1.5 rounded-lg hover:bg-white/10 text-text-muted hover:text-text-primary"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                {detailError ? (
                  <ErrorCard message={detailError.message} onRetry={() => void refetchProfile()} />
                ) : !activeProfile ? (
                  <LoadingState variant="skeleton" lines={6} />
                ) : (
                  <>
                    {/* Big Score Card */}
                    <div
                      style={{
                        padding: "14px",
                        borderRadius: "10px",
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid var(--border)",
                      }}
                      className="flex items-center justify-between"
                    >
                      <div>
                        <div className="text-xs text-text-muted">Composite Behavioral Score</div>
                        <div className="text-3xl font-bold font-mono mt-1" style={{ color: getScoreColor(activeProfile.behavioral_score) }}>
                          {activeProfile.behavioral_score.toFixed(1)}
                          <span className="text-xs font-normal text-text-muted ml-1">/ 100</span>
                        </div>
                      </div>
                      <div className="text-right text-xs text-text-muted">
                        <div>Total Transactions: <span className="font-mono text-text-primary">{activeProfile.total_transactions}</span></div>
                        <div>Channel: <span className="font-mono text-text-primary">{activeProfile.primary_format}</span></div>
                      </div>
                    </div>

                    {/* 3 Core Factors Breakdown */}
                    <div className="space-y-3">
                      <div className="text-xs font-semibold text-text-muted uppercase tracking-wider">
                        Dynamic Factor Deviations
                      </div>

                      {/* Factor 1: Volume */}
                      <div className="p-3 rounded-lg bg-black/20 border border-border">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-medium text-text-primary flex items-center gap-1.5">
                            <TrendingUp size={13} style={{ color: "var(--accent-blue)" }} />
                            Volume Factor
                          </span>
                          <span className="font-mono font-bold" style={{ color: getScoreColor(activeProfile.factors.volume.score) }}>
                            {activeProfile.factors.volume.score}%
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-text-muted mt-2 pt-2 border-t border-border/50">
                          <div>
                            <div>Latest:</div>
                            <div className="text-text-primary font-semibold">{activeProfile.factors.volume.current.toLocaleString()}</div>
                          </div>
                          <div>
                            <div>EWMA Base:</div>
                            <div className="text-text-primary font-semibold">{activeProfile.factors.volume.baseline.toLocaleString()}</div>
                          </div>
                          <div>
                            <div>Z-Score:</div>
                            <div className="text-text-primary font-semibold">{activeProfile.factors.volume.z_score.toFixed(1)}σ</div>
                          </div>
                        </div>
                      </div>

                      {/* Factor 2: Frequency */}
                      <div className="p-3 rounded-lg bg-black/20 border border-border">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-medium text-text-primary flex items-center gap-1.5">
                            <Clock size={13} style={{ color: "var(--accent-amber)" }} />
                            Frequency Factor (Velocity)
                          </span>
                          <span className="font-mono font-bold" style={{ color: getScoreColor(activeProfile.factors.frequency.score) }}>
                            {activeProfile.factors.frequency.score}%
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[10px] font-mono text-text-muted mt-2 pt-2 border-t border-border/50">
                          <div>
                            <div>Latest Gap:</div>
                            <div className="text-text-primary font-semibold">{formatHours(activeProfile.factors.frequency.current_interval_hours)}</div>
                          </div>
                          <div>
                            <div>Rolling Base Gap:</div>
                            <div className="text-text-primary font-semibold">{formatHours(activeProfile.factors.frequency.baseline_hours)}</div>
                          </div>
                        </div>
                      </div>

                      {/* Factor 3: Basis */}
                      <div className="p-3 rounded-lg bg-black/20 border border-border">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-medium text-text-primary flex items-center gap-1.5">
                            <ArrowRightLeft size={13} style={{ color: "var(--accent-purple)" }} />
                            Basis Factor (Cross-Bank Shift)
                          </span>
                          <span className="font-mono font-bold" style={{ color: getScoreColor(activeProfile.factors.basis.score ?? 0) }}>
                            {activeProfile.factors.basis.score === null ? "—" : `${activeProfile.factors.basis.score}%`}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[10px] font-mono text-text-muted mt-2 pt-2 border-t border-border/50">
                          <div>
                            <div>Cross-Bank Ratio:</div>
                            <div className="text-text-primary font-semibold">
                              {activeProfile.cross_bank_ratio === null ? "—" : `${(activeProfile.cross_bank_ratio * 100).toFixed(0)}%`}
                            </div>
                          </div>
                          <div>
                            <div>Latest Cross-Bank:</div>
                            <div className="text-text-primary font-semibold">
                              {activeProfile.factors.basis.latest_is_cross_bank === null
                                ? "No bank data"
                                : activeProfile.factors.basis.latest_is_cross_bank ? "Yes" : "No"}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* EWMA Time-Series Curve */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-text-muted">
                        <span className="font-semibold uppercase tracking-wider">EWMA Volume Tracking</span>
                        <span>{activeProfile.currency || "Amount"} vs Baseline</span>
                      </div>
                      <div className="h-44 w-full bg-black/20 rounded-lg p-2 border border-border">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={chartData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                            <XAxis dataKey="index" stroke="var(--text-muted)" fontSize={10} />
                            <YAxis stroke="var(--text-muted)" fontSize={10} tickFormatter={(v) => v > 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)} />
                            <Tooltip
                              contentStyle={{ background: "#111", borderColor: "var(--border)", fontSize: "11px" }}
                              formatter={(value, name) => [
                                Number(value).toLocaleString(),
                                name === "amount" ? "Actual Amount" : "EWMA Baseline",
                              ]}
                            />
                            <Area
                              type="monotone"
                              dataKey="amount"
                              stroke="var(--accent-blue)"
                              fill="rgba(0,229,255,0.15)"
                              strokeWidth={1.5}
                            />
                            <Line
                              type="monotone"
                              dataKey="baseline"
                              stroke="#A855F7"
                              strokeWidth={2}
                              dot={false}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* Recent Transaction Audit Trail */}
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-text-muted uppercase tracking-wider">
                        Recent Transaction Deviations
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {activeProfile.recent_transactions.slice(-5).reverse().map((t, i) => (
                          <div
                            key={i}
                            className="p-2.5 rounded bg-white/[0.02] border border-border text-[11px] font-mono flex items-center justify-between"
                          >
                            <div>
                              <div className="text-text-primary font-semibold">
                                {t.amount.toLocaleString()} {t.currency} <span className="text-[10px] text-text-muted">({t.payment_format})</span>
                              </div>
                              <div className="text-[10px] text-text-muted">{t.timestamp}</div>
                            </div>
                            <div className="text-right">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${getTierBadgeClass(t.tier)}`}>
                                Score: {t.composite_score}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}
