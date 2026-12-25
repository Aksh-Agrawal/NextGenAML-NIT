import { Navbar } from "@/components/landing/Navbar";
import { Hero } from "@/components/landing/Hero";
import { Typologies } from "@/components/landing/Typologies";
import { Architecture } from "@/components/landing/Architecture";
import { TechStack } from "@/components/landing/TechStack";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { Footer } from "@/components/landing/Footer";

export default function LandingPage() {
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--bg-base)",
        color: "var(--text-primary)",
        fontFamily: "var(--font-inter), system-ui, sans-serif",
      }}
    >
      <Navbar />
      <main>
        {/* 1. Hero — full viewport, animated graph + copy */}
        <Hero />

        {/* 2. The patterns the bank console looks for */}
        <Typologies />

        {/* 3. Architecture — 4-layer pipeline */}
        <Architecture />

        {/* 4. Tech Stack — tag cloud */}
        <TechStack />

        {/* 5. How it works — numbered pipeline steps */}
        <HowItWorks />
      </main>

      <Footer />
    </div>
  );
}
