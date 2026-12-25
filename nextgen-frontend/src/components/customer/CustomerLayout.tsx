"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { House, ReceiptText, Send, UserRound } from "lucide-react";
import { Providers } from "@/components/Providers";
import { SessionGuard } from "@/components/SessionGuard";
import { PaymentUpdates } from "./PaymentUpdates";

const NAV = [
  { href: "/app", label: "Home", icon: House },
  { href: "/app/pay", label: "Pay", icon: Send },
  { href: "/app/transactions", label: "Transactions", icon: ReceiptText },
  { href: "/app/profile", label: "Profile", icon: UserRound },
];

export default function CustomerLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="customer">
      <Providers>
        <SessionGuard role="customer">
          <PaymentUpdates />
          <header className="customer-header">
            <Link href="/app" className="customer-brand">NextGen Bank</Link>
            <nav aria-label="Main" className="customer-nav">
              {NAV.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
                  <Icon size={20} aria-hidden="true" />
                  {label}
                </Link>
              ))}
            </nav>
          </header>
          <main className="customer-main">{children}</main>
        </SessionGuard>
      </Providers>
    </div>
  );
}
