// 页面快照的拼装（DESIGN §8「悬浮助手」「读当前页面」）：优先级、去重、截长
import { describe, expect, it } from "vitest";
import { composeSnapshot } from "./snapshot-text";

describe("页面快照的拼装", () => {
  it("按选中、对话框、正在操作、屏幕上、要滚动的顺序拼，同一行只留第一次", () => {
    const r = composeSnapshot(
      [
        { key: "rest", lines: ["下面的订单 9"] },
        { key: "screen", lines: ["订单 1  待发货", "抽屉标题"] },
        { key: "dialog", lines: ["抽屉标题", "收件人 张三"] },
        { key: "selection", lines: ["T2-1"] },
      ],
      1000,
    );
    expect(r.text).toBe("【选中的文字】\nT2-1\n【打开着的对话框或抽屉】\n抽屉标题\n收件人 张三\n【屏幕上看得到的】\n订单 1 待发货\n【要滚动才看得到的】\n下面的订单 9");
    expect(r.parts.map((p) => p.key)).toEqual(["selection", "dialog", "screen", "rest"]);
    expect(r.cut).toBe(0);
  });

  it("超出上限：先截低优先级的，截掉的字数记下来", () => {
    const r = composeSnapshot(
      [
        { key: "dialog", lines: ["甲".repeat(30)] },
        { key: "rest", lines: ["乙".repeat(30), "丙".repeat(10)] },
      ],
      60,
    );
    expect(r.chars).toBeLessThanOrEqual(60);
    expect(r.text.startsWith(`【打开着的对话框或抽屉】\n${"甲".repeat(30)}`)).toBe(true);
    expect(r.text).not.toContain("丙");
    expect(r.cut).toBeGreaterThan(10);
  });
});
