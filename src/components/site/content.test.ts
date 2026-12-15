import { describe, expect, it } from "vitest";
import { SITE_COPY } from "./content";
import { demoConversations, SHIPPING_QUESTION } from "./demo-data";

/** 把文案对象展开成「路径 → 值」，数组按下标展开 */
function flatten(value: unknown, path = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) for (const [p, x] of flatten(v, path ? `${path}.${k}` : k)) out.set(p, x);
  } else out.set(path, value);
  return out;
}

const placeholders = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort() : []);

describe("官网文案（REQ-SITE-001）", () => {
  const zh = flatten(SITE_COPY.zh);
  const en = flatten(SITE_COPY.en);

  it("中英两版字段与数组长度一致", () => {
    expect([...en.keys()]).toEqual([...zh.keys()]);
  });

  it("中英两版的占位符一致", () => {
    for (const [path, value] of zh) expect(placeholders(en.get(path)), path).toEqual(placeholders(value));
  });

  it("只有英文版带「注册页与工作台目前是中文」的说明", () => {
    expect(SITE_COPY.zh.closing.langNote).toBe("");
    expect(SITE_COPY.en.closing.langNote).not.toBe("");
  });

  it("不出现价格、套餐与客户数字的字样", () => {
    const text = JSON.stringify(SITE_COPY);
    for (const word of ["价格", "套餐", "免费", "pricing", "Pricing", "free trial", "客户数"]) expect(text).not.toContain(word);
  });
});

describe("官网示例数据", () => {
  const zh = demoConversations("zh");
  const en = demoConversations("en");

  it.each(["zh", "en"] as const)("首屏的发货问题和 %s 工作台默认买家的原话、译文一致", (locale) => {
    const [first] = demoConversations(locale);
    expect(first.buyer).toBe(SHIPPING_QUESTION.buyer);
    expect(first.market).toBe(SHIPPING_QUESTION.market);
    expect(first.messages[0]).toMatchObject({
      from: "buyer",
      text: expect.stringContaining(SHIPPING_QUESTION.ms),
      translation: expect.stringContaining(SHIPPING_QUESTION[locale]),
    });
  });

  it("两种语言是同一批会话：编号、店铺、平台站点、所在列表、买家原话都相同", () => {
    const shape = (list: typeof zh) => list.map((c) => ({ id: c.id, shop: c.shop, platform: c.platform, market: c.market, view: c.view, buyer: c.messages.filter((m) => m.from === "buyer").map((m) => m.text) }));
    expect(shape(en)).toEqual(shape(zh));
  });

  it("每个列表都有会话：待认领 1、我处理中 3、他人处理 1", () => {
    const count = (v: string) => zh.filter((c) => c.view === v).length;
    expect([count("queue"), count("mine"), count("team")]).toEqual([1, 3, 1]);
  });

  it("英文版英语买家的消息不附译文、发送时不翻译；中文版附译文", () => {
    const zhSg = zh.find((c) => c.market === "SG")!;
    const enSg = en.find((c) => c.market === "SG")!;
    expect(enSg.lang).toBe("");
    expect(enSg.messages.every((m) => m.from !== "buyer" || m.translation === undefined)).toBe(true);
    expect(zhSg.lang).not.toBe("");
    expect(zhSg.messages.find((m) => m.from === "buyer")).toMatchObject({ translation: expect.any(String) });
  });

  it("带草稿的会话都写了依据或经验卡", () => {
    for (const c of [...zh, ...en]) if (c.draft) expect(c.draft.citations.length + (c.draft.card ? 1 : 0), c.id).toBeGreaterThan(0);
  });
});
