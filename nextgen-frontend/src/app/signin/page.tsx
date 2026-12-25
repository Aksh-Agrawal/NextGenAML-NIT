import Link from "next/link";
import { AccountPage } from "@/components/customer/AccountPage";
import { SignInForm } from "@/components/SignInForm";

export default function CustomerSignIn() {
  return (
    <AccountPage title="Sign in" intro="This is a demo bank. No real money moves.">
      <SignInForm idLabel="Customer ID" idHint="NG and 8 digits, shown when you opened your account." />
      <p>New here? <Link href="/signup">Open an account</Link></p>
    </AccountPage>
  );
}
