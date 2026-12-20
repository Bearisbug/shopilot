// 写卡表单与 CardContent 互转（PAGE-RECEPTION-KB 经验卡页签，API-KB-030、API-KB-032、API-KB-012 带卡测试）：
// 调用条件用对象数组（useFieldArray 要求），跳转步号在表单里是字符串（Select 取值），标签是一段文本（界面不再编辑，保存时原样带上）；
// 问答与话术挂在每一步上，话术只带原文，中文释义由服务端保存时补；校验只用契约里的 zCardContent。
import { z } from "zod";
import { BRANCH_ACTIONS, CONDITION_MODES, normalizeCardContent, zCardContent, type BranchAction, type CardBranch, type CardContent, type CardScript, type CardStep, type ConditionMode, type ExperienceCard } from "@/contracts/cards";
import { TRANSLATE_TARGETS } from "@/contracts/conversations";
import { KNOWLEDGE_MARKETS, QA_STAGES, type KnowledgeMarket, type QaStage } from "@/contracts/knowledge";
import { parseTags } from "./qa-form";

export type CardBranchValues = { when: string; action: BranchAction; goto: string };
export type CardScriptValues = { lang: CardScript["lang"]; text: string };
export type CardStepValues = { text: string; branches: CardBranchValues[]; qaIds: string[]; scripts: CardScriptValues[] };
export type CardFormValues = {
  title: string;
  productIds: string[];
  stage: QaStage;
  markets: KnowledgeMarket[];
  tagsText: string;
  conditions: Array<{ value: string }>;
  conditionMode: ConditionMode;
  steps: CardStepValues[];
  tips: string;
};

export const emptyStep = (): CardStepValues => ({ text: "", branches: [], qaIds: [], scripts: [] });
export const emptyBranch = (): CardBranchValues => ({ when: "", action: "handoff", goto: "" });

export function cardToForm(c?: Pick<ExperienceCard, "title" | "products" | "stage" | "markets" | "tags" | "conditions" | "conditionMode" | "steps" | "tips">): CardFormValues {
  if (!c) return { title: "", productIds: [], stage: "aftersale", markets: ["ALL"], tagsText: "", conditions: [{ value: "" }], conditionMode: "all", steps: [emptyStep()], tips: "" };
  return contentToForm({ ...c, productIds: c.products.map((p) => p.id), qaIds: [] });
}

export function contentToForm(content: CardContent): CardFormValues {
  const c = normalizeCardContent(content);
  return {
    title: c.title,
    productIds: c.productIds,
    stage: c.stage,
    markets: c.markets,
    tagsText: c.tags.join("，"),
    conditions: c.conditions.map((value) => ({ value })),
    conditionMode: c.conditionMode,
    steps: c.steps.map((s) => ({ text: s.text, branches: s.branches.map((b) => ({ when: b.when, action: b.action, goto: b.goto ? String(b.goto) : "" })),
      qaIds: s.qaIds,
      scripts: (s.scripts ?? []).map((x) => ({ lang: x.lang, text: x.text })),
    })),
    tips: c.tips ?? "",
  };
}

/** 本机草稿是旧写法（问答挂在整卡上、步骤上没有 qaIds）时补齐：整卡问答挂到第 1 步 */
export function upgradeFormValues(v: CardFormValues & { qaIds?: string[] }): CardFormValues {
  const { qaIds: legacy = [], ...rest } = v;
  const steps = rest.steps.map((s) => ({ ...s, qaIds: s.qaIds ?? [], scripts: s.scripts ?? [] }));
  if (steps.length > 0 && legacy.length > 0 && steps.every((s) => s.qaIds.length === 0)) steps[0] = { ...steps[0], qaIds: legacy };
  return { ...rest, steps };
}

export function formToContent(v: CardFormValues): z.input<typeof zCardContent> {
  return {
    title: v.title.trim(),
    productIds: v.productIds,
    stage: v.stage,
    markets: v.markets,
    tags: parseTags(v.tagsText),
    conditions: v.conditions.map((c) => c.value.trim()),
    conditionMode: v.conditionMode,
    steps: v.steps.map((s) => ({
      text: s.text.trim(),
      branches: s.branches.map((b) => ({ when: b.when.trim(), action: b.action, ...(b.action === "goto" ? { goto: Number(b.goto) || 0 } : {}) })),
      qaIds: s.qaIds,
      ...(s.scripts.length ? { scripts: s.scripts.map((x) => ({ lang: x.lang, text: x.text.trim() })) } : {}),
    })),
    tips: v.tips.trim() || null,
    qaIds: [],
  };
}

/** 契约的问题路径换成表单字段路径：conditions.N → conditions.N.value，tags.* → tagsText，goto 为 0 时报在 goto 上 */
function formPath(path: PropertyKey[]): PropertyKey[] {
  const [head, i] = path;
  if (head === "conditions" && typeof i === "number") return ["conditions", i, "value"];
  if (head === "tags") return ["tagsText"];
  return path;
}

export const cardFormSchema = z
  .object({
    title: z.string(),
    productIds: z.array(z.string()),
    stage: z.enum(QA_STAGES),
    markets: z.array(z.enum(KNOWLEDGE_MARKETS)),
    tagsText: z.string(),
    conditions: z.array(z.object({ value: z.string() })),
    conditionMode: z.enum(CONDITION_MODES),
    steps: z.array(
      z.object({
        text: z.string(),
        branches: z.array(z.object({ when: z.string(), action: z.enum(BRANCH_ACTIONS), goto: z.string() })),
        qaIds: z.array(z.string()),
        scripts: z.array(z.object({ lang: z.enum(TRANSLATE_TARGETS), text: z.string() })),
      }),
    ),
    tips: z.string(),
  })
  .superRefine((v, ctx) => {
    const r = zCardContent.safeParse(formToContent(v));
    if (r.success) return;
    for (const issue of r.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: formPath(issue.path) });
  });

export function toCardContent(v: CardFormValues): CardContent {
  return zCardContent.parse(formToContent(v));
}

/** 挪动第 from 步到 to（下标）后，原来的第 n 步变成第几步 */
export const movedNo = (from: number, to: number) => (n: number) => {
  const f = from + 1;
  const t = to + 1;
  if (n === f) return t;
  if (f < t && n > f && n <= t) return n - 1;
  if (f > t && n >= t && n < f) return n + 1;
  return n;
};
/** 删掉第 index 步（下标）后，原来的第 n 步变成第几步；被删的那步为 undefined */
export const removedNo = (index: number) => (n: number) => (n === index + 1 ? undefined : n > index + 1 ? n - 1 : n);

/**
 * 步骤挪位或删掉以后（steps 已是操作后的数组），分支里的「跳到第几步」要改成什么：只列要改的；
 * 跳到被删那步的 goto 清空，lost 为 true，界面标红让人重选
 */
export function gotoFixes(steps: CardStepValues[], renumber: (n: number) => number | undefined) {
  const out: Array<{ step: number; branch: number; goto: string; lost: boolean }> = [];
  steps.forEach((s, i) =>
    s.branches.forEach((b, j) => {
      const n = Number(b.goto);
      if (b.action !== "goto" || !n) return;
      const next = renumber(n);
      if (next === n) return;
      out.push({ step: i, branch: j, goto: next ? String(next) : "", lost: !next });
    }),
  );
  return out;
}

/** 写卡时的流程图预览：表单还没填完也能画；跳步没选好或跳到本步、不存在的步的分支先不画，没写的步骤写「还没写」 */
export function previewSteps(steps: CardStepValues[]): CardStep[] {
  return steps.map((s, i) => ({
    text: s.text.trim() || "还没写这一步",
    qaIds: s.qaIds,
    branches: s.branches.flatMap((b): CardBranch[] => {
      const when = b.when.trim() || "（条件还没写）";
      if (b.action !== "goto") return [{ when, action: b.action }];
      const n = Number(b.goto);
      return n >= 1 && n <= steps.length && n !== i + 1 ? [{ when, action: "goto", goto: n }] : [];
    }),
    scripts: s.scripts.filter((x) => x.text.trim()),
  }));
}

/** 两版内容逐字段比较用的文本；产品与问答换成名字（删了的显示「已删除」），问答按步列出 */
export type CardDiffField = { key: string; label: string; before: string; after: string };
export function diffCards(
  a: CardContent,
  b: CardContent,
  names: { product: (id: string) => string; qa: (id: string) => string; stage: (s: QaStage) => string; markets: (m: KnowledgeMarket[]) => string; lang: (l: string) => string },
): CardDiffField[] {
  const modeText = (m: ConditionMode) => (m === "all" ? "全部满足" : "满足任一");
  const branchText = (br: CardContent["steps"][number]["branches"][number]) => `如果${br.when} → ${br.action === "handoff" ? "转人工" : br.action === "ticket" ? "建工单" : br.action === "end" ? "结束" : `跳到第 ${br.goto} 步`}`;
  const stepsText = (c: CardContent) => c.steps.map((s, i) => [`${i + 1}. ${s.text}`, ...s.branches.map((br) => `   ${branchText(br)}`)].join("\n")).join("\n");
  const fields: Array<[string, string, (c: CardContent) => string]> = [
    ["title", "标题", (c) => c.title],
    ["conditions", "调用条件", (c) => `${modeText(c.conditionMode)}\n${c.conditions.map((x) => `· ${x}`).join("\n")}`],
    ["steps", "处理步骤", stepsText],
    ["scripts", "每步话术", (c) => c.steps.flatMap((st, i) => (st.scripts ?? []).map((x) => `第 ${i + 1} 步 ${names.lang(x.lang)}：${x.text}`)).join("\n") || "（无）"],
    ["tips", "沟通提示", (c) => c.tips ?? "（无）"],
    ["products", "产品", (c) => (c.productIds.length ? c.productIds.map(names.product).join("、") : "通用")],
    ["stage", "服务阶段", (c) => names.stage(c.stage)],
    ["markets", "适用站点", (c) => names.markets(c.markets)],
    ["tags", "标签", (c) => (c.tags.length ? c.tags.join("，") : "（无）")],
    ["qa", "每步问答", (c) => (c.qaIds.length ? c.steps.flatMap((st, i) => (st.qaIds.length ? [`第 ${i + 1} 步：${st.qaIds.map(names.qa).join("、")}`] : [])).join("\n") : "（无）")],
  ];
  return fields.map(([key, label, f]) => ({ key, label, before: f(a), after: f(b) }));
}
