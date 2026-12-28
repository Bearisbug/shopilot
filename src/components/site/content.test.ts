import { describe, expect, it } from "vitest";
import { SITE_COPY, VOICES } from "./content";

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

  it.each(["zh", "en"] as const)("%s 版六句买家原话各有站点名、语言名和译文", (locale) => {
    const { places, tongues, reads } = SITE_COPY[locale].voices;
    expect([places.length, tongues.length, reads.length]).toEqual([VOICES.length, VOICES.length, VOICES.length]);
  });

  it("不出现价格、套餐与客户数字的字样", () => {
    const text = JSON.stringify(SITE_COPY);
    for (const word of ["价格", "套餐", "免费", "pricing", "Pricing", "free trial", "客户数"]) expect(text).not.toContain(word);
  });
});
