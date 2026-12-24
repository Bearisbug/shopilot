import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { jsonLdScript, siteJsonLd, siteMetadata, siteViewport } from "./seo";

describe("官网元数据（PAGE-SITE）", () => {
  it("中文页自引用 canonical，三条 alternate 指向两种语言与 x-default", () => {
    const m = siteMetadata("zh");
    expect(m.title).toEqual({ absolute: "Shopilot — Shopee 与 TikTok Shop 多店铺客服工作台" });
    expect(m.alternates?.canonical).toBe("https://shopilot.live/");
    expect(m.alternates?.languages).toEqual({ "zh-CN": "https://shopilot.live/", en: "https://shopilot.live/en", "x-default": "https://shopilot.live/" });
  });

  it("英文页 canonical 是 /en，og:locale 为 en_US、备选 zh_CN", () => {
    const m = siteMetadata("en");
    expect(m.alternates?.canonical).toBe("https://shopilot.live/en");
    expect(m.openGraph).toMatchObject({ url: "https://shopilot.live/en", locale: "en_US", alternateLocale: ["zh_CN"] });
  });

  it("分享图是 1200×630 的绝对地址，按语言区分", () => {
    for (const locale of ["zh", "en"] as const) {
      const images = siteMetadata(locale).openGraph?.images;
      expect(images).toEqual([expect.objectContaining({ url: `https://shopilot.live/og/shopilot-${locale}.png`, width: 1200, height: 630 })]);
    }
  });

  it("地址栏颜色和页面底色 --site-bg 是同一个值", () => {
    const css = readFileSync(new URL("./site.css", import.meta.url), "utf8");
    expect(css.match(/--site-bg: (#\w{6});/)?.[1]).toBe(siteViewport.themeColor);
  });
});

describe("官网结构化数据", () => {
  it("Organization、WebSite、SoftwareApplication 用 @id 互链，不带评分与价格", () => {
    const data = siteJsonLd("en");
    const graph = data["@graph"];
    expect(graph.map((n) => n["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication"]);
    expect(graph[1]).toMatchObject({ publisher: { "@id": "https://shopilot.live/#organization" } });
    expect(graph[2]).toMatchObject({ url: "https://shopilot.live/en", inLanguage: "en", publisher: { "@id": "https://shopilot.live/#organization" } });
    const text = JSON.stringify(data);
    expect(text).not.toContain("aggregateRating");
    expect(text).not.toContain("offers");
  });

  it("写进脚本标签时转义 <", () => {
    expect(jsonLdScript({ a: "</script><b>" })).toBe('{"a":"\\u003c/script>\\u003cb>"}');
  });
});
