import type { Metadata } from "next";
import Link from "next/link";
import { SignInForm } from "@/components/SignInForm";

export const metadata: Metadata = { title: "NextGenAML bank sign in" };

export default function BankSignIn() {
  return (
    <main className="bank-signin">
      <div className="card">
        <Link href="/">NextGenAML</Link>
        <h1>Bank sign in</h1>
        <p>For bank staff only.</p>
        <SignInForm idLabel="Username" />
      </div>
    </main>
  );
}
