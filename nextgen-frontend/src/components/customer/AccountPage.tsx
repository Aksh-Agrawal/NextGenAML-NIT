import type { ReactNode } from "react";
import Link from "next/link";
import { Guilloche } from "./Guilloche";

/** Frame for the customer pages that are open to everyone: sign-in and signup. */
export function AccountPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="customer account-page">
      <header className="account-banner">
        <Guilloche />
        <Link href="/" className="customer-brand">NextGen Bank</Link>
      </header>
      <main>
        <h1>{title}</h1>
        <p>{intro}</p>
        {children}
      </main>
    </div>
  );
}
