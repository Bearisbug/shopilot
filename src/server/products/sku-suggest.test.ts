// 不需要数据库：pnpm exec vitest run src/server/products/sku-suggest
// 产品系列、类目与卖家 SKU 颜色（REQ-KB-007、API-KB-022、API-KB-046、API-KB-047）：契约校验、颜色建议、
// 卖家 SKU 整串等于产品名称加一个颜色词时的产品建议。建议只是计算结果，落库见 bindings.test.ts。
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { productPatch, skuBindingBody } from "@/contracts/products";
import { buildSuggestIndex, suggestColor, suggestProduct } from "./sku-suggest";

const product = (id: string, name: string, code = `CODE-${id}`, aliases: string[] = []) => ({ id, code, name, aliases });

describe("颜色建议：只认卖家 SKU 里有且只有一种的整词颜色", () => {
  it("英文颜色词按整词、不分大小写给出中文颜色，中文颜色词原样给", () => {
    expect(["MEET2-GREY", "meet2 gray", "MEET2_Grey", "TL2-BLACK", "MEET2-灰色", "x-white-01"].map(suggestColor)).toEqual(["灰色", "灰色", "灰色", "黑色", "灰色", "白色"]);
  });

  it("没有颜色词、只是更长单词的一部分、缩写、两种颜色并存时都留空", () => {
    expect(["MEET2", "GREYHOUND-01", "MEET2GREY", "MEET2-GY", "MEET2-BK", "BLACK-WHITE", "constructor", "toString", ""].map(suggestColor)).toEqual(Array(9).fill(null));
  });

  it("同一种颜色的不同写法算一种", () => {
    expect(suggestColor("GREY-GRAY")).toBe("灰色");
    expect(suggestColor("BLACK-黑色")).toBe("黑色");
  });
});

describe("产品建议：卖家 SKU 整串等于产品名称，最多后面多一个颜色词", () => {
  const index = buildSuggestIndex([product("m2", "MEET 2"), product("tiny", "Tiny")]);

  it("MEET2-GREY、MEET2、MEET-2-BLACK 都建议 MEET 2", () => {
    for (const sku of ["MEET2-GREY", "MEET2", "meet2_black", "MEET-2-BLACK"]) expect(suggestProduct(index, [sku]), sku).toEqual({ productId: "m2", via: "name" });
  });

  it("MEET20 不会建议成 MEET 2；颜色以外的后缀、两个颜色词、颜色在前面都不算", () => {
    for (const sku of ["MEET20-GREY", "MEET20", "MEET2-LITE", "MEET2-GREY-BLACK", "GREY-MEET2", "MEET2GREY"]) expect(suggestProduct(index, [sku]), sku).toBeNull();
  });

  it("单个纯字母的名称不靠整串匹配给建议（TINY-BLACK 多半是规格代号）", () => {
    expect(suggestProduct(index, ["TINY-BLACK"])).toBeNull();
  });

  it("清单里同时有 MEET 2 和 MEET 20 时各认各的；两个产品整串相同时不猜", () => {
    const both = buildSuggestIndex([product("m2", "MEET 2"), product("m20", "MEET 20")]);
    expect(suggestProduct(both, ["MEET2-GREY"])).toEqual({ productId: "m2", via: "name" });
    expect(suggestProduct(both, ["MEET20-GREY"])).toEqual({ productId: "m20", via: "name" });
    const twins = buildSuggestIndex([product("a", "MEET 2"), product("b", "Meet-2")]);
    expect(suggestProduct(twins, ["MEET2-GREY"])).toBeNull();
    // 名称本身带颜色的产品和不带颜色的产品都整串对得上：不猜
    const colored = buildSuggestIndex([product("m2", "MEET 2"), product("m2g", "MEET 2 Grey")]);
    expect(suggestProduct(colored, ["MEET2-GREY"])).toBeNull();
    expect(suggestProduct(colored, ["MEET2-BLACK"])).toEqual({ productId: "m2", via: "name" });
  });

  it("整串对上了，但商品标题或同商品的其他规格指向别的产品时不给建议", () => {
    const two = buildSuggestIndex([product("m2", "MEET 2"), product("t2", "Tail 2")]);
    expect(suggestProduct(two, ["MEET2-GREY", "Tail 2 云台"])).toBeNull();
    expect(suggestProduct(two, ["MEET2-GREY"], ["t2"])).toBeNull();
    expect(suggestProduct(two, ["MEET2-GREY"], ["m2"])).toEqual({ productId: "m2", via: "name" });
  });

  it("物料编码和别名同样整串比：编码命中时报编码", () => {
    const idx = buildSuggestIndex([product("k", "Falcon 三脚架", "KX900", ["Falcon Pro 3"])]);
    expect(suggestProduct(idx, ["KX900-BLACK"])).toEqual({ productId: "k", via: "code" });
    expect(suggestProduct(idx, ["KX9000-BLACK"])).toBeNull();
    expect(suggestProduct(idx, ["FALCONPRO3-WHITE"])).toEqual({ productId: "k", via: "alias" });
  });
});

describe("契约：系列、类目与颜色", () => {
  it("产品修改可以只改系列或类目；去首尾空白，空串和 null 都是清除；各最多 60 个字", () => {
    expect(productPatch.parse({ series: " MEET ", category: "网络摄像头" })).toEqual({ series: "MEET", category: "网络摄像头" });
    expect(productPatch.parse({ series: "  ", category: null })).toEqual({ series: null, category: null });
    expect(productPatch.parse({ name: "MEET 2" })).toEqual({ name: "MEET 2" });
    expect([{ series: "系".repeat(60) }, { series: "系".repeat(61) }, { category: "类".repeat(61) }, {}].map((b) => productPatch.safeParse(b).success)).toEqual([true, false, false, false]);
  });

  it("关联保存：旧请求不带颜色照样通过；带颜色要同时带读到的颜色；解除时不能设置颜色；颜色最多 40 个字，空串当清除", () => {
    const base = { shopId: randomUUID(), sku: "MEET2-GREY", productId: randomUUID(), expectedManualProductId: null };
    const parse = (extra: Record<string, unknown>) => skuBindingBody.safeParse({ items: [{ ...base, ...extra }] });
    expect(parse({}).success).toBe(true);
    expect(parse({ color: "灰色", expectedColor: null })).toMatchObject({ success: true, data: { items: [{ color: "灰色", expectedColor: null }] } });
    expect(parse({ color: " ", expectedColor: "灰色" })).toMatchObject({ success: true, data: { items: [{ color: null, expectedColor: "灰色" }] } });
    expect(parse({ color: "色".repeat(40), expectedColor: null }).success).toBe(true);
    expect(parse({ color: "灰色" }).success).toBe(false);
    expect(parse({ color: "色".repeat(41), expectedColor: null }).success).toBe(false);
    expect(parse({ productId: null, color: "灰色", expectedColor: null }).success).toBe(false);
    expect(parse({ productId: null, color: null, expectedColor: "灰色" }).success).toBe(true);
  });
});
