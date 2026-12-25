import type { Metadata } from "next";

const title = "NextGenAML — voice payments and an AML bank console";
const description = "A demo bank. Customers pay with their own voice, and staff review risky payments and money-laundering patterns.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, type: "website" },
};

export default function LandingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
