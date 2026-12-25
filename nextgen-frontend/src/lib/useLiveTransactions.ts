"use client";

import { useEffect, useRef, useState } from "react";
import {
  api,
  API_BASE,
  type LiveEnvelope,
  type SimulatorAlert,
  type SimulatorHistoryItem,
  type SimulatorStats,
} from "./api";

/**
 * Derive the WebSocket push URL from the configured HTTP API base so the
 * simulator page works against any backend (localhost or the hosted API).
 */
export function wsUrl(): string {
  return (API_BASE || window.location.origin).replace(/^http/, "ws") + "/ws/live";
}

const MAX_TXNS = 200;
const MAX_ALERTS = 50;

function toLiveTxn(env: LiveEnvelope): SimulatorHistoryItem {
  const t = env.transaction;
  const r = env.tx_risk;
  return {
    ...t,
    risk_score: r?.score ?? 0,
    risk_level: r?.level ?? "low",
    flags: r?.flags ?? [],
    reason: r?.reason ?? "",
    sender_risk: env.risk?.sender?.risk_score ?? 0,
    receiver_risk: env.risk?.receiver?.risk_score ?? 0,
  };
}

/**
 * Subscribe to the live simulator stream over WebSocket, with exponential
 * backoff reconnects and a lightweight HTTP polling fallback so the page
 * still updates when the socket is unavailable.
 */
export function useLiveTransactions() {
  const [txns, setTxns] = useState<SimulatorHistoryItem[]>([]);
  const [stats, setStats] = useState<SimulatorStats | null>(null);
  const [alerts, setAlerts] = useState<SimulatorAlert[]>([]);
  const [connected, setConnected] = useState(false);
  const [latestAlert, setLatestAlert] = useState<SimulatorAlert | null>(null);

  const txnsRef = useRef<SimulatorHistoryItem[]>([]);
  const alertsRef = useRef<SimulatorAlert[]>([]);
  const connectedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const retriesRef = useRef(0);
  const aliveRef = useRef(true);

  const mergeTransactions = (items: SimulatorHistoryItem[]) => {
    const recent = new Map(txnsRef.current.map((t) => [t.transaction_id, t]));
    let changed = false;
    for (const item of items) {
      const previous = recent.get(item.transaction_id);
      if (previous && (previous.status === item.status || !["pending_voice", "under_review"].includes(previous.status))) {
        continue;
      }
      recent.set(item.transaction_id, item);
      changed = true;
    }
    if (!changed) return false;
    txnsRef.current = [...recent.values()]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, MAX_TXNS);
    setTxns(txnsRef.current);
    return true;
  };

  const pushEnvelope = (env: LiveEnvelope) => {
    if (!mergeTransactions([toLiveTxn(env)])) return;
    if (env.stats) {
      setStats(env.stats);
    }
    if (env.alert) {
      alertsRef.current = [
        env.alert,
        ...alertsRef.current.filter((a) => a.id !== env.alert!.id),
      ].slice(0, MAX_ALERTS);
      setAlerts(alertsRef.current);
      setLatestAlert(env.alert);
    }
  };

  const refreshStats = async () => {
    try {
      const s = await api.simulatorStats();
      setStats(s);
    } catch {
      /* backend unreachable – ignore */
    }
  };

  useEffect(() => {
    aliveRef.current = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const refreshHistory = async () => {
      try {
        const res = await api.simulatorHistory({ limit: MAX_TXNS });
        if (!disposed) mergeTransactions(res.items);
      } catch {
        /* backend unreachable - retry during polling */
      }
    };

    const connect = () => {
      if (!aliveRef.current) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        schedule();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        retriesRef.current = 0;
        connectedRef.current = true;
        setConnected(true);
        void refreshHistory();
      };
      ws.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data as string) as LiveEnvelope;
          if (data.type === "NEW_TRANSACTION" || data.type === "PAYMENT_DECIDED") {
            pushEnvelope(data);
          }
        } catch {
          /* non-JSON heartbeat – ignore */
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        connectedRef.current = false;
        setConnected(false);
        if (aliveRef.current) schedule();
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      };
    };

    const schedule = () => {
      const delay = Math.min(15_000, 1000 * 2 ** retriesRef.current);
      retriesRef.current += 1;
      timer = setTimeout(connect, delay);
    };

    connect();
    void refreshHistory();

    // Catch-up / fallback polling
    const poll = setInterval(async () => {
      await refreshStats();
      if (!connectedRef.current) await refreshHistory();
    }, 4_000);

    return () => {
      disposed = true;
      aliveRef.current = false;
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const consumeLatestAlert = () => setLatestAlert(null);

  return {
    txns,
    stats,
    alerts,
    connected,
    latestAlert,
    pushEnvelope,
    consumeLatestAlert,
    refreshStats,
  };
}
