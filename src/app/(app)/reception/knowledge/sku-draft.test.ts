// 「卖家 SKU 关联」未保存的选择（API-KB-047；TC-KB-102、TC-KB-103 的前端部分）：
// 换产品不沿用原色，解除连颜色一起去掉，建议不进选择，保存带上读到的原值，原值变了选择作废
import { describe, expect, it } from "vitest";
import { COLOR_MAX, colorChanged, colorError, isCurrent, normColor, pickProduct, setColor, shownColor, toBodyItem, type Row } from "./sku-draft";

const MEET2 = "11111111-1111-4111-8111-111111111111";
const TAIL2 = "22222222-2222-4222-8222-222222222222";
const shop = { shopId: "33333333-3333-4333-8333-333333333333", sku: "MEET2 GREY" };

const unmapped: Row = { productId: null, manualProductId: null, color: null };
const automatic: Row = { productId: MEET2, manualProductId: null, color: null };
const grey: Row = { productId: MEET2, manualProductId: MEET2, color: "灰色" };

describe("选产品", () => {
  it("给未关联的行选产品，颜色留空，不按建议自动填", () => {
    const c = pickProduct(unmapped, undefined, MEET2);
    expect(c).toEqual({ productId: MEET2, expected: null, expectedColor: null });
    expect(shownColor(unmapped, c)).toBe("");
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: MEET2, expectedManualProductId: null, expectedColor: null });
  });

  it("改绑到另一产品不沿用原来的颜色，标为颜色有变", () => {
    const c = pickProduct(grey, undefined, TAIL2);
    expect(shownColor(grey, c)).toBe("");
    expect(colorChanged(grey, c)).toBe(true);
    // 不带颜色：服务端改绑时清掉旧颜色
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: TAIL2, expectedManualProductId: MEET2, expectedColor: "灰色" });
  });

  it("改绑后填的颜色随请求提交，并带上读到的原色", () => {
    const c = setColor(grey, pickProduct(grey, undefined, TAIL2), " 黑色 ");
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: TAIL2, expectedManualProductId: MEET2, color: "黑色", expectedColor: "灰色" });
  });

  it("解除人工关联连颜色一起去掉，请求里不带颜色", () => {
    const c = pickProduct(grey, setColor(grey, undefined, "黑色"), null);
    expect(shownColor(grey, c)).toBe("");
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: null, expectedManualProductId: MEET2, expectedColor: "灰色" });
  });

  it("选回现在生效的产品、颜色没动等于没改", () => {
    expect(pickProduct(grey, pickProduct(grey, undefined, TAIL2), MEET2)).toBeUndefined();
    expect(pickProduct(automatic, undefined, MEET2)).toBeUndefined();
  });

  it("选回原产品时保留这次填的颜色", () => {
    const c = pickProduct(grey, setColor(grey, pickProduct(grey, undefined, TAIL2), "黑色"), MEET2);
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: MEET2, expectedManualProductId: MEET2, color: "黑色", expectedColor: "灰色" });
  });
});

describe("填颜色", () => {
  it("还没有产品的行不能填颜色", () => {
    expect(setColor(unmapped, undefined, "灰色")).toBeUndefined();
  });

  it("只改人工关联行的颜色，产品不变", () => {
    const c = setColor(grey, undefined, "黑色");
    expect(colorChanged(grey, c)).toBe(true);
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: MEET2, expectedManualProductId: MEET2, color: "黑色", expectedColor: "灰色" });
  });

  it("给按编码自动对应的行补颜色，保存成该产品的人工关联", () => {
    const c = setColor(automatic, undefined, "灰色");
    expect(toBodyItem(shop, c!)).toEqual({ ...shop, productId: MEET2, expectedManualProductId: null, color: "灰色", expectedColor: null });
  });

  it("改回原来的颜色等于没改；清空已保存的颜色要提交空", () => {
    expect(setColor(grey, setColor(grey, undefined, "黑色"), " 灰色")).toBeUndefined();
    const cleared = setColor(grey, undefined, "  ");
    expect(toBodyItem(shop, cleared!)).toMatchObject({ color: null, expectedColor: "灰色" });
  });

  it("颜色按字计数，超过 40 字报错，表情算一个字", () => {
    expect(colorError(setColor(grey, undefined, "灰".repeat(COLOR_MAX)))).toBeUndefined();
    expect(colorError(setColor(grey, undefined, "👨‍👩‍👧".repeat(COLOR_MAX)))).toBeUndefined();
    expect(colorError(setColor(grey, undefined, "灰".repeat(COLOR_MAX + 1)))).toBe("颜色最多 40 个字");
    // 解除关联时不带颜色，不再报错
    expect(colorError(pickProduct(grey, setColor(grey, undefined, "灰".repeat(COLOR_MAX + 1)), null))).toBeUndefined();
  });

  it("同一产品的两条卖家 SKU 各自填颜色", () => {
    const black: Row = { productId: MEET2, manualProductId: null, color: null };
    const a = setColor(automatic, undefined, "灰色");
    const b = setColor(black, undefined, "黑色");
    expect([a?.productId, b?.productId]).toEqual([MEET2, MEET2]);
    expect([normColor(a!.color!), normColor(b!.color!)]).toEqual(["灰色", "黑色"]);
  });
});

describe("过期的选择", () => {
  it("别人改了人工关联或颜色后，选择不再算数", () => {
    const c = setColor(grey, undefined, "白色")!;
    expect(isCurrent(grey, c)).toBe(true);
    expect(isCurrent({ ...grey, color: "黑色" }, c)).toBe(false);
    expect(isCurrent({ ...grey, manualProductId: TAIL2, productId: TAIL2 }, c)).toBe(false);
  });

  it("服务端还没返回颜色字段时按没有颜色处理", () => {
    const legacy = { productId: MEET2, manualProductId: MEET2 } as Row;
    const c = pickProduct(legacy, undefined, TAIL2)!;
    expect(c.expectedColor).toBeNull();
    expect(isCurrent(legacy, c)).toBe(true);
  });
});
