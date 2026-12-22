import { describe, expect, it } from "vitest";
import { attrHead, itemName, swatchOf, variantText } from "./product-variants";

const color = (value: string) => ({ name: "颜色", value });
const size = (value: string) => ({ name: "尺码", value });

describe("规格的显示", () => {
  it("几个属性用「 · 」连起来，没有规格时只写产品名", () => {
    expect(variantText([color("黑色"), size("XL")])).toBe("黑色 · XL");
    expect(itemName({ name: "基础款上衣", attrs: [color("黑色"), size("XL")] })).toBe("基础款上衣 黑色 · XL");
    expect(itemName({ name: "数据线", attrs: [] })).toBe("数据线");
  });

  it("只有颜色属性带色点，认不出的颜色和别的属性都没有", () => {
    expect(swatchOf([color("黑色")])).toBe("#26272b");
    expect([swatchOf([color("限定款")]), swatchOf([size("黑")]), swatchOf([])]).toEqual([null, null, null]);
  });

  it("表头：都只有同一个属性时写它的名字，几个属性写「规格」，一个规格都没有就不出这一列", () => {
    expect(attrHead([[color("黑色")], [], [color("白色")]])).toBe("颜色");
    expect(attrHead([[color("黑色"), size("XL")]])).toBe("规格");
    expect(attrHead([[color("黑色")], [size("XL")]])).toBe("规格");
    expect(attrHead([[], []])).toBeNull();
  });
});
