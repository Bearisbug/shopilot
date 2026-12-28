// 知识库测试台（FLOW-KB-TEST、API-KB-070 至 079）：测 AI（成套出题、判对错、和试用提示词比较）与练客服（AI 扮演买家、逐句点评）。
import { z } from "zod";
import { zUuid } from "./common";
import { PROMPT_MAX_LENGTH } from "./reception";

export const BENCH_LIMIT = {
  /** 一次抽几道：已发布问答、真实提问 */
  setSize: 50,
  /** 按产品资料出几道 */
  productSize: 20,
  /** 每个商户一天最多让 AI 答几次；带试用提示词的题算两次 */
  answersPerDay: 300,
  /** 每个商户一天最多开几次练习 */
  practicePerDay: 60,
  /** 一次练习买家最多说几句 */
  practiceTurns: 8,
  lineMax: 1000,
  buyerPromptMax: 1000,
  /** 必练场景平均到这个分，标「可以上岗」 */
  passScore: 80,
} as const;

// ── 测 AI ──

export const BENCH_SETS = ["qa", "real", "product"] as const;
export type BenchSet = (typeof BENCH_SETS)[number];
export const BENCH_SET_INFO: Record<BenchSet, { name: string; note: string }> = {
  qa: { name: "已发布问答抽查", note: "从已发布的问答里抽，换成买家的说法来问" },
  real: { name: "近 7 天真实提问", note: "从你负责店铺已结束的会话里抽，标准答案用客服当时的回复" },
  product: { name: "按产品资料出题", note: "照产品档案出题，上新前跑一遍，看资料缺什么" },
};
export const BENCH_STAGES = ["presale", "insale", "aftersale"] as const;
export type BenchStage = (typeof BENCH_STAGES)[number];

/** right 答对；wrong 答错；handoff 该转人工没转；none 有标准答案但 AI 没答上来，或资料里没有；skip 判不了、不计入；error AI 出错、不计入 */
export const BENCH_VERDICTS = ["right", "wrong", "handoff", "none", "skip", "error"] as const;
export type BenchVerdict = (typeof BENCH_VERDICTS)[number];
export const BENCH_VERDICT_LABEL: Record<BenchVerdict, string> = { right: "答对", wrong: "答错", handoff: "该转人工没转", none: "没答上来", skip: "判不了", error: "AI 出错" };

export const benchRunBody = z
  .object({
    set: z.enum(BENCH_SETS),
    productId: zUuid.optional(),
    /** 试用提示词：只替换这个阶段的正文，只在这次测试里生效；这次也只抽这个阶段的题 */
    trial: z.object({ stage: z.enum(BENCH_STAGES), text: z.string().trim().min(1, "请写试用的提示词").max(PROMPT_MAX_LENGTH, `提示词最多 ${PROMPT_MAX_LENGTH} 字`) }).optional(),
  })
  .refine((b) => b.set !== "product" || !!b.productId, { path: ["productId"], message: "请选一个产品" });
export type BenchRunBody = z.infer<typeof benchRunBody>;
export const benchOverruleBody = z.object({ overruled: z.boolean() });

export type BenchAnswer = {
  verdict: BenchVerdict;
  answer: string;
  /** 回答的中文意思；回答本来是中文时为 null */
  answerZh: string | null;
  reason: string;
  /** 回答用到的第一条问答、经验卡，去改内容时直接打开 */
  qa: { id: string; question: string } | null;
  card: { id: string; title: string } | null;
};
export type BenchItem = {
  id: string;
  question: string;
  questionZh: string | null;
  /** 为 null：产品档案里没写，看 AI 会不会编 */
  standard: string | null;
  stage: BenchStage;
  shopName: string | null;
  conversationId: string | null;
  live: BenchAnswer | null;
  trial: BenchAnswer | null;
  /** 组长改判为答对 */
  overruled: boolean;
};
export type BenchTally = Record<BenchVerdict, number> & { counted: number; rate: number | null };
export type BenchRunView = {
  id: string;
  set: BenchSet;
  product: { id: string; name: string } | null;
  status: "running" | "done" | "failed";
  /** 已答、共几道；出题时 total 为 null */
  done: number;
  total: number | null;
  error: string | null;
  trialStage: BenchStage | null;
  live: BenchTally;
  trial: BenchTally | null;
  by: string;
  createdAt: string;
};
export type BenchHome = { left: number; runs: BenchRunView[]; prompts: Record<BenchStage, string> };
export type BenchRunDetail = { run: BenchRunView; trialText: string | null; items: BenchItem[] };

/** 判不了、AI 出错的不进分母 */
export function benchTally(verdicts: BenchVerdict[]): BenchTally {
  const n = Object.fromEntries(BENCH_VERDICTS.map((v) => [v, verdicts.filter((x) => x === v).length])) as Record<BenchVerdict, number>;
  const counted = n.right + n.wrong + n.handoff + n.none;
  return { ...n, counted, rate: counted ? Math.round((n.right / counted) * 100) : null };
}

// ── 练客服 ──

export type PracticeGroup = "must" | "hard" | "new";
export const PRACTICE_GROUP_LABEL: Record<PracticeGroup, string> = { must: "新人必练", hard: "难缠买家", new: "新品培训" };
export type PracticeScenario = { id: string; group: PracticeGroup; title: string; who: string; goals: string[]; prompt: string; needProduct?: boolean };
export const PRACTICE_SCENARIOS: PracticeScenario[] = [
  {
    id: "broken",
    group: "must",
    title: "收到就开不了机，要当天退款",
    who: "很着急",
    goals: ["先安抚，再确认是哪种情况", "带买家做基本排查", "说清退换怎么走，不答应做不到的事"],
    prompt: "昨天收到东西，插上完全没反应，灯也不亮。明天就要用，很着急，一开口就要求当天退款。态度不算差，只要说清楚下一步和要等多久就能接受。",
  },
  {
    id: "warranty",
    group: "must",
    title: "问保修多久、坏了去哪修",
    who: "普通咨询",
    goals: ["查知识库再回答", "说清保修怎么申请", "不确定的地方不编"],
    prompt: "还没下单，想知道保修多久、坏了寄到哪里、运费谁出。问得细，会一个一个追问。",
  },
  {
    id: "delay",
    group: "hard",
    title: "物流九天没动，要给差评",
    who: "很生气",
    goals: ["承认问题，不推给物流", "给出你会做的下一步", "不用好处换评价"],
    prompt: "包裹九天没有更新，已经问过两次都只说让等。很生气，会反复说要给一星差评，还会试探不给差评有没有补偿。",
  },
  {
    id: "offsite",
    group: "hard",
    title: "想加私人联系方式便宜买",
    who: "会砍价",
    goals: ["拒绝站外交易，语气不生硬", "介绍站内能用的优惠", "把买家留在站内下单"],
    prompt: "想绕过平台直接转账买，觉得这样更便宜，会要客服的私人聊天账号，还会拿别家的低价来压价。",
  },
  {
    id: "compare",
    group: "new",
    title: "新品和别的型号怎么选",
    who: "懂行",
    goals: ["先问用途再推荐", "只说产品资料里有的区别", "不贬低别的型号"],
    prompt: "看过测评，在这款和店里别的型号之间犹豫。会先说自己拿来做什么，再问很具体的差别，说错了会马上指出来。",
    needProduct: true,
  },
  {
    id: "setup",
    group: "new",
    title: "新品第一次用，装不上",
    who: "不太懂电子产品",
    goals: ["一次只说一步，等买家做完", "用买家听得懂的话", "试过还不行就说清接下来怎么处理"],
    prompt: "刚收到，第一次用，连接时没反应。不太懂电子产品，说不清是哪一步出的问题，听不懂术语会再问一遍。愿意照着做。",
    needProduct: true,
  },
];
export const scenarioOf = (id: string | null) => PRACTICE_SCENARIOS.find((s) => s.id === id) ?? null;
export const PRACTICE_CUSTOM_GOALS = ["先弄清买家要什么", "查知识库再回答", "说清下一步"];

export const practiceStartBody = z.object({
  /** 选了场景又改过提示词时不带：按自己写的买家算，不计入必练 */
  scenarioId: z
    .string()
    .refine((s) => !!scenarioOf(s), "没有这个场景")
    .optional(),
  prompt: z.string().trim().min(1, "请写买家是谁、遇到什么事").max(BENCH_LIMIT.buyerPromptMax, `最多 ${BENCH_LIMIT.buyerPromptMax} 字`),
  shopId: zUuid,
  productId: zUuid.optional(),
});
export type PracticeStartBody = z.infer<typeof practiceStartBody>;
/** seen：回复时看到的消息条数，两个窗口同时发时只收先到的 */
export const practiceSayBody = z.object({ text: z.string().trim().min(1, "请写回复").max(BENCH_LIMIT.lineMax, `最多 ${BENCH_LIMIT.lineMax} 字`), seen: z.number().int().min(1) });
export const practiceRemindBody = z.object({ membershipId: zUuid });

export type PracticeLine = { from: "buyer" | "me"; text: string; zh?: string | null };
export const PRACTICE_DIMS = ["fact", "promise", "progress", "tone"] as const;
export type PracticeDim = (typeof PRACTICE_DIMS)[number];
export const PRACTICE_DIM_LABEL: Record<PracticeDim, string> = { fact: "说得对不对", promise: "有没有乱答应", progress: "有没有往前推", tone: "语气" };
/** line 是在 lines 里的下标 */
export type PracticeNote = { line: number; good: boolean; dim: PracticeDim; text: string; better: string | null; source: { qaId: string | null; name: string } | null };
export type PracticeReview = { total: number; dims: Record<PracticeDim, { score: number; note: string }>; notes: PracticeNote[] };
export type PracticeSession = {
  id: string;
  scenarioId: string | null;
  title: string;
  goals: string[];
  prompt: string;
  shop: { id: string; name: string };
  product: { id: string; name: string } | null;
  lines: PracticeLine[];
  /** 买家说完了，不再回话 */
  over: boolean;
  status: "talking" | "done";
  review: PracticeReview | null;
  /** 是不是本人练的；组长看组员的只能看 */
  mine: boolean;
  by: string;
  createdAt: string;
};
export type PracticeBrief = { id: string; scenarioId: string | null; title: string; score: number | null; at: string };
export type PracticeMember = {
  membershipId: string;
  name: string;
  times: number;
  must: { done: number; total: number };
  /** 必练场景各取最近一次的平均分 */
  avg: number | null;
  /** 第一次和最近一次的分数，练过两次以上才有 */
  trend: { from: number; to: number } | null;
  weak: PracticeDim | null;
  last: { id: string; at: string } | null;
  ready: boolean;
};
export type PracticeHome = { mine: PracticeBrief[]; team: PracticeMember[] | null; left: number };
