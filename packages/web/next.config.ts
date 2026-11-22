import type { NextConfig } from "next";

// The dashboard is served by server.ts on 127.0.0.1. The UI only talks to /api/*;
// the engine (Playwright, providers) never goes through the Next bundler.
const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // Pure helpers shared with the engine (board merge rules) are imported from source.
  transpilePackages: ["@tripwire/core"],
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default config;
