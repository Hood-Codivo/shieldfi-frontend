import type { NextConfig } from "next";
import path from "node:path";

const distDir = process.env.NEXT_DIST_DIR?.trim();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  turbopack: {
    // Allow Turbopack to resolve hoisted workspace dependencies.
    root: path.resolve(process.cwd(), ".."),
  },
};

if (distDir) {
  nextConfig.distDir = distDir;
}

export default nextConfig;
