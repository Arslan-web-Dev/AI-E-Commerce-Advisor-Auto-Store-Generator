import type { NextConfig } from "next";
import path from "node:path";
import { buildBackendSecurityHeaders } from "./src/lib/security/headers";

const repoRoot = path.resolve(__dirname, "../..");

const nextConfig: NextConfig = {
  // Dependencies live in the repository root node_modules; both tracing and
  // Turbopack must use the monorepo root so dev mode can resolve `next`.
  outputFileTracingRoot: repoRoot,
  turbopack: {
    root: repoRoot,
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: buildBackendSecurityHeaders(),
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/api/v1/:path*", destination: "/api/:path*" },
    ];
  },
  typescript: {
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
