import type { NextConfig } from "next";
import path from "node:path";
import { buildFrontendSecurityHeaders } from "./src/lib/security/headers";      

const repoRoot = path.resolve(__dirname, "../..");

const nextConfig: NextConfig = {
  // Dependencies live in the repository root node_modules; both tracing and
  // Turbopack must use the monorepo root so dev mode can resolve `next`.
  outputFileTracingRoot: repoRoot,
  turbopack: {
    root: repoRoot,
  },
  // Playwright E2E drives the dev server via http://127.0.0.1:3000.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: buildFrontendSecurityHeaders(),
      },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
    ],
  },
  typescript: {
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
