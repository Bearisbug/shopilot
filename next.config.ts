import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg", "pg-boss"],
  devIndicators: false,
  // 线上的设计师测试站是单独一个开发模式实例（deploy/ui-live），静态资源加前缀，和生产的 /_next 分开
  ...(process.env.UI_LIVE ? { assetPrefix: "/ui-live", allowedDevOrigins: ["shopilot.live"] } : {}),
  // 重启 dev 时复用旧的编译缓存会让已打开的页面陷入热更新整页重载循环，缓存还会在 .next/dev 里越积越大
  experimental: { turbopackFileSystemCacheForDev: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
