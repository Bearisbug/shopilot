import type { MetadataRoute } from "next";
import { LOCALE_PATH, SITE_URL } from "@/components/site/content";

// 只列可收录的官网两种语言（PAGE-SITE），互相声明语言版本；不写 lastModified（不拿构建时间冒充更新时间）
export default function sitemap(): MetadataRoute.Sitemap {
  const url = (path: string) => new URL(path, SITE_URL).toString();
  const languages = { "zh-CN": url(LOCALE_PATH.zh), en: url(LOCALE_PATH.en) };
  return [
    { url: url(LOCALE_PATH.zh), alternates: { languages } },
    { url: url(LOCALE_PATH.en), alternates: { languages } },
  ];
}
