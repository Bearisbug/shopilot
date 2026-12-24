import { describe, expect, it } from "vitest";
import { diffText, keyFacts, modelsIn, pairFacts, uniqText } from "./kb-diff";

const side = (questions: string[], answer: string, products: string[] = []) => ({ questions, name: questions[0], answer, conditions: [], products });

describe("重复内容的差异（REQ-KB-021）", () => {
  it("认得型号，接口与单位不算型号", () => {
    expect(modelsIn("Tiny 2 Lite 和 Tail Air 能用 USB 3.0、HDMI 2 吗，Tiny2")).toEqual(["tiny2lite", "tailair", "tiny2"]);
    expect(modelsIn("支持 60fps 和 4K，保修 2 年")).toEqual([]);
  });

  it("型号不同、数字只有一边有都列出来；产品带品牌名不误判", () => {
    const f = pairFacts("qa", side(["Tiny 2 保修多久"], "保修 12 个月"), side(["Tiny 2 Lite 保修多久"], "保修 24 个月"));
    expect(f.models).toEqual([["Tiny 2"], ["Tiny 2 Lite"]]);
    expect(f.numbers).toEqual([["12"], ["24"]]);
    expect(pairFacts("qa", side(["Tiny 2 怎么开机"], "长按", ["OBSBOT Tiny 2"]), side(["Tiny2 如何开机"], "长按")).models).toBeNull();
  });

  it("两边让按的键没有一个相同才算不一样", () => {
    expect(pairFacts("qa", side(["看电量"], "按一次电池按键即可查看电量"), side(["看电量"], "按电源键检测电量")).buttons).toEqual([["电池键"], ["电源键"]]);
    expect(pairFacts("qa", side(["看电量"], "长按「电源键」3 秒"), side(["看电量"], "按电源键检测电量")).buttons).toBeNull();
    expect(pairFacts("qa", side(["看电量"], "看指示灯"), side(["看电量"], "按电源键检测电量")).buttons).toBeNull();
  });

  it("中文数字和阿拉伯数字当成同一个；完全不同的回复标 far", () => {
    expect(pairFacts("qa", side(["保修"], "保修两年"), side(["质保"], "保修 2 年")).numbers).toEqual([[], []]);
    expect(pairFacts("qa", side(["发货"], "今天下单明天寄出"), side(["颜色"], "只有黑色与白色")).far).toBe(true);
  });

  it("逐字对比拼回去和原文一样；去重不分标点大小写", () => {
    const [a, b] = diffText("长按电源键 3 秒开机。", "长按电源键 5 秒即可开机！");
    expect(a.map((x) => x.text).join("")).toBe("长按电源键 3 秒开机。");
    expect(b.map((x) => x.text).join("")).toBe("长按电源键 5 秒即可开机！");
    expect(a.find((x) => x.mark === "key")?.text).toBe("3");
    expect(uniqText(["怎么开机？", "怎么开机", "How to start", "how to start?"])).toEqual(["怎么开机？", "How to start"]);
    expect(keyFacts("Tiny 2 保修 12 个月")).toEqual(["Tiny 2", "12"]);
  });
});
