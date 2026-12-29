import { z } from "zod";
import { zTimezone, zUuid } from "./common";
import { TRANSLATE_TARGETS } from "./conversations";

// 接待设置（DESIGN §8.8、§9.2、§9.5）与快捷回复（API-CONV-014、API-RCP-008 至 API-RCP-010）

const segmenter = new Intl.Segmenter("zh", { granularity: "grapheme" });
/** 字数按用户看到的字符计（一个 emoji、一个汉字都算 1），前端计数器与服务端校验共用 */
export const charCount = (s: string): number => [...segmenter.segment(s)].length;
const zText = (max: number, message: string) => z.string().trim().refine((s) => charCount(s) <= max, message);

export const RECEPTION_MODES = ["off", "shadow", "assist", "auto"] as const;
export type ReceptionMode = (typeof RECEPTION_MODES)[number];
export const zReceptionMode = z.enum(RECEPTION_MODES);
/** 接待模式给用户看的叫法；界面上不直接显示枚举值 */
export const RECEPTION_MODE_LABEL: Record<ReceptionMode, string> = { off: "不接待", shadow: "影子", assist: "辅助", auto: "自动" };
/**
 * 店铺开了「AI 读图片和卡片」时，买家最后一条是商品卡、订单卡或没配文字的图片要等多久才出稿（REQ-AI-004）：
 * 多数买家随后会补一句文字，补了就按文字出稿
 */
export const NON_TEXT_QUIET_MS = 90_000;
export const SHOPEE_AUTO_BLOCKED = "Shopee 平台规则不允许机器人自动回复，最高到辅助：AI 写草稿，客服确认后发送";

export const modesBody = z.object({
  shops: z
    .array(z.object({ shopId: zUuid, modeInHours: zReceptionMode, modeOffHours: zReceptionMode, readNonText: z.boolean().optional() }))
    .max(500)
    .refine((list) => new Set(list.map((s) => s.shopId)).size === list.length, "同一家店只能出现一次"),
});
export type ModesBody = z.infer<typeof modesBody>;

export const WEEK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
const zClock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "时间格式为 HH:mm");
const zDay = z
  .object({ on: z.boolean(), start: zClock, end: zClock })
  .refine((d) => !d.on || d.start < d.end, { message: "结束时间要晚于开始时间", path: ["end"] });

export const KEYWORDS_MAX = 30;
export const KEYWORD_MAX_LENGTH = 40;
export const HOLIDAYS_MAX = 60;
export const REMIND_MINUTES = [5, 10, 15] as const;

export const hoursBody = z.object({
  timezone: zTimezone,
  schedule: z.object({ mon: zDay, tue: zDay, wed: zDay, thu: zDay, fri: zDay, sat: zDay, sun: zDay }),
  holidays: z.array(z.iso.date("日期格式为 YYYY-MM-DD")).max(HOLIDAYS_MAX, `节假日最多 ${HOLIDAYS_MAX} 个`),
  keywords: z
    .array(zText(KEYWORD_MAX_LENGTH, `每个关键词最多 ${KEYWORD_MAX_LENGTH} 个字`).refine((s) => s.length > 0, "关键词不能为空"))
    .max(KEYWORDS_MAX, `转人工关键词最多 ${KEYWORDS_MAX} 个`),
  confidenceThreshold: z.number({ error: "请填写 0.50 到 0.95 之间的数" }).min(0.5, "置信度阈值在 0.50 到 0.95 之间").max(0.95, "置信度阈值在 0.50 到 0.95 之间"),
  unclaimedRemindMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.null()], { error: "待认领提醒只能选 5、10、15 分钟或不提醒" }),
  responseSlaMinutes: z.number({ error: "请填写 5 到 120 之间的分钟数" }).int("接待时限按整数分钟填").min(5, "接待时限在 5 到 120 分钟之间").max(120, "接待时限在 5 到 120 分钟之间"),
});
export type HoursBody = z.infer<typeof hoursBody>;

export const PROMPT_STAGE_KEYS = ["presale", "insale", "aftersale"] as const;
export type PromptStageKey = (typeof PROMPT_STAGE_KEYS)[number];
export const PROMPT_MAX_LENGTH = 6000;
export const BRAND_VOICE_MAX_LENGTH = 2000;
export const PROMPT_VERSIONS_KEPT = 10;
const zStageText = zText(PROMPT_MAX_LENGTH, `每段最多 ${PROMPT_MAX_LENGTH.toLocaleString("en-US")} 字`).refine((s) => s.length > 0, "提示词不能为空；要用内置默认请点「恢复默认」");

export const promptsBody = z.object({
  brandVoice: zText(BRAND_VOICE_MAX_LENGTH, `品牌语气最多 ${BRAND_VOICE_MAX_LENGTH.toLocaleString("en-US")} 字`).optional(),
  stages: z.object({ presale: zStageText.optional(), insale: zStageText.optional(), aftersale: zStageText.optional() }).optional(),
});
export type PromptsBody = z.infer<typeof promptsBody>;
export const zPromptStage = z.enum(PROMPT_STAGE_KEYS);

export type Schedule = Record<WeekDay, { on: boolean; start: string; end: string }>;
export type ReceptionShop = {
  shopId: string;
  name: string;
  platform: "shopee" | "tiktok";
  market: string;
  modeInHours: ReceptionMode;
  modeOffHours: ReceptionMode;
  /** 「AI 读图片和卡片」：开着时买家只发商品卡、订单卡、图片也由 AI 出稿（REQ-AI-004） */
  readNonText: boolean;
  autoAllowed: boolean;
  autoBlockedReason?: string;
  /** 只读接入：可选 off、shadow、assist，auto 置灰，原因见 autoBlockedReason */
  readOnly?: boolean;
};
export type PromptVersion = { savedAt: string; text: string };
export type PromptStageState = { text: string; isDefault: boolean; versions: PromptVersion[] };
export type ReceptionSettings = {
  shops: ReceptionShop[];
  hours: { timezone: string; schedule: Schedule; holidays: string[] };
  handoff: { keywords: string[]; confidenceThreshold: number; unclaimedRemindMinutes: number | null; responseSlaMinutes: number };
  prompts: { brandVoice: string; stages: Record<PromptStageKey, PromptStageState>; unknownStageText: string; guardrails: string };
};
export type ModesResult = { changed: number; warnings: string[] };

// ---------- 工单类型与时限（REQ-RCP-004） ----------

export const TICKET_TYPES = ["return_refund", "cancel_request", "logistics", "invoice", "stock", "handover", "internal"] as const;
export type TicketTypeKey = (typeof TICKET_TYPES)[number];
export const TICKET_TYPE_LABEL: Record<TicketTypeKey, string> = {
  return_refund: "退货退款",
  cancel_request: "取消申请",
  logistics: "物流异常",
  invoice: "开票",
  stock: "缺货 / 到货跟进",
  handover: "跨班交接",
  internal: "内部确认",
};
export const ASSIGNEES = ["claimer", "shop_lead", "creator"] as const;
export type Assignee = (typeof ASSIGNEES)[number];
export const ASSIGNEE_LABEL: Record<Assignee, string> = { claimer: "会话认领人", shop_lead: "主负责人", creator: "建单人" };

export type MerchantDue = { hours?: number; businessDays?: number; days?: number; afterShiftStartMinutes?: number };
export type Remind = { hoursBefore?: number; remainingPercent?: number };

/** 商户时限的可选值；null = 时限只来自平台，不能改（409） */
export const DUE_OPTIONS: Record<TicketTypeKey, MerchantDue[] | null> = {
  return_refund: null,
  cancel_request: [{ hours: 12 }, { hours: 24 }, { hours: 48 }],
  logistics: [{ hours: 12 }, { hours: 24 }, { hours: 48 }],
  invoice: [{ businessDays: 1 }, { businessDays: 2 }, { businessDays: 3 }],
  stock: [{ days: 1 }, { days: 3 }, { days: 7 }],
  handover: [{ afterShiftStartMinutes: 30 }, { afterShiftStartMinutes: 60 }, { afterShiftStartMinutes: 120 }],
  internal: [{ businessDays: 1 }, { businessDays: 2 }, { businessDays: 3 }],
};
/** 提醒阈值：时限可能来自平台的类型按「截止前 N 小时」，其余按「剩余 N%」 */
export const REMIND_KIND: Record<TicketTypeKey, "hoursBefore" | "remainingPercent"> = {
  return_refund: "hoursBefore",
  cancel_request: "hoursBefore",
  logistics: "hoursBefore",
  invoice: "remainingPercent",
  stock: "remainingPercent",
  handover: "remainingPercent",
  internal: "remainingPercent",
};
export const REMIND_OPTIONS = { hoursBefore: [3, 6, 12], remainingPercent: [10, 20, 30] } as const;
/** 没有自动触发来源、只能手动建的类型 */
export const MANUAL_ONLY_TYPES: TicketTypeKey[] = ["stock", "internal"];
export const AUTO_CLOSE_DAYS = [3, 7, 14] as const;

export function dueKey(d: MerchantDue): string {
  if (d.hours !== undefined) return `hours:${d.hours}`;
  if (d.businessDays !== undefined) return `businessDays:${d.businessDays}`;
  if (d.days !== undefined) return `days:${d.days}`;
  return `afterShiftStartMinutes:${d.afterShiftStartMinutes}`;
}
export function dueLabel(d: MerchantDue): string {
  if (d.hours !== undefined) return `${d.hours} 小时`;
  if (d.businessDays !== undefined) return `${d.businessDays} 个工作日`;
  if (d.days !== undefined) return `${d.days} 天`;
  const m = d.afterShiftStartMinutes ?? 0;
  return m % 60 === 0 ? `开工后 ${m / 60} 小时` : `开工后 ${m} 分钟`;
}
export function remindLabel(r: Remind): string {
  return r.hoursBefore !== undefined ? `截止前 ${r.hoursBefore} 小时` : `剩 ${r.remainingPercent}%`;
}

const zMerchantDue = z.union([
  z.strictObject({ hours: z.number().int().positive() }),
  z.strictObject({ businessDays: z.number().int().positive() }),
  z.strictObject({ days: z.number().int().positive() }),
  z.strictObject({ afterShiftStartMinutes: z.number().int().positive() }),
]);
const zRemind = z.union([z.strictObject({ hoursBefore: z.number().int() }), z.strictObject({ remainingPercent: z.number().int() })]);

export const ticketTypesBody = z.object({
  types: z
    .array(
      z.object({
        type: z.enum(TICKET_TYPES),
        autoCreate: z.boolean().optional(),
        merchantDue: zMerchantDue.optional(),
        defaultAssignee: z.enum(ASSIGNEES).optional(),
        remind: zRemind.optional(),
      }),
    )
    .refine((list) => new Set(list.map((t) => t.type)).size === list.length, "同一类工单只能出现一次"),
  autoCloseDays: z.union([z.literal(3), z.literal(7), z.literal(14), z.null()], { error: "自动关闭只能选 3、7、14 天或不自动关闭" }),
});
export type TicketTypesBody = z.infer<typeof ticketTypesBody>;

export type TicketTypeRow = {
  type: TicketTypeKey;
  trigger: string;
  dueSourceLabel: string;
  autoCreate: boolean;
  merchantDue: MerchantDue | null;
  defaultAssignee: Assignee;
  remind: Remind;
  platformDriven: boolean;
};
export type TicketTypesResponse = { types: TicketTypeRow[]; autoCloseDays: number | null; numberPrefix: string };

// ---------- 快捷回复（REQ-CONV-009） ----------

export const QUICK_REPLY_STAGES = ["presale", "insale", "aftersale", "any"] as const;
export type QuickReplyStage = (typeof QUICK_REPLY_STAGES)[number];
export const QUICK_REPLY_TEXT_MAX = 2000;
export const QUICK_REPLY_TITLE_MAX = 40;

export type QuickReplyLang = (typeof TRANSLATE_TARGETS)[number];
export type QuickReplyVariant = { lang: QuickReplyLang; text: string };

/** 站点的本地语言（新加坡只用中英，不加） */
export const MARKET_LOCAL_LANG: Record<string, QuickReplyLang> = { MY: "ms", TH: "th", VN: "vi", ID: "id", PH: "tl" };
const VERSION_LANG_ORDER: QuickReplyLang[] = ["zh", "en", "ms", "th", "vi", "id", "tl"];
/** 客服能补哪些语言（RULE-KB-011，待定 3 = own）：本人负责店铺站点的本地语言 */
export const ownLangs = (markets: string[]): QuickReplyLang[] => VERSION_LANG_ORDER.filter((l) => markets.some((m) => MARKET_LOCAL_LANG[m.toUpperCase()] === l));
/** 回复的其他语言版本能加哪些语言（问答与快捷回复共用）：中文、英文一直能加，另按已接入店铺的站点加本地语言 */
export function versionLangs(markets: string[]): QuickReplyLang[] {
  const want = new Set<QuickReplyLang>(["zh", "en"]);
  for (const m of markets) {
    const lang = MARKET_LOCAL_LANG[m.toUpperCase()];
    if (lang) want.add(lang);
  }
  return VERSION_LANG_ORDER.filter((l) => want.has(l));
}

const quickReplyText = (empty: string) => zText(QUICK_REPLY_TEXT_MAX, `回复内容最多 ${QUICK_REPLY_TEXT_MAX.toLocaleString("en-US")} 字`).refine((s) => s.length > 0, empty);

/** 快捷回复范围（RULE-KB-012）：personal 只有自己用，team 组长的负责店铺范围内的成员用，merchant 全商户用 */
export const QUICK_REPLY_SCOPES = ["personal", "team", "merchant"] as const;
export type QuickReplyScope = (typeof QUICK_REPLY_SCOPES)[number];
export const QUICK_REPLY_SCOPE_LABEL: Record<QuickReplyScope, string> = { personal: "只有自己用", team: "全组", merchant: "全商户" };
export const QUICK_REPLY_SOURCES = ["own", "qa", "card"] as const;
export type QuickReplySource = (typeof QUICK_REPLY_SOURCES)[number];

const zVariants = z
  .array(z.object({ lang: z.enum(TRANSLATE_TARGETS), text: quickReplyText("请填写这个语言版本的内容，不需要就删掉这个版本") }))
  .max(TRANSLATE_TARGETS.length)
  .refine((list) => new Set(list.map((v) => v.lang)).size === list.length, "同一种语言只能有一个版本");
const zTitle = zText(QUICK_REPLY_TITLE_MAX, `标题最多 ${QUICK_REPLY_TITLE_MAX} 个字`).refine((s) => s.length > 0, "请填写标题");

/**
 * API-RCP-008：手写一条（text 必填），或从问答（sourceQaId）、经验卡某一步的话术（sourceCardId + sourceStep）加来，内容跟着来源走、不存 text。
 * scope 不传时按角色取默认：员工 personal、组长 team、管理员 merchant；员工只能 personal，组长不能 merchant
 */
export const quickReplyBody = z
  .object({
    title: zTitle,
    stage: z.enum(QUICK_REPLY_STAGES),
    text: quickReplyText("请填写回复内容").optional(),
    variants: zVariants.optional(),
    scope: z.enum(QUICK_REPLY_SCOPES).optional(),
    sourceQaId: z.string().uuid().optional(),
    sourceCardId: z.string().uuid().optional(),
    sourceStep: z.number().int().min(1).optional(),
  })
  .refine((b) => !(b.sourceQaId && b.sourceCardId), { message: "只能选一个来源", path: ["sourceQaId"] })
  .refine((b) => !b.sourceCardId || b.sourceStep !== undefined, { message: "请选经验卡的第几步", path: ["sourceStep"] })
  .refine((b) => b.sourceQaId || b.sourceCardId || b.text, { message: "请填写回复内容", path: ["text"] });
export type QuickReplyBody = z.infer<typeof quickReplyBody>;
/** API-RCP-009：改标题、阶段、内容（手写的才有内容）或范围 */
export const quickReplyPatch = z
  .object({ title: zTitle.optional(), stage: z.enum(QUICK_REPLY_STAGES).optional(), text: quickReplyText("请填写回复内容").optional(), variants: zVariants.optional(), scope: z.enum(QUICK_REPLY_SCOPES).optional() })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "没有要修改的内容");
export const quickRepliesQuery = z.object({ stage: z.enum(QUICK_REPLY_STAGES).optional(), usable: z.literal("1").optional() });

/**
 * API-CONV-014：source.label 是出处（「问答：第一个问法」「经验卡《标题》第 n 步」，手写为 null）；
 * weekUses 是按商户时区本周一起工作台插入的次数；idle 是加了满 4 周、近 4 周没人用；mine 是自己加的；canEdit 是自己能改删
 */
export type QuickReply = {
  id: string;
  title: string;
  stage: QuickReplyStage;
  text: string;
  variants: QuickReplyVariant[];
  scope: QuickReplyScope;
  ownerName: string | null;
  mine: boolean;
  canEdit: boolean;
  source: { kind: QuickReplySource; qaId: string | null; cardId: string | null; step: number | null; label: string | null };
  weekUses: number;
  idle: boolean;
  createdAt: string;
};
export type QuickReplyList = { items: QuickReply[] };
