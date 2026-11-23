import type { NextConfig } from "next";
import path from "path";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PrismaPlugin } = require("@prisma/nextjs-monorepo-workaround-plugin");

const nextConfig: NextConfig = {
  // The Express backend in ../backend is served by src/pages/api/[...path].ts,
  // so Next must compile and trace files from outside this folder.
  experimental: {
    externalDir: true,
  },
  outputFileTracingRoot: path.join(__dirname, ".."),
  webpack(config, { isServer }) {
    if (isServer) {
      // Prisma's native query engine lives in backend/node_modules; copy it next
      // to the server bundle so it is deployed with the app.
      config.plugins = [...config.plugins, new PrismaPlugin()];
    }
    return config;
  },
  async rewrites() {
    return [
      // OAuth discovery for MCP connectors must live at the site root.
      { source: "/.well-known/:path*", destination: "/api/__well-known/:path*" },
    ];
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // Never cache pages, so every deploy and data change shows immediately.
  // Hashed build assets (/_next/static) keep default caching: their names change on every deploy.
  async headers() {
    return [
      {
        source: "/((?!_next/static|_next/image|favicon.ico).*)",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, max-age=0" },
          { key: "Pragma", value: "no-cache" },
          { key: "Expires", value: "0" },
        ],
      },
    ];
  },
};

export default nextConfig;
