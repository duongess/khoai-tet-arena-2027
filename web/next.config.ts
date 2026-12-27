import type { NextConfig } from "next";

// Export directory routes so FastAPI can serve them with StaticFiles(html=True).
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  experimental: { useTypeScriptCli: false, webpackBuildWorker: false, cpus: 1 },
};

export default nextConfig;
