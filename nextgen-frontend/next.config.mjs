import nextConstants from "next/constants.js";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  // Suppress build errors from recharts/d3 server-side
  experimental: {
    optimizePackageImports: ["recharts", "lucide-react", "framer-motion"],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default function config(phase) {
  return {
    ...nextConfig,
    // A build must not overwrite assets still being served by the dev process.
    distDir: phase === nextConstants.PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next",
  };
}
