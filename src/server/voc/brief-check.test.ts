// 周简报的数字校验（voc2 §7.1）：模型的输出只能引用事实包里有的编号、照抄引用事实里的写法、不出现事实包外的名称、不超长；
// 不合格的一律拦下，由 composeBrief 退回规则版（见 brief.test.ts）。规则版自己的输出也必须过校验。
import { describe, expect, it } from "vitest";
import { checkBrief } from "./brief-check";
import { factsOf, NAMES } from "./brief-fixtures";
import { briefPayload } from "./brief-prompt";
import { briefByRule } from "./brief-rule";

const payload = briefPayload(factsOf(3));
const good = {
  headline: "X2 连接故障确认突增，交给产品团队",
  points: [
    { text: "问题会话 120 段，比平时多 20%", refs: ["t1"] },
    { text: "降噪耳机 X2 的连接故障 3.2‰，平时 1.1‰，涉及 14 单、约 ¥12,400", refs: ["i1"] },
  ],
  actions: [{ item: "i1", text: "产品团队复现连接故障并排查固件" }],
};
const errorsOf = (raw: unknown) => {
  const r = checkBrief(raw, payload, NAMES);
  return r.ok ? [] : r.errors;
};

describe("周简报数字校验", () => {
  it("合格样例通过；型号里的数字（X2）不当数字", () => {
    const r = checkBrief(good, payload, NAMES);
    expect(r.ok ? [] : r.errors).toEqual([]);
  });

  it("引用了事实包里没有的编号：拒绝", () => {
    const raw = { ...good, points: [good.points[0], { text: "物流延误 22 段", refs: ["i9"] }] };
    expect(errorsOf(raw).join("\n")).toMatch(/i9/);
  });

  it("数字不在引用的事实里：3.2‰ 写成 3‰ 拒绝；别的事项的数挪过来也拒绝", () => {
    const rounded = { ...good, points: [good.points[0], { text: "降噪耳机 X2 的连接故障 3‰，平时 1.1‰", refs: ["i1"] }] };
    expect(errorsOf(rounded).join("\n")).toMatch(/3‰/);
    const borrowed = { ...good, points: [good.points[0], { text: "降噪耳机 X2 的连接故障涉及 20 单", refs: ["i1"] }] };
    expect(errorsOf(borrowed).join("\n")).toMatch(/20 ?单/);
    const invented = { ...good, headline: "X2 连接故障涨了 5 倍" };
    expect(errorsOf(invented).length).toBeGreaterThan(0);
  });

  it("超长：总结论超过 40 字、要点超过 60 字、要点超过 4 条都拒绝", () => {
    expect(errorsOf({ ...good, headline: "很".repeat(41) }).length).toBeGreaterThan(0);
    expect(errorsOf({ ...good, points: [good.points[0], { text: `降噪耳机 X2 的连接故障${"很".repeat(60)}`, refs: ["i1"] }] }).length).toBeGreaterThan(0);
    expect(errorsOf({ ...good, points: Array(5).fill(good.points[0]) }).length).toBeGreaterThan(0);
  });

  it("出现事实包外的产品名：拒绝", () => {
    const raw = { ...good, points: [good.points[0], { text: "降噪耳机 X3 也有类似问题", refs: ["i1"] }] };
    expect(errorsOf(raw).join("\n")).toMatch(/降噪耳机 X3/);
  });

  it("结构不对（不是对象、缺字段、动作指向不是事项的编号）：拒绝", () => {
    expect(errorsOf("不是 JSON").length).toBeGreaterThan(0);
    expect(errorsOf({ headline: good.headline }).length).toBeGreaterThan(0);
    expect(errorsOf({ ...good, actions: [{ item: "t1", text: "看看" }] }).length).toBeGreaterThan(0);
  });

  it("规则版的输出自己也过校验：0 件、1 件、3 件、带团队，以及只有合计的稀疏周", () => {
    const sparse = factsOf(0);
    sparse.movers.up = [];
    sparse.emerging = [];
    for (const f of [factsOf(0), factsOf(1), factsOf(3), factsOf(1, { team: "product" }), sparse]) {
      const r = checkBrief(briefByRule(f), briefPayload(f), NAMES);
      expect(r, JSON.stringify(briefByRule(f))).toMatchObject({ ok: true });
    }
  });
});
