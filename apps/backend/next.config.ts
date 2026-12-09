import type { NextConfig } from "next";
import { buildBackendSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  outputFileTracingRoot: __dirname,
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
