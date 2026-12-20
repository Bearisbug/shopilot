import { describe, expect, it } from "vitest";
import type { CardContent } from "@/contracts/cards";
import { branchText, diffCard, type DiffNames } from "./card-diff";

const names: DiffNames = { qa: (id) => `问答${id}`, product: (id) => `产品${id}`, stage: (s) => ({ presale: "售前", insale: "售中", aftersale: "售后", any: "全部阶段" })[s], markets: (m) => m.join("、"), lang: (l) => ({ en: "英语", th: "泰语" })[l] ?? l };

const base: CardContent = {
  title: "催发货",
  productIds: [],
  stage: "insale",
  markets: ["ALL"],
  tags: [],
  conditions: ["买家问什么时候发货"],
  conditionMode: "all",
  steps: [
    { text: "查物流", branches: [{ when: "没单号", action: "handoff" }], qaIds: [] },
    { text: "告诉买家时间", branches: [{ when: "买家不满意", action: "goto", goto: 1 }], qaIds: ["q1"], scripts: [{ lang: "en", text: "Hi {买家称呼}", zh: "你好" }] },
    { text: "道歉", branches: [], qaIds: [] },
  ],
  tips: null,
  qaIds: ["q1"],
};

describe("经验卡改前改后", () => {
  it("内容一样时没有标记也没有摘要；话术的中文释义不算改动", () => {
    const same = { ...base, steps: base.steps.map((s) => ({ ...s, scripts: s.scripts?.map((x) => ({ ...x, zh: null })) })) };
    expect(diffCard(base, same, names)).toEqual({ before: {}, after: {}, lines: [] });
  });

  it("删掉一步：原步骤标删掉，跳到被删那步的分支算去掉", () => {
    const after: CardContent = { ...base, steps: [base.steps[1], base.steps[2]].map((s) => ({ ...s, branches: [] })) };
    const d = diffCard(base, after, names);
    expect(d.before[1]).toBe("removed");
    expect(d.lines).toContain("删掉原第 1 步「查物流」");
    // 原第 2 步的分支跳到被删的第 1 步，去掉了
    expect(d.after[1]).toBe("changed");
    expect(d.lines.find((l) => l.startsWith("第 1 步"))).toContain("去掉分支 「如果买家不满意 → 跳到第 1 步」");
  });

  it("新增步骤、改正文、改话术与问答、加结束分支、标题与条件都写成一句", () => {
    const after: CardContent = {
      ...base,
      title: "催发货：先查物流",
      conditions: ["买家问什么时候发货", "买家说急用"],
      steps: [
        { ...base.steps[0], text: "先查物流状态" },
        { ...base.steps[1], qaIds: ["q2"], scripts: [{ lang: "en", text: "Hello" }, { lang: "th", text: "สวัสดี" }] },
        { ...base.steps[2], branches: [{ when: "买家接受", action: "end" }] },
        { text: "建工单跟进", branches: [], qaIds: [] },
      ],
    };
    const d = diffCard(base, after, names);
    expect(d.after).toEqual({ 1: "changed", 2: "changed", 3: "changed", 4: "added" });
    expect(d.before).toEqual({ 1: "changed", 2: "changed", 3: "changed" });
    expect(d.lines).toEqual([
      "标题改成「催发货：先查物流」",
      "调用条件加了 「买家说急用」",
      "第 1 步：正文改成「先查物流状态」",
      "第 2 步：挂上问答 「问答q2」；去掉问答 「问答q1」；加了泰语话术；改了英语话术",
      "第 3 步：加了分支 「如果买家接受 → 结束」",
      "新增第 4 步「建工单跟进」",
    ]);
  });

  it("挪动步骤：标出从第几步挪来；跳步编号跟着挪不算改动", () => {
    const after: CardContent = { ...base, steps: [base.steps[1], base.steps[0], base.steps[2]].map((s) => ({ ...s, branches: s.branches.map((b) => (b.action === "goto" ? { ...b, goto: 2 } : b)) })) };
    const d = diffCard(base, after, names);
    expect(d.lines).toEqual(["第 2 步：从第 1 步挪到这里"]);
  });

  it("分支文字：结束、转人工、建工单、跳步", () => {
    expect(branchText({ when: "满意", action: "end" })).toBe("如果满意 → 结束");
    expect(branchText({ when: "急", action: "ticket" })).toBe("如果急 → 建工单");
    expect(branchText({ when: "再问", action: "goto", goto: 3 })).toBe("如果再问 → 跳到第 3 步");
  });
});
