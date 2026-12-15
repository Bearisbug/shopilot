import type { MetadataRoute } from "next";
import { SITE_URL } from "@/components/site/content";

// 官网（PAGE-SITE）：搜索、AI 检索与训练类爬虫默认都放行；只挡接口路径。登录后才能看的页面由鉴权挡住，不靠 robots
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],
    sitemap: new URL("/sitemap.xml", SITE_URL).toString(),
  };
}
