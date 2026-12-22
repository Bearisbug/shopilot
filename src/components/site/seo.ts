import type { Metadata, Viewport } from "next";
import { LOCALE_PATH, SITE_COPY, SITE_URL, type Locale } from "./content";

/** 官网（PAGE-SITE）的元数据与结构化数据：两种语言各自自引用 canonical，互相声明 hreflang，x-default 指中文首页 */

/** 分享图 1200×630，源文件是同目录的 SVG：rsvg-convert 导出 PNG，再用 ffmpeg 压成 256 色（palettegen=reserve_transparent=0，paletteuse=dither=atkinson；默认的 sierra2_4a 会在饱和红里积出灰点） */
export const OG_IMAGE: Record<Locale, string> = { zh: "/og/shopilot-zh.png", en: "/og/shopilot-en.png" };
/** 结构化数据里的组织标志：512×512 PNG，由 brand/assets/app-icon.svg 导出 */
export const LOGO_IMAGE = "/og/shopilot-logo.png";

/** 地址栏跟着页面底色走，亮暗各一条（RESP-028），值同 --semantic-color-site-paper */
export const siteViewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFCF8" },
    { media: "(prefers-color-scheme: dark)", color: "#191410" },
  ],
};

const abs = (path: string) => new URL(path, SITE_URL).toString();

export function siteMetadata(locale: Locale): Metadata {
  const { meta } = SITE_COPY[locale];
  const other: Locale = locale === "zh" ? "en" : "zh";
  const url = abs(LOCALE_PATH[locale]);
  const image = { url: abs(OG_IMAGE[locale]), width: 1200, height: 630, alt: meta.ogImageAlt };
  return {
    title: { absolute: meta.title },
    description: meta.description,
    alternates: {
      canonical: url,
      languages: { "zh-CN": abs(LOCALE_PATH.zh), en: abs(LOCALE_PATH.en), "x-default": abs(LOCALE_PATH.zh) },
    },
    openGraph: {
      type: "website",
      siteName: "Shopilot",
      title: meta.title,
      description: meta.description,
      url,
      locale: meta.ogLocale,
      alternateLocale: [SITE_COPY[other].meta.ogLocale],
      images: [image],
    },
    twitter: { card: "summary_large_image", title: meta.title, description: meta.description, images: [image] },
  };
}

/** Organization + WebSite + SoftwareApplication，用 @id 互链；不写评分、价格与 sameAs（没有可核对的来源） */
export function siteJsonLd(locale: Locale) {
  const { meta, htmlLang } = SITE_COPY[locale];
  const org = abs("/#organization");
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": org, name: "Shopilot", url: abs("/"), logo: { "@type": "ImageObject", url: abs(LOGO_IMAGE), width: 512, height: 512 } },
      { "@type": "WebSite", "@id": abs("/#website"), name: "Shopilot", url: abs("/"), inLanguage: [SITE_COPY.zh.htmlLang, SITE_COPY.en.htmlLang], publisher: { "@id": org } },
      {
        "@type": "SoftwareApplication",
        "@id": abs("/#software"),
        name: "Shopilot",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: abs(LOCALE_PATH[locale]),
        description: meta.description,
        inLanguage: htmlLang,
        publisher: { "@id": org },
      },
    ],
  };
}

/** 写进 <script type="application/ld+json">：把 < 转义，内容里出现 </script> 也不会提前结束脚本 */
export function jsonLdScript(data: unknown) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
