"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity,
  Smartphone,
  PhoneCall,
  Radio,
  PlayCircle,
  ScrollText,
  UserPlus,
} from "lucide-react";
import { api, type LiveEnvelope, type SimulatorStreamState, type VoiceConfirmation } from "@/lib/api";
import { useLiveTransactions } from "@/lib/useLiveTransactions";
import { LoadingState } from "@/components/ui";
import { UpiPhone, type PayResult } from "@/components/simulator/UpiPhone";
import { LiveStats } from "@/components/simulator/LiveStats";
import { LiveGraph } from "@/components/simulator/LiveGraph";
import { LiveTimeline } from "@/components/simulator/LiveTimeline";
import { StreamControls } from "@/components/simulator/StreamControls";
import { PresetPicker } from "@/components/simulator/PresetPicker";
import { HistoryTable } from "@/components/simulator/HistoryTable";
import { VoiceEnrollment } from "@/components/simulator/VoiceEnrollment";
import { AlertToast } from "@/components/simulator/AlertToast";
import { formatAmount } from "@/lib/utils";

const browserCallsKey = ["simulatorBrowserVoicePending"];

function paymentError(error: unknown): string {
  const detail = /^API error \d+: \{"detail":"(.*)"\}$/.exec(error instanceof Error ? error.message : "")?.[1];
  return detail ?? `Payment error: ${String(error)}`;
}

export default function SimulatorPage() {
  const queryClient = useQueryClient();
  const {
    txns,
    stats,
    connected,
    latestAlert,
    pushEnvelope,
    consumeLatestAlert,
  } = useLiveTransactions();

  const { data: accounts = [], isLoading: loadingAccounts, refetch: refreshAccounts } = useQuery({
    queryKey: ["simulatorAccounts"],
    queryFn: api.simulatorAccounts,
    refetchInterval: 2_000,
  });

  const { data: presetsData, isLoading: loadingPresets } = useQuery({
    queryKey: ["simulatorPresets"],
    queryFn: api.simulatorPresets,
    staleTime: 60_000,
  });

  const [selectedId, setSelectedId] = useState<string>("");
  const [recipientId, setRecipientId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [payResult, setPayResult] = useState<PayResult | null>(null);
  const [checkingCall, setCheckingCall] = useState<VoiceConfirmation | null>(null);
  const [voiceTestId, setVoiceTestId] = useState<string>("");
  const [streamStatus, setStreamStatus] = useState<SimulatorStreamState | null>(
    null,
  );

  const { data: pendingCalls = [], refetch: refreshCalls } = useQuery({
    queryKey: browserCallsKey,
    queryFn: api.browserVoicePending,
    refetchInterval: 2_000,
  });
  const pendingInPhone = useMemo(() => {
    const finishedCalls = new Set(
      txns.filter((tx) => tx.status !== "pending_voice_confirmation").map((tx) => tx.confirmation_id),
    );
    return pendingCalls.filter((call) => !finishedCalls.has(call.confirmation_id));
  }, [pendingCalls, txns]);

  useEffect(() => {
    if (accounts.length > 0) {
      setSelectedId((cur) => cur || accounts[0].account_id);
      setRecipientId((cur) => {
        if (cur && cur !== selectedId && accounts.some((a) => a.account_id === cur)) {
          return cur;
        }
        const other = accounts.find((a) => a.account_id !== selectedId);
        return other?.account_id ?? "";
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, selectedId]);

  useEffect(() => {
    if (stats?.stream && stats.stream.state !== streamStatus?.state) {
      setStreamStatus(stats.stream);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats?.stream]);

  const selected = useMemo(
    () => accounts.find((a) => a.account_id === selectedId) ?? null,
    [accounts, selectedId],
  );
  const recipients = accounts.filter((a) => a.account_id !== selectedId);

  const showPaymentResult = async (env: LiveEnvelope) => {
    pushEnvelope(env);
    const tx = env.transaction;
    if (tx.status === "pending_voice_confirmation") {
      setPayResult(null);
      await refreshCalls();
      return;
    }
    const settled = tx.status === "success";
    setPayResult({
      ok: settled,
      message: settled
        ? `${formatAmount(tx.amount)} sent to ${tx.receiver}`
        : tx.failure_reason || "Payment failed",
    });
    if (settled) await refreshAccounts();
  };

  const handlePay = async (amount: number) => {
    if (!selected || !recipientId || busy) return;
    setBusy(true);
    setPayResult(null);
    try {
      const env = await api.simulatorPay({
        sender: selected.account_id,
        receiver: recipientId,
        amount,
        remark: "Phone pay",
        channel: "UPI",
      });
      await showPaymentResult(env);
    } catch (error) {
      setPayResult({ ok: false, message: paymentError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleVoiceDecided = async (id: string, env: LiveEnvelope) => {
    await queryClient.cancelQueries({ queryKey: browserCallsKey });
    queryClient.setQueryData<VoiceConfirmation[]>(browserCallsKey, (calls) =>
      calls?.filter((call) => call.confirmation_id !== id),
    );
    setCheckingCall(null);
    await showPaymentResult(env);
  };

  const handleVoiceCancel = async (id: string) => {
    let env: LiveEnvelope;
    try {
      env = await api.voiceConfirm(id, false);
    } catch {
      throw new Error("Couldn't cancel the payment. Try again.");
    }
    await handleVoiceDecided(id, env);
  };

  const voiceTestAccounts = accounts.filter((a) => a.risk_score >= 70);
  const voiceTestSender = voiceTestId || voiceTestAccounts[0]?.account_id;
  const handleVoiceTest = async () => {
    const testRecipient = accounts.find((a) => a.account_id !== voiceTestSender)?.account_id;
    if (!voiceTestSender || !testRecipient) return;
    setBusy(true);
    setPayResult(null);
    try {
      const env = await api.simulatorPay({
        sender: voiceTestSender,
        receiver: testRecipient,
        amount: 550_001,
        remark: "Voice Test Trigger",
        channel: "UPI",
      });
      await showPaymentResult(env);
    } catch (error) {
      setPayResult({ ok: false, message: paymentError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handlePresetRun = async (preset: string) => {
    setBusy(true);
    try {
      await showPaymentResult(await api.simulatorSimulate({ preset }));
    } catch (error) {
      setPayResult({ ok: false, message: `Simulation error: ${String(error)}` });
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
            UPI Transaction Simulator
          </h1>
          <p style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 2 }}>
            Real-time dummy payments · live fraud-scoring pipeline · WebSocket push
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

      <div className={`grid gap-4 ${checkingCall || pendingInPhone.length
        ? "lg:grid-cols-[minmax(36rem,3fr)_minmax(0,2fr)]"
        : "lg:grid-cols-[minmax(20.5rem,1fr)_minmax(0,2fr)]"}`}>
        {/* Left column – phone + stream */}
        <div className="min-w-0 space-y-4">
          <motion.div
            className="card p-4"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <div className="flex items-center gap-2 mb-4">
              <Smartphone size={14} style={{ color: "var(--accent-purple)" }} />
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                UPI Phone
              </span>
            </div>

            {/* Sender selector */}
            <div className="mb-3">
              <label
                style={{
                  fontSize: 10,
                  color: "var(--text-muted)",
                  display: "block",
                  marginBottom: 4,
                  textTransform: "uppercase",
                  letterSpacing: "0.6px",
                }}
              >
                Paying from
              </label>
              <select
                className="select-dark"
                style={{ width: "100%" }}
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {accounts.length === 0 && <option value="">No accounts</option>}
                {accounts.map((a) => (
                  <option key={a.account_id} value={a.account_id}>
                    {a.name} (ID: {a.account_id})
                  </option>
                ))}
              </select>
            </div>

            {/* Recipient selector */}
            <div className="mb-3">
              <label
                style={{
                  fontSize: 10,
                  color: "var(--text-muted)",
                  display: "block",
                  marginBottom: 4,
                  textTransform: "uppercase",
                  letterSpacing: "0.6px",
                }}
              >
                Paying to
              </label>
              <select
                className="select-dark"
                style={{ width: "100%" }}
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
              >
                {recipients.length === 0 && <option value="">No recipients</option>}
                {recipients.map((a) => (
                  <option key={a.account_id} value={a.account_id}>
                    {a.name} (ID: {a.account_id})
                  </option>
                ))}
              </select>
            </div>

            <UpiPhone
              account={selected}
              connected={connected}
              busy={busy}
              lastResult={payResult}
              onPay={handlePay}
              voiceCall={checkingCall ?? pendingInPhone[0]}
              pendingCallCount={pendingInPhone.length}
              onVoiceDecided={handleVoiceDecided}
              onVoiceCancel={handleVoiceCancel}
              onVoiceChecking={setCheckingCall}
            />
          </motion.div>

          {selected && <VoiceEnrollment key={selected.account_id} account={selected} />}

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
      </motion.div>


      {/* Voice Auth Test node */}
      <motion.div
        className="card p-4"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.18 }}
      >
        <div className="flex items-center gap-2 mb-3">
          <PhoneCall size={14} style={{ color: "var(--accent-purple)" }} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            Trigger Voice Call
          </span>
          <span
            style={{
              fontSize: 10,
              color: "var(--text-muted)",
              marginLeft: "auto",
            }}
          >
            test the browser call with a high-value payment
          </span>
        </div>
        <div className="flex items-center gap-4">
          <select
            className="select-dark"
            style={{ width: "200px" }}
            value={voiceTestSender ?? ""}
            onChange={(e) => setVoiceTestId(e.target.value)}
          >
            {voiceTestAccounts.map((a) => (
              <option key={a.account_id} value={a.account_id}>
                {a.name} (ID: {a.account_id})
              </option>
            ))}
          </select>
          <button
            className="btn-primary"
            onClick={handleVoiceTest}
            disabled={busy || !voiceTestSender}
          >
            Trigger Call
          </button>
        </div>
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
