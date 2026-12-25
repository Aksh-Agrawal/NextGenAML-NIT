"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, Bell, LogOut, Sliders, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { signOut } from "@/components/SessionGuard";
import { ThemeToggle } from "@/components/ThemeToggle";

export function Topbar() {
  const [showAlerts, setShowAlerts] = useState(false);
  const [threshold, setThreshold] = useState(0.7);
  const [showThreshold, setShowThreshold] = useState(false);
  const alertRef = useRef<HTMLDivElement>(null);
  const thresholdRef = useRef<HTMLDivElement>(null);
  const alertButtonRef = useRef<HTMLButtonElement>(null);
  const thresholdButtonRef = useRef<HTMLButtonElement>(null);

  const { data: alerts = [] } = useQuery({
    queryKey: ["alerts", threshold],
    queryFn: () => api.alerts(threshold, 20),
    refetchInterval: 5_000,
    staleTime: 0,
  });

  const { isSuccess: online } = useQuery({
    queryKey: ["bankStatus"],
    queryFn: api.bankStatus,
    refetchInterval: 30_000,
  });

  const criticalCount = alerts.filter((alert) => alert.risk_score >= 75).length;
  const thresholdLabel = `${(threshold * 100).toFixed(0)}%`;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target;
      if (target instanceof Node && !alertRef.current?.contains(target)) {
        setShowAlerts(false);
      }
      if (target instanceof Node && !thresholdRef.current?.contains(target)) {
        setShowThreshold(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  return (
    <div
      className="workspace-tools"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (showAlerts) {
          setShowAlerts(false);
          alertButtonRef.current?.focus();
        } else if (showThreshold) {
          setShowThreshold(false);
          thresholdButtonRef.current?.focus();
        }
      }}
    >
      <div className="workspace-health" data-online={online} role="status">
        <span className="status-dot" aria-hidden="true" />
        <span>{online ? "System online" : "Checking system"}</span>
      </div>

      <ThemeToggle />

      <div className="workspace-tool" ref={thresholdRef}>
        <button
          type="button"
          id="threshold-btn"
          ref={thresholdButtonRef}
          className="btn-ghost workspace-tool-button"
          aria-label={`Alert threshold ${thresholdLabel}`}
          aria-expanded={showThreshold}
          aria-controls={showThreshold ? "alert-threshold-panel" : undefined}
          onClick={() => {
            setShowAlerts(false);
            setShowThreshold(!showThreshold);
          }}
        >
          <Sliders size={15} aria-hidden="true" />
          {thresholdLabel}
        </button>
        {showThreshold && (
          <div className="workspace-popover workspace-threshold" id="alert-threshold-panel">
            <label htmlFor="alert-threshold">Alert threshold</label>
            <input
              id="alert-threshold"
              type="range"
              min={0.1}
              max={0.99}
              step={0.01}
              value={threshold}
              aria-valuetext={thresholdLabel}
              onChange={(event) => setThreshold(parseFloat(event.target.value))}
            />
            <div className="workspace-threshold-values" aria-hidden="true">
              <span>10%</span>
              <strong>{thresholdLabel}</strong>
              <span>99%</span>
            </div>
          </div>
        )}
      </div>

      <div className="workspace-tool" ref={alertRef}>
        <button
          type="button"
          id="alert-bell-btn"
          ref={alertButtonRef}
          className="btn-icon workspace-tool-button"
          aria-label="Live alerts"
          aria-expanded={showAlerts}
          aria-controls={showAlerts ? "live-alerts-panel" : undefined}
          onClick={() => {
            setShowThreshold(false);
            setShowAlerts(!showAlerts);
          }}
        >
          <Bell size={16} aria-hidden="true" />
          {alerts.length > 0 && (
            <span className="workspace-alert-count" aria-hidden="true">
              {alerts.length > 99 ? "99+" : alerts.length}
            </span>
          )}
        </button>

        {showAlerts && (
          <section className="workspace-popover workspace-alerts" id="live-alerts-panel" aria-labelledby="live-alerts-title">
            <div className="workspace-popover-heading">
              <h2 id="live-alerts-title">Live alerts</h2>
              <span>{criticalCount} critical</span>
              <button
                type="button"
                className="btn-icon"
                aria-label="Close alerts"
                onClick={() => {
                  setShowAlerts(false);
                  alertButtonRef.current?.focus();
                }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="workspace-alert-list">
              {alerts.slice(0, 10).map((alert, index) => {
                const tone = alert.risk_score >= 75 ? "high" : alert.risk_score >= 50 ? "medium" : "low";

                return (
                  <div key={alert.account_id + index} className="alert-entry">
                    <div className="workspace-alert-detail">
                      <div>{alert.account_id}</div>
                      <p title={alert.pattern_detected}>{alert.pattern_detected}</p>
                    </div>
                    <span className={`soft-tag soft-tag-${tone}`}>
                      {alert.risk_score.toFixed(0)}
                    </span>
                  </div>
                );
              })}
              {alerts.length === 0 && (
                <div className="workspace-alert-empty">
                  <Activity size={24} aria-hidden="true" />
                  No alerts at current threshold
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      <div className="workspace-tool">
        <button
          type="button"
          className="btn-icon workspace-tool-button"
          aria-label="Sign out"
          title="Sign out"
          onClick={() => void signOut("/bank-signin")}
        >
          <LogOut size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
