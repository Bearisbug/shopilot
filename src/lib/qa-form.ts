// 知识库页的纯函数：问答表单与 API-KB-014 请求体互转、标签文本解析、页签取值（PAGE-RECEPTION-KB）
import { z } from "zod";
import { TRANSLATE_TARGETS } from "@/contracts/conversations";
import { KNOWLEDGE_MARKETS, qaBody, QA_STAGES, type KnowledgeQa, type QaBody } from "@/contracts/knowledge";

/** 表单值：问法用对象数组（useFieldArray 要求），标签是一段文本 */
const questionRows = z.array(z.object({ value: z.string() }));
const qaFields = z.object({
  questions: questionRows,
  answer: z.string(),
  answerVariants: z.array(z.object({ lang: z.enum(TRANSLATE_TARGETS), text: z.string(), questions: questionRows.optional() })),
  productIds: z.array(z.string()),
  stage: z.enum(QA_STAGES),
  markets: z.array(z.enum(KNOWLEDGE_MARKETS)),
  tagsText: z.string(),
});
export type QaFormValues = z.infer<typeof qaFields>;

/** 标签：中英文逗号、顿号、分号或换行分隔，去空、去重，保留先后 */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const t of text.split(/[,，、;；\n]/)) {
    const s = t.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function qaToForm(qa?: Pick<KnowledgeQa, "questions" | "answer" | "answerVariants" | "products" | "stage" | "markets" | "tags">): QaFormValues {
  if (!qa) return { questions: [{ value: "" }], answer: "", answerVariants: [], productIds: [], stage: "any", markets: ["ALL"], tagsText: "" };
  return {
    questions: qa.questions.map((value) => ({ value })),
    answer: qa.answer,
    answerVariants: qa.answerVariants.map(({ lang, text, questions }) => ({ lang, text, questions: (questions ?? []).map((value) => ({ value })) })),
    productIds: qa.products.map((p) => p.id),
    stage: qa.stage,
    markets: qa.markets,
    tagsText: qa.tags.join("，"),
  };
}

export function formToBody(v: QaFormValues): z.input<typeof qaBody> {
  return {
    questions: v.questions.map((q) => q.value.trim()),
    answer: v.answer.trim(),
    answerVariants: v.answerVariants.map(({ lang, text, questions }) => ({
      lang,
      text: text.trim(),
      ...(questions?.length ? { questions: questions.map((q) => q.value.trim()) } : {}),
    })),
    productIds: v.productIds,
    stage: v.stage,
    markets: v.markets,
    tags: parseTags(v.tagsText),
  };
}

/** 默认和语言版本的问法都用对象行；后端字段报错与本地校验共用映射。 */
export function qaFormPath(path: PropertyKey[]): PropertyKey[] {
  if (path.at(-2) === "questions" && typeof path.at(-1) === "number") return [...path, "value"];
  if (path[0] === "tags") return ["tagsText"];
  return path[0] === "answerVariants" ? path : path.slice(0, 1);
}

/** 表单校验只用契约里的 qaBody，不另写一套规则 */
export const qaFormSchema = qaFields.superRefine((v, ctx) => {
  const r = qaBody.safeParse(formToBody(v));
  if (r.success) return;
  for (const issue of r.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: qaFormPath(issue.path) });
});

export function toQaBody(v: QaFormValues): QaBody {
  return qaBody.parse(formToBody(v));
}

/**
 * 管理视图的页签（PAGE-KNOWLEDGE）：产品、问答、经验卡、快捷回复、待审核、检查，资料、测试台。
 * 地址里不认识的值回到「待审核」；旧链接 ?tab=learning 也打开「待审核」；?tab=practice 打开测试台的「练客服」；没带页签但带着资料或经验卡参数时停在「资料」「经验卡」
 */
export const KB_TABS = ["products", "qa", "cards", "quick", "review", "check", "docs", "test"] as const;
export type KbTab = (typeof KB_TABS)[number];
export function kbTab(tab: string | null, hasDoc: boolean, hasCard = false): KbTab {
  if (tab === "practice") return "test";
  if ((KB_TABS as readonly string[]).includes(tab ?? "")) return tab as KbTab;
  if (tab === null && hasDoc) return "docs";
  if (tab === null && hasCard) return "cards";
  return "review";
}
