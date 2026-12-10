"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatAmount } from "@/lib/utils";

const calendarMonths = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const riskLevels = [
  { key: "critical", label: "Critical", color: "var(--accent-red)" },
  { key: "high", label: "High", color: "var(--accent-amber)" },
  { key: "medium", label: "Medium", color: "var(--risk-medium)" },
  { key: "low", label: "Low", color: "var(--accent-green)" },
] as const;

const compactNumber = new Intl.NumberFormat("en-IN", {
  notation: "compact",
  maximumFractionDigits: 1,
});

interface DashboardAnalyticsProps {
  trends?: Record<string, number>;
  riskDistribution?: Record<string, number>;
  trendsLoading: boolean;
  riskLoading: boolean;
}

export function DashboardAnalytics({
  trends,
  riskDistribution,
  trendsLoading,
  riskLoading,
}: DashboardAnalyticsProps) {
  const trend = calendarMonths.flatMap((period) => {
    const value = trends?.[period];
    return typeof value === "number" ? [{ period, value }] : [];
  });
  const risks = riskLevels.map((level) => ({
    ...level,
    value: riskDistribution?.[level.key] ?? 0,
  }));
  const total = risks.reduce((sum, risk) => sum + risk.value, 0);
  const slices = total > 0
    ? risks.filter((risk) => risk.value > 0)
    : [{ key: "empty", value: 1, color: "var(--border)" }];

  return (
    <div className="financial-dashboard-analysis">
      <section className="card" aria-labelledby="transaction-trend-title">
        <h2 id="transaction-trend-title">Monthly Transaction Volume</h2>
        {trend.length > 0 ? (
          <div className="financial-dashboard-chart">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={trend} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="period"
                  axisLine={false}
                  tickLine={false}
                  tickMargin={8}
                  tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                />
                <YAxis
                  width={52}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                  tickFormatter={(value: number) => compactNumber.format(value)}
                />
                <Tooltip
                  cursor={{ stroke: "var(--border-hover)" }}
                  contentStyle={{ background: "var(--bg-overlay)", borderColor: "var(--border)", borderRadius: 8 }}
                  labelStyle={{ color: "var(--text-secondary)" }}
                  formatter={(value) => typeof value === "number" ? formatAmount(value) : String(value ?? "")}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  name="Volume"
                  stroke="var(--accent-ink)"
                  strokeWidth={2.5}
                  fill="var(--parchment)" fillOpacity={1}
                  dot={trend.length === 1}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="financial-dashboard-empty">
            {trendsLoading ? "Loading transaction trends…" : "No transaction trend available."}
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="risk-distribution-title">
        <h2 id="risk-distribution-title">Risk Distribution</h2>
        {riskLoading ? (
          <p className="financial-dashboard-empty">Loading risk distribution…</p>
        ) : (
          <div className="financial-dashboard-risk">
            <div className="financial-dashboard-ring" aria-hidden="true">
              <PieChart width={150} height={150}>
                <Pie
                  data={slices}
                  dataKey="value"
                  innerRadius={49}
                  outerRadius={69}
                  startAngle={90}
                  endAngle={-270}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {slices.map((risk) => (
                    <Cell key={risk.key} fill={risk.color} />
                  ))}
                </Pie>
              </PieChart>
              <div className="financial-dashboard-ring-total">
                {compactNumber.format(total)}
                <small>Accounts</small>
              </div>
            </div>
            <ul className="financial-dashboard-legend" aria-label="Accounts by risk level">
              {risks.map((risk) => (
                <li key={risk.key}>
                  <span className="status-dot" style={{ backgroundColor: risk.color }} aria-hidden="true" />
                  {risk.label}
                  <b>{risk.value.toLocaleString("en-IN")}</b>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
