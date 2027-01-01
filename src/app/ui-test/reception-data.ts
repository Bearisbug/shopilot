import { ASSIGNEES, AUTO_CLOSE_DAYS, type Assignee, DUE_OPTIONS, dueKey, dueLabel, MANUAL_ONLY_TYPES, PROMPT_STAGE_KEYS, type PromptStageKey, REMIND_KIND, REMIND_MINUTES, REMIND_OPTIONS, type ReceptionMode, remindLabel, type Schedule, TICKET_TYPES, type TicketTypeKey } from "@/contracts/reception";
import { DEFAULT_PROMPTS, STAGE_LABEL } from "@/server/ai/prompts";
import { SHOPS } from "./dashboard-global-data";
import type { ReceptionPage } from "./place";

/* 「接待设置」的演示数据。选项、上限和默认提示词用正式版同一份，店铺和看板是同一批 */

export const TODAY = "2026-12-07";

type ShopMode = { in: ReceptionMode; off: ReceptionMode; read: boolean };
type TypeRule = { due: string; assignee: Assignee; remind: string; auto: boolean };
export type Reception = {
  /** 按店铺名 */
  shops: Record<string, ShopMode>;
  timezone: string;
  schedule: Schedule;
  holidays: readonly string[];
  keywords: readonly string[];
  threshold: number;
  sla: number;
  /** 待认领多少分钟后提醒，none 是不提醒 */
  remind: string;
  voice: string;
  stages: Record<PromptStageKey, string>;
  /** 每段保存过的版本，新的在前 */
  versions: Record<PromptStageKey, readonly { at: string; text: string }[]>;
  types: Record<TicketTypeKey, TypeRule>;
  /** 已解决多少天后自动关闭，never 是不关 */
  autoClose: string;
};

const shift = (on: boolean) => ({ on, start: "09:00", end: "18:00" });
const CUSTOM_AT = "11-10 14:49";
const stages = Object.fromEntries(PROMPT_STAGE_KEYS.map((s) => [s, `${DEFAULT_PROMPTS[s]}\n先给结论，再给下一步，不重复买家问过的话。`])) as Reception["stages"];

export const RECEPTION: Reception = {
  shops: Object.fromEntries(SHOPS.map((s) => [s.name, s.platform === "tiktok" ? { in: "auto", off: "auto", read: true } : { in: "assist", off: "assist", read: true }])),
  timezone: "Asia/Kuala_Lumpur",
  schedule: { mon: shift(true), tue: shift(true), wed: shift(true), thu: shift(true), fri: shift(true), sat: shift(false), sun: shift(false) },
  holidays: [],
  keywords: ["转人工", "投诉", "退款", "人工客服", "refund", "complaint", "human"],
  threshold: 0.6,
  sla: 15,
  remind: "10",
  voice: "语气专业、亲切、简洁，称呼买家为「您」。\n先给结论或安抚，再给关键信息，最后给下一步。\n默认 1 到 3 句；问题复杂时分点写，不超过 3 条。\n不夸大，不承诺做不到的事，不确定时先确认再回答。",
  stages,
  versions: Object.fromEntries(PROMPT_STAGE_KEYS.map((s) => [s, [{ at: CUSTOM_AT, text: stages[s] }]])) as unknown as Reception["versions"],
  types: {
    return_refund: { due: "", assignee: "claimer", remind: "6", auto: true },
    cancel_request: { due: "hours:24", assignee: "claimer", remind: "6", auto: true },
    logistics: { due: "hours:24", assignee: "shop_lead", remind: "6", auto: true },
    invoice: { due: "businessDays:2", assignee: "creator", remind: "20", auto: true },
    stock: { due: "days:3", assignee: "creator", remind: "20", auto: false },
    handover: { due: "afterShiftStartMinutes:60", assignee: "shop_lead", remind: "20", auto: true },
    internal: { due: "businessDays:1", assignee: "creator", remind: "20", auto: false },
  },
  autoClose: "7",
};

/** 每一页管哪几项：判断这一页有没有没保存的改动 */
const PAGE_KEYS: Record<ReceptionPage, readonly (keyof Reception)[]> = {
  modes: ["shops"],
  hours: ["timezone", "schedule", "holidays", "keywords", "threshold", "sla", "remind"],
  prompts: ["voice", "stages"],
  types: ["types", "autoClose"],
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const changedIn = (page: ReceptionPage, draft: Reception, saved: Reception) => PAGE_KEYS[page].some((k) => !same(draft[k], saved[k]));

// ── 店铺模式 ──

export const MODE_HELP = [
  { term: "不接待", text: "只收消息；会话直接进待认领" },
  { term: "影子", text: "AI 生成但不发；影子回复只给管理员和组长在会话里看" },
  { term: "辅助", text: "AI 出草稿，客服确认后发" },
  { term: "自动", text: "AI 直接发送；转人工时先回一句安抚（仅 TikTok Shop）" },
];
const LADDER = [
  { label: "影子", note: "AI 只生成不发送" },
  { label: "辅助", note: "AI 出草稿，人工确认" },
  { label: "部分时段自动", note: "工作时间内或外有一段 AI 直接发" },
  { label: "全店自动", note: "工作时间内外都由 AI 直接发" },
];
function stageOf({ in: a, off: b }: ShopMode) {
  if (a === "auto" && b === "auto") return "全店自动";
  if (a === "auto" || b === "auto") return "部分时段自动";
  if (a === "assist" || b === "assist") return "辅助";
  return a === "shadow" || b === "shadow" ? "影子" : undefined;
}
const namesOf = (names: string[]) => (names.length === 0 ? "暂无店铺" : names.length <= 2 ? names.join("、") : `${names.slice(0, 2).join("、")} 等 ${names.length} 家`);
/** 各阶段有几家店、是哪几家 */
export const ladderOf = (r: Reception) =>
  LADDER.map((l) => {
    const names = SHOPS.filter((s) => stageOf(r.shops[s.name]) === l.label).map((s) => s.name);
    return { ...l, count: names.length, names: namesOf(names) };
  });

// ── 工作时间与转人工 ──

export const DAY_LABEL = { mon: "周一", tue: "周二", wed: "周三", thu: "周四", fri: "周五", sat: "周六", sun: "周日" } as const;
/** 半小时一档 */
const CLOCKS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const asOptions = (list: readonly string[]) => list.map((v) => ({ value: v, label: v }));
export const STARTS = asOptions(CLOCKS.slice(0, -1));
export const endsAfter = (start: string) => asOptions(CLOCKS.filter((c) => c > start));
export const REMINDS = [...REMIND_MINUTES.map((m) => ({ value: String(m), label: `${m} 分钟后通知组长` })), { value: "none", label: "不提醒" }];

// ── 语气与提示词 ──

export const VARIABLES = [
  { term: "{shop_name}", text: "店铺名" },
  { term: "{platform}", text: "平台（Shopee 或 TikTok）" },
  { term: "{market}", text: "站点，如 MY、TH" },
  { term: "{merchant_name}", text: "商户名" },
];
export const STAGE_RULES = ["消息指向某张订单时只看这一单", "有未终结售后为售后", "有未完结订单或取消处理中为售中", "60 天内已完成或已签收为售后", "没有进行中的订单为售前", "订单还没同步完时按关键词判断，仍判断不了为未确认"].map((r, i) => `${i + 1}. ${r}`).join("\n");

// ── 工单类型与时限 ──

const ASSIGNEE: Record<Assignee, string> = { claimer: "会话认领人", shop_lead: "主负责人", creator: "建单人" };
export const ASSIGNEE_OPTIONS = ASSIGNEES.map((a) => ({ value: a, label: ASSIGNEE[a] }));
export const CLOSE_OPTIONS = [...AUTO_CLOSE_DAYS.map((d) => ({ value: String(d), label: `${d} 天后` })), { value: "never", label: "不自动关闭" }];
const DUE_NOTE: Partial<Record<TicketTypeKey, string>> = { cancel_request: "仅 Shopee，且不晚于最晚发货", logistics: "平台没有截止时间时", stock: "没有关联订单时", handover: "下个工作时段开始后" };
const TYPE_INFO: Record<TicketTypeKey, string> = {
  return_refund: "买家申请退货退款时自动建单。时限取平台给的截止时间。",
  cancel_request: "买家申请取消订单时自动建单。TikTok Shop 用平台的截止时间，Shopee 没有给，用商户时限。",
  logistics: "揽收失败、派送失败、丢件，或 72 小时没有新轨迹时自动建单。优先用平台的截止时间。",
  invoice: "客服手动建；发票邮件被退回时自动建单。",
  stock: "只能手动建。有关联订单时，时限取最晚发货时间。",
  handover: "下班时还在处理、买家在等回复的会话自动建单，也可以手动建。",
  internal: "只能手动建，用于售前技术、价格审批。",
};
export const TYPE_ROWS = TICKET_TYPES.map((type) => {
  const kind = REMIND_KIND[type];
  return {
    type,
    info: TYPE_INFO[type],
    dueNote: DUE_NOTE[type],
    /** 空的是以平台为准，不能改 */
    dues: DUE_OPTIONS[type]?.map((d) => ({ value: dueKey(d), label: dueLabel(d) })),
    reminds: REMIND_OPTIONS[kind].map((n) => ({ value: String(n), label: remindLabel({ [kind]: n }) })),
    manual: MANUAL_ONLY_TYPES.includes(type),
  };
});

/** 标题下面那一行，按已保存的算 */
export function factsOf(page: ReceptionPage, r: Reception) {
  if (page === "modes") return [`${SHOPS.length} 家店`, ...ladderOf(r).filter((l) => l.count).map((l) => `${l.label} ${l.count}`)].join(" · ");
  if (page === "hours") return `时区 ${r.timezone} · 转人工关键词 ${r.keywords.length} 个 · 接待时限 ${r.sla} 分钟`;
  if (page === "types") return `${TYPE_ROWS.length} 类工单 · ${TYPE_ROWS.filter((t) => !t.manual && r.types[t.type].auto).length} 类自动建单 · 平台给了截止时间的以平台为准`;
  const custom = PROMPT_STAGE_KEYS.filter((s) => r.stages[s] !== DEFAULT_PROMPTS[s]).length;
  return `品牌语气${r.voice.trim() ? "已填" : "未填"} · 阶段提示词 ${PROMPT_STAGE_KEYS.length} 段（${custom ? `${custom} 段已自定义` : "都是内置默认"}） · 护栏锁定`;
}

/** 保存：改过的提示词记一个版本，只留最近 10 个 */
export function savedFrom(draft: Reception, before: Reception, at: string): Reception {
  const versions = Object.fromEntries(PROMPT_STAGE_KEYS.map((s) => [s, draft.stages[s] === before.stages[s] ? before.versions[s] : [{ at, text: draft.stages[s] }, ...before.versions[s]].slice(0, 10)])) as unknown as Reception["versions"];
  return { ...draft, versions };
}
export { STAGE_LABEL };
