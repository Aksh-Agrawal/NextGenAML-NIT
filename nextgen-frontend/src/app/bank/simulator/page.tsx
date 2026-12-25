"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity,
  Radio,
  PlayCircle,
  ScrollText,
  UserPlus,
} from "lucide-react";
import { api, type SimulatorStreamState } from "@/lib/api";
import { useLiveTransactions } from "@/lib/useLiveTransactions";
import { LoadingState } from "@/components/ui";
import { LiveStats } from "@/components/simulator/LiveStats";
import { LiveGraph } from "@/components/simulator/LiveGraph";
import { LiveTimeline } from "@/components/simulator/LiveTimeline";
import { StreamControls } from "@/components/simulator/StreamControls";
import { PresetPicker } from "@/components/simulator/PresetPicker";
import { HistoryTable } from "@/components/simulator/HistoryTable";
import { AlertToast } from "@/components/simulator/AlertToast";

export default function SimulatorPage() {
  const {
    txns,
    stats,
    connected,
    latestAlert,
    pushEnvelope,
    consumeLatestAlert,
  } = useLiveTransactions();

  const { data: accounts = [], isLoading: loadingAccounts } = useQuery({
    queryKey: ["simulatorAccounts"],
    queryFn: api.simulatorAccounts,
    refetchInterval: 2_000,
  });

  const { data: presetsData, isLoading: loadingPresets } = useQuery({
    queryKey: ["simulatorPresets"],
    queryFn: api.simulatorPresets,
    staleTime: 60_000,
  });

  const [busy, setBusy] = useState(false);
  const [presetError, setPresetError] = useState("");
  const [streamStatus, setStreamStatus] = useState<SimulatorStreamState | null>(
    null,
  );

  useEffect(() => {
    if (stats?.stream && stats.stream.state !== streamStatus?.state) {
      setStreamStatus(stats.stream);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats?.stream]);

  const handlePresetRun = async (preset: string) => {
    setBusy(true);
    setPresetError("");
    try {
      pushEnvelope(await api.simulatorSimulate({ preset }));
    } catch {
      setPresetError("Couldn't run this scenario. Check that the API is running, then try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleStreamAction = async (
    action: "start" | "pause" | "resume" | "stop",
    tps: number,
    preset: string,
  ) => {
    try {
      const res = preset
        ? await api.simulatorPreset(preset, action, tps)
        : await api.simulatorStream(action, tps, preset || undefined);
      setStreamStatus(res);
    } catch {
      /* ignore */
    }
  };

  if (loadingAccounts && accounts.length === 0) {
    return <LoadingState variant="skeleton" lines={10} className="p-6" />;
  }

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700 }}>
            Traffic simulator
          </h1>
          <p style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 2 }}>
            Generate payments between demo accounts and watch them being scored
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div
            className="live-dot"
            style={
              connected
                ? { background: "var(--accent-green)", boxShadow: "0 0 8px var(--accent-green)" }
                : { background: "var(--accent-amber)", boxShadow: "0 0 8px var(--accent-amber)" }
            }
          />
          <span
            style={{
              fontSize: 11,
              color: connected ? "var(--accent-green)" : "var(--accent-amber)",
              fontFamily: "JetBrains Mono, monospace",
              fontWeight: 600,
            }}
          >
            {connected ? "LIVE · STREAMING" : "CONNECTING..."}
          </span>
        </div>
      </div>

      {/* Live stats */}
      <LiveStats stats={stats} />

      <div className="grid gap-4 lg:grid-cols-[minmax(20.5rem,1fr)_minmax(0,2fr)]">
        {/* Left column – stream */}
        <div className="min-w-0 space-y-4">
          <motion.div
            className="card p-4"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
          >
            <div className="flex items-center gap-2 mb-3">
              <Radio size={14} style={{ color: "var(--accent-blue)" }} />
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                Stream Engine
              </span>
            </div>
            <StreamControls
              status={streamStatus ?? stats?.stream ?? null}
              tpsOptions={presetsData?.tps_options ?? [1, 5, 10, 50, 100]}
              presets={presetsData?.presets ?? []}
              onAction={handleStreamAction}
              busy={busy}
            />
          </motion.div>
        </div>

        {/* Right column – graph + timeline */}
        <div className="min-w-0 space-y-4">
          <motion.div
            className="card"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b" style={{ borderColor: "var(--border)" }}>
              <div className="flex items-center gap-2">
                <Activity size={14} style={{ color: "var(--accent-blue)" }} />
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  Live Transaction Network
                </span>
              </div>
              <span
                style={{
                  fontSize: 10,
                  color: "var(--text-muted)",
                  fontFamily: "JetBrains Mono, monospace",
                }}
              >
                grows with every payment
              </span>
            </div>
            <LiveGraph accounts={accounts} txns={txns} height={360} />
          </motion.div>

          <motion.div
            className="card"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 }}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b" style={{ borderColor: "var(--border)" }}>
              <div className="flex items-center gap-2">
                <ScrollText size={14} style={{ color: "var(--accent-purple)" }} />
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  Live Timeline
                </span>
              </div>
              <span
                style={{
                  fontSize: 10,
                  color: "var(--text-muted)",
                  fontFamily: "JetBrains Mono, monospace",
                }}
              >
                {txns.length} recent
              </span>
            </div>
            <LiveTimeline txns={txns} height={280} />
          </motion.div>
        </div>
      </div>

      {/* Preset picker */}
      <motion.div
        className="card p-4"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.16 }}
      >
        <div className="flex items-center gap-2 mb-3">
          <PlayCircle size={14} style={{ color: "var(--accent-amber)" }} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            Inject Fraud Scenario
          </span>
          <span
            style={{
              fontSize: 10,
              color: "var(--text-muted)",
              marginLeft: "auto",
            }}
          >
            fire a single preset-driven transaction through the pipeline
          </span>
        </div>
        {loadingPresets ? (
          <LoadingState variant="pulse" />
        ) : (
          <PresetPicker presets={presetsData?.presets ?? []} busy={busy} onRun={handlePresetRun} />
        )}
        {presetError && <p role="alert" style={{ color: "var(--accent-red)", marginTop: 8, fontSize: 12 }}>{presetError}</p>}
      </motion.div>

      {/* History table */}
      <motion.div
        className="card p-4"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
      >
        <div className="flex items-center gap-2 mb-3">
          <UserPlus size={14} style={{ color: "var(--accent-green)" }} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            Simulator Ledger
          </span>
          <span
            style={{
              fontSize: 10,
              color: "var(--text-muted)",
              marginLeft: "auto",
            }}
          >
            full history with filters + pagination
          </span>
        </div>
        <HistoryTable />
      </motion.div>

      {/* Alert toast */}
      <AlertToast alert={latestAlert} onDismiss={consumeLatestAlert} />
    </div>
  );
}
