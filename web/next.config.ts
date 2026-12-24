import type { NextConfig } from "next";

// Export directory routes so FastAPI can serve them with StaticFiles(html=True).
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
