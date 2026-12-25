"use client";

import { useState } from "react";
import type { AccountSummary } from "@/lib/api";
import { formatPaise } from "@/lib/utils";

// The dates are already days in India, so they are read and shown without any time-zone shift.
const dayName = (date: string) =>
  new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** One bar for each day. Tap, hover or focus a bar to read its amount. */
export function SpendingTrend({ trend }: { trend: AccountSummary["trend"] }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const highest = Math.max(...trend.map((day) => day.amount_paise), 1);
  const total = trend.reduce((sum, day) => sum + day.amount_paise, 0);
  const day = chosen === null ? null : trend[chosen];

  return (
    <section className="customer-panel" aria-labelledby="trend-title">
      <h2 id="trend-title">Spending</h2>
      <p className="trend-value">
        <strong>{formatPaise(day ? day.amount_paise : total)}</strong> {day ? `on ${dayName(day.date)}` : `in the last ${trend.length} days`}
      </p>
      <ol className="trend" onMouseLeave={() => setChosen(null)}>
        {trend.map(({ date, amount_paise }, index) => (
          <li key={date}>
            <button type="button" aria-label={`${dayName(date)}: ${formatPaise(amount_paise)}`}
              onMouseEnter={() => setChosen(index)} onFocus={() => setChosen(index)} onBlur={() => setChosen(null)}
              onClick={() => setChosen(index)}>
              <span style={{ height: `${(amount_paise / highest) * 100}%` }} />
            </button>
          </li>
        ))}
      </ol>
      <p className="trend-ends"><span>{dayName(trend[0].date)}</span><span>Today</span></p>
    </section>
  );
}
