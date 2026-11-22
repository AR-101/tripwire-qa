import path from "node:path";
import type { NextConfig } from "next";

// A static export for GitHub Pages. SITE_BASE_PATH is the repo name there ("/tripwire-qa"); empty locally.
const basePath = process.env.SITE_BASE_PATH ?? "";
const config: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  devIndicators: false,
  // The hero reuses the dashboard's own QA Floor and motion kit from packages/web, as source.
  transpilePackages: ["@tripwire/core", "@tripwire/web"],
  turbopack: { root: path.resolve(import.meta.dirname, "../..") },
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
};
export default config;
