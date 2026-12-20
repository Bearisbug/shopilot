import { describe, expect, it } from "vitest";
import type { CardContent } from "@/contracts/cards";
import { cardFormSchema, contentToForm, diffCards, emptyBranch, gotoFixes, movedNo, previewSteps, removedNo, toCardContent } from "./card-form";

const content: CardContent = {
  title: "摄像头识别不到",
  productIds: [],
  stage: "aftersale",
  markets: ["ALL"],
  tags: ["连接", "首次使用"],
  conditions: ["买家说已接上电脑", "软件找不到设备"],
  conditionMode: "all",
  steps: [
    { text: "问系统", branches: [{ when: "急用", action: "handoff" }], qaIds: [] },
    { text: "换线", branches: [{ when: "换了也不行", action: "goto", goto: 1 }], qaIds: [], scripts: [{ lang: "en", text: "Please try another cable." }] },
    { text: "收尾", branches: [{ when: "好了", action: "end" }], qaIds: [] },
  ],
  tips: null,
  qaIds: [],
};

describe("写卡表单", () => {
  it("内容与表单互转不丢东西；标签按逗号拆开，空提示存 null", () => {
    const form = contentToForm(content);
    expect(form.tagsText).toBe("连接，首次使用");
    expect(form.steps[1].branches[0]).toEqual({ when: "换了也不行", action: "goto", goto: "1" });
    expect(toCardContent(form)).toEqual(content);
    expect(toCardContent({ ...form, tips: "  " }).tips).toBeNull();
  });

  it("错误落在表单字段上：调用条件、标签、没选步号的跳转", () => {
    const form = contentToForm(content);
    const bad = cardFormSchema.safeParse({
      ...form,
      conditions: [{ value: " " }],
      steps: [
        { text: "一", branches: [{ ...emptyBranch(), when: "x", action: "goto" }], qaIds: [], scripts: [{ lang: "en", text: " " }] },
        { text: "二", branches: [], qaIds: [], scripts: [] },
      ],
    });
    const paths = bad.error?.issues.map((i) => i.path.join("."));
    expect(paths).toContain("conditions.0.value");
    expect(paths).toContain("steps.0.branches.0.goto");
    expect(paths).toContain("steps.0.scripts.0.text");
    expect(cardFormSchema.safeParse({ ...form, tagsText: "一二三四五六七八九十一二三四五六七八九十多" }).error?.issues.map((i) => i.path.join("."))).toContain("tagsText");
  });

  it("版本对比逐字段给出改前改后文字；产品与问答换成名字", () => {
    const after: CardContent = { ...content, productIds: ["p1"], steps: [content.steps[0]], tips: "先安抚" };
    const d = diffCards(content, after, { product: () => "Tail 2", qa: () => "", stage: () => "售后", markets: () => "全部站点", lang: () => "英语" }).filter((x) => x.before !== x.after);
    expect(d.map((x) => x.key)).toEqual(["steps", "scripts", "tips", "products"]);
    expect(d.find((x) => x.key === "steps")).toMatchObject({
      before: "1. 问系统\n   如果急用 → 转人工\n2. 换线\n   如果换了也不行 → 跳到第 1 步\n3. 收尾\n   如果好了 → 结束",
      after: "1. 问系统\n   如果急用 → 转人工",
    });
    expect(d.find((x) => x.key === "scripts")).toMatchObject({ before: "第 2 步 英语：Please try another cable.", after: "（无）" });
    expect(d.find((x) => x.key === "products")).toMatchObject({ before: "通用", after: "Tail 2" });
  });

  it("挪动步骤：跳步编号跟着换", () => {
    // 第 3 步挪到第 1 步：原 1→2、2→3、3→1
    expect([1, 2, 3].map(movedNo(2, 0))).toEqual([2, 3, 1]);
    expect([1, 2, 3].map(movedNo(0, 1))).toEqual([2, 1, 3]);
    const form = contentToForm(content);
    // 第 1、2 步对调后，原第 2 步（现在第 1 步）跳到「第 1 步」要改成第 2 步
    const swapped = [form.steps[1], form.steps[0], form.steps[2]];
    expect(gotoFixes(swapped, movedNo(1, 0))).toEqual([{ step: 0, branch: 0, goto: "2", lost: false }]);
  });

  it("删掉步骤：后面的跳步减一，跳到被删那步的清空并标出来", () => {
    expect([1, 2, 3].map(removedNo(1))).toEqual([1, undefined, 2]);
    const form = contentToForm({ ...content, steps: [...content.steps, { text: "回访", branches: [{ when: "没解决", action: "goto", goto: 3 }], qaIds: [] }] });
    // 删第 1 步：原第 2 步跳到第 1 步 → 清空；原第 4 步跳到第 3 步 → 第 2 步
    const rest = form.steps.slice(1);
    expect(gotoFixes(rest, removedNo(0))).toEqual([
      { step: 0, branch: 0, goto: "", lost: true },
      { step: 2, branch: 0, goto: "2", lost: false },
    ]);
  });

  it("流程图预览：没选好的跳步先不画，空步骤写还没写", () => {
    const form = contentToForm(content);
    const steps = previewSteps([{ ...form.steps[0], text: " ", branches: [{ when: "x", action: "goto", goto: "" }, { when: "", action: "end", goto: "" }] }, form.steps[1]]);
    expect(steps[0]).toMatchObject({ text: "还没写这一步", branches: [{ when: "（条件还没写）", action: "end" }] });
    expect(steps[1].branches).toEqual([{ when: "换了也不行", action: "goto", goto: 1 }]);
  });
});
