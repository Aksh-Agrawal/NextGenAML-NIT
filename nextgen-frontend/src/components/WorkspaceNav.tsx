"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  LayoutDashboard,
  GitFork,
  Bell,
  ClipboardList,
  Users,
  Search,
  FileText,
  Fingerprint,
  Activity,
  Smartphone,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

const NAV_ITEMS = [
  { href: "/bank", label: "Dashboard", icon: LayoutDashboard },
  { href: "/bank/fund-flow", label: "Fund Flow", icon: GitFork },
  { href: "/bank/alerts", label: "Alerts", icon: Bell },
  { href: "/bank/customers", label: "Customers", icon: Users },
  { href: "/bank/patterns", label: "Patterns", icon: Search },
  { href: "/bank/behavioral", label: "Behavioral", icon: Fingerprint },
  { href: "/bank/reports", label: "Reports", icon: FileText },
  { href: "/bank/monitor", label: "Monitor", icon: Activity },
  { href: "/bank/simulator", label: "Simulator", icon: Smartphone },
  { href: "/bank/audit", label: "Audit log", icon: ClipboardList },
];

export function WorkspaceNav() {
  const pathname = usePathname();
  const routeList = useRef<HTMLElement>(null);
  const activeRoute = useRef<HTMLAnchorElement>(null);
  const { data: health } = useQuery({
    queryKey: ["bankStatus"],
    queryFn: api.bankStatus,
    refetchInterval: 30_000,
  });
  const modelLoaded = health?.model_loaded ?? false;

  useEffect(() => {
    const list = routeList.current;
    const route = activeRoute.current;
    if (!list || !route) return;

    const listBounds = list.getBoundingClientRect();
    const routeBounds = route.getBoundingClientRect();
    if (routeBounds.left < listBounds.left) {
      list.scrollLeft += routeBounds.left - listBounds.left;
    } else if (routeBounds.right > listBounds.right) {
      list.scrollLeft += routeBounds.right - listBounds.right;
    }
  }, [pathname]);

  return (
    <div className="workspace-navigation">
      <Link href="/bank" className="workspace-brand" aria-label="Bank console overview">
        <NeuralShieldIcon />
        <span className="workspace-brand-label">NextGen<strong>AML</strong></span>
      </Link>

      <nav ref={routeList} className="workspace-routes" aria-label="Bank console">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;

          return (
            <Link
              key={href}
              href={href}
              ref={active ? activeRoute : undefined}
              className="workspace-route"
              aria-current={active ? "page" : undefined}
            >
              <Icon size={15} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </nav>

      <div
        className="workspace-model"
        data-ready={modelLoaded}
        title="v1.0 · GraphSAGE"
      >
        <span className="status-dot" aria-hidden="true" />
        <span className="workspace-model-label">
          {modelLoaded ? "GNN Model Ready" : "Loading Model…"}
        </span>
      </div>
    </div>
  );
}

function NeuralShieldIcon() {
  return (
    <svg
      width="30"
      height="30"
      aria-hidden="true"
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={{ flexShrink: 0 }}
    >
      {/* Shield shape */}
      <path
        d="M16 2L4 7v9c0 5.55 5.16 10.74 12 12 6.84-1.26 12-6.45 12-12V7L16 2z"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {/* Neural network nodes */}
      <circle cx="16" cy="16" r="2.5" fill="currentColor" />
      <circle cx="10" cy="12" r="1.8" fill="currentColor" />
      <circle cx="22" cy="12" r="1.8" fill="currentColor" />
      <circle cx="11" cy="21" r="1.8" fill="currentColor" />
      <circle cx="21" cy="21" r="1.8" fill="currentColor" />
      {/* Edges */}
      <line
        x1="16"
        y1="16"
        x2="10"
        y2="12"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.7"
      />
      <line
        x1="16"
        y1="16"
        x2="22"
        y2="12"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.7"
      />
      <line
        x1="16"
        y1="16"
        x2="11"
        y2="21"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.7"
      />
      <line
        x1="16"
        y1="16"
        x2="21"
        y2="21"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.7"
      />
      <line
        x1="10"
        y1="12"
        x2="11"
        y2="21"
        stroke="currentColor"
        strokeWidth="0.6"
        strokeOpacity="0.4"
      />
      <line
        x1="22"
        y1="12"
        x2="21"
        y2="21"
        stroke="currentColor"
        strokeWidth="0.6"
        strokeOpacity="0.4"
      />
    </svg>
  );
}
