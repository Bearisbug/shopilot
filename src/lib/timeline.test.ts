import { describe, expect, it } from "vitest";
import { dayLabel, linkParts, sameRun } from "./timeline";

const TZ = "Asia/Kuala_Lumpur";
// 商户时区 2026-11-28 10:00（星期六）
const NOW = new Date("2026-11-28T02:00:00Z");

describe("dayLabel：日期分隔按商户时区写", () => {
  it("今天、昨天按商户时区的日历日算，不按 24 小时", () => {
    expect(dayLabel("2026-11-27T16:30:00Z", TZ, NOW)).toBe("今天"); // 当地 11-28 00:30
    expect(dayLabel("2026-11-27T15:59:00Z", TZ, NOW)).toBe("昨天"); // 当地 11-27 23:59
  });
  it("2–6 天前写星期几，7 天前起写日期", () => {
    expect(dayLabel("2026-11-26T04:00:00Z", TZ, NOW)).toBe("星期四");
    expect(dayLabel("2026-11-22T04:00:00Z", TZ, NOW)).toBe("星期日");
    expect(dayLabel("2026-11-21T04:00:00Z", TZ, NOW)).toBe("11 月 21 日");
  });
  it("往年带年份", () => {
    expect(dayLabel("2025-12-30T04:00:00Z", TZ, NOW)).toBe("2025 年 12 月 30 日");
  });
});

describe("sameRun：连续消息成组", () => {
  const buyer = { direction: "in" as const, senderRole: "buyer" as const, senderName: "Ali" };
  it("同一发送方 5 分钟内并组，超过就断开", () => {
    expect(sameRun({ ...buyer, sentAt: "2026-11-28T02:00:00Z" }, { ...buyer, sentAt: "2026-11-28T02:05:00Z" }, TZ)).toBe(true);
    expect(sameRun({ ...buyer, sentAt: "2026-11-28T02:00:00Z" }, { ...buyer, sentAt: "2026-11-28T02:05:01Z" }, TZ)).toBe(false);
  });
  it("换了发送方、同事不同、系统事件、跨商户时区的零点都断开", () => {
    const at = { sentAt: "2026-11-28T02:00:00Z" };
    const next = { sentAt: "2026-11-28T02:01:00Z" };
    expect(sameRun({ ...buyer, ...at }, { direction: "out", senderRole: "ai", senderName: "AI", ...next }, TZ)).toBe(false);
    expect(sameRun({ direction: "out", senderRole: "agent", senderName: "Mei", ...at }, { direction: "out", senderRole: "agent", senderName: "Siti", ...next }, TZ)).toBe(false);
    expect(sameRun({ direction: "out", senderRole: "system", senderName: null, ...at }, { direction: "out", senderRole: "system", senderName: null, ...next }, TZ)).toBe(false);
    expect(sameRun({ ...buyer, sentAt: "2026-11-27T15:58:00Z" }, { ...buyer, sentAt: "2026-11-27T16:01:00Z" }, TZ)).toBe(false);
  });
});

describe("linkParts：文字里的 http(s) 网址", () => {
  it("拆出网址，末尾标点不算进链接，拼回去等于原文", () => {
    const text = "请看 https://shopee.com.my/product/1/2?x=1。还有 http://a.co/b, 谢谢";
    const parts = linkParts(text);
    expect(parts.filter((p) => p.href).map((p) => p.href)).toEqual(["https://shopee.com.my/product/1/2?x=1", "http://a.co/b"]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
  });
  it("成对的括号保留，句末右括号去掉", () => {
    expect(linkParts("见 https://en.wikipedia.org/wiki/Foo_(bar)")[1].href).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
    expect(linkParts("(https://a.co/x)")[1].href).toBe("https://a.co/x");
  });
  it("没有网址、只有协议头、其他协议都不出链接", () => {
    expect(linkParts("没有链接")).toEqual([{ text: "没有链接" }]);
    expect(linkParts("https:// 空的").some((p) => p.href)).toBe(false);
    expect(linkParts("javascript:alert(1) ftp://x.y").some((p) => p.href)).toBe(false);
  });
});
