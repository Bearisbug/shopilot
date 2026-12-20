// 问答语言版本的状态（REQ-KB-017）：标签、缺哪种语言、员工能不能补、员工能看到哪些版本
import { describe, expect, it } from "vitest";
import type { QaVariant } from "@/contracts/knowledge";
import { canContribute, missingLangs, variantTags, visibleVariants } from "./qa-variant-state";

const lead: QaVariant = { lang: "en", text: "We ship in 2 days." };
const mineLive: QaVariant = { lang: "th", text: "ส่ง 2 วัน", by: "me", status: "live", seen: false };
const otherReview: QaVariant = { lang: "ms", text: "Hantar 3 hari", by: "other", status: "review", diffs: ["多了 3"] };
const otherReturned: QaVariant = { lang: "vi", text: "Giao 5 ngày", by: "other", status: "returned", returnReason: "数字写错了" };
const otherSeen: QaVariant = { lang: "id", text: "Kirim 2 hari", by: "other", status: "live", seen: true };
const all = [lead, mineLive, otherReview, otherReturned, otherSeen];

describe("variantTags", () => {
  it("组长视角：待审、已退回、客服补的没看过的标未看；组长写的、看过的不带状态", () => {
    expect(variantTags(all, { lead: true })).toEqual([
      { lang: "en", state: null, tone: "neutral" },
      { lang: "th", state: "未看", tone: "info" },
      { lang: "ms", state: "待审", tone: "warning" },
      { lang: "vi", state: "已退回", tone: "neutral" },
      { lang: "id", state: null, tone: "neutral" },
    ]);
  });

  it("员工视角：只列已生效的和自己补的，不标未看", () => {
    expect(variantTags(all, { lead: false, me: "me" })).toEqual([
      { lang: "en", state: null, tone: "neutral" },
      { lang: "th", state: null, tone: "neutral" },
      { lang: "id", state: null, tone: "neutral" },
    ]);
    const myReturned: QaVariant = { ...otherReturned, by: "me" };
    expect(variantTags([myReturned], { lead: false, me: "me" })).toEqual([{ lang: "vi", state: "已退回", tone: "neutral" }]);
  });
});

describe("missingLangs", () => {
  it("没有这一版、或只有被退回的算缺；等审的不算缺", () => {
    expect(missingLangs(all, ["ms", "th", "vi", "tl"])).toEqual(["vi", "tl"]);
    expect(missingLangs([], ["th"])).toEqual(["th"]);
  });
});

describe("canContribute", () => {
  it("没有这一版、自己补的、别人补的还没生效的能补；组长写的、别人已生效的不能", () => {
    expect(canContribute(all, "tl", "me")).toBe(true);
    expect(canContribute(all, "th", "me")).toBe(true);
    expect(canContribute(all, "ms", "me")).toBe(true);
    expect(canContribute(all, "vi", "me")).toBe(true);
    expect(canContribute(all, "en", "me")).toBe(false);
    expect(canContribute(all, "id", "me")).toBe(false);
  });
});

describe("visibleVariants", () => {
  it("员工看到已生效的和自己补的", () => {
    expect(visibleVariants([...all, { ...otherReview, lang: "tl", by: "me" }], "me").map((v) => v.lang)).toEqual(["en", "th", "id", "tl"]);
  });
});
