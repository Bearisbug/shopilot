// 悬浮助手的契约（DESIGN §8「悬浮助手」）：提问带上当前页面的快照，回答按行流式返回；历史按成员存。
import type { BenchRunBody, PracticeStartBody } from "./bench";
import { z } from "zod";
import { zUuid } from "./common";
import type { QaBody } from "./knowledge";
import type { CreateTicketBody } from "./tickets";

/** 上限与截断长度集中在这里；改上限只改这一处 */
export const ASSISTANT_LIMIT = {
  /** 每人每天提问次数（商户时区） */
  perMemberDay: 50,
  /** 每商户每月提问次数（商户时区的自然月） */
  perMerchantMonth: 3000,
  /** 一个问题最多几个字 */
  questionChars: 500,
  /** 页面快照最多几个字（前端按优先级截到这么长，服务端再截一次） */
  pageChars: 10_000,
  /** 带进提示词的前几轮问答（一问一答算一轮） */
  historyTurns: 4,
  /** 带进提示词的每条旧回答最多几个字 */
  historyAnswerChars: 600,
  /** 一个问题里模型最多调几轮工具、一共几次 */
  toolRounds: 3,
  toolCalls: 6,
  /** 一个回答最多带几张确认卡 */
  actions: 3,
  /** 每个工具结果给模型看的最多几个字 */
  toolResultChars: 3000,
  /** read_data 的结果给模型看的最多几个字；其中列表最多几条、每段文字最多几个字 */
  dataResultChars: 6000,
  dataRows: 10,
  dataTextChars: 160,
  /** 每次回答最多输出的 token */
  answerTokens: 900,
  /** 历史列表最多几段对话 */
  chats: 30,
} as const;

/** 附件的上限，改上限只改这一处（DESIGN §8「悬浮助手」附件） */
export const ASSISTANT_ATTACH = {
  /** 一个问题最多附几个 */
  maxCount: 5,
  /** 单个文件最多几字节 */
  fileBytes: 10 * 1024 * 1024,
  /** 一个问题的附件合计最多几字节 */
  totalBytes: 20 * 1024 * 1024,
  /** 每个文件带进提示词的最多几个字 */
  textChars: 8000,
  /** 一个问题的附件文字合计最多几个字 */
  totalTextChars: 20_000,
  /** 提取文字时 PDF 最多读几页、表格每张工作表最多读几行 */
  pdfPages: 50,
  sheetRows: 300,
  /** 每人上传了还没发出去的附件最多几个（超过 24 小时没发的自动清掉） */
  pending: 20,
} as const;

/** 能附的类型：按扩展名分组，服务端再按文件内容核对。图片原样交给模型看，其余在服务端提取文字 */
export const ASSISTANT_FILE_TYPES = {
  png: { kind: "image", label: "图片" },
  jpg: { kind: "image", label: "图片" },
  jpeg: { kind: "image", label: "图片" },
  webp: { kind: "image", label: "图片" },
  gif: { kind: "image", label: "图片" },
  txt: { kind: "file", label: "文本" },
  md: { kind: "file", label: "Markdown" },
  csv: { kind: "file", label: "CSV 表格" },
  json: { kind: "file", label: "JSON" },
  xlsx: { kind: "file", label: "Excel 表格" },
  xls: { kind: "file", label: "Excel 表格" },
  docx: { kind: "file", label: "Word 文档" },
  pdf: { kind: "file", label: "PDF" },
} as const satisfies Record<string, { kind: "image" | "file"; label: string }>;
export type AssistantFileExt = keyof typeof ASSISTANT_FILE_TYPES;
export const ASSISTANT_TYPES_TEXT = "图片（PNG、JPG、WebP、GIF）、TXT、Markdown、CSV、JSON、Excel（xlsx、xls）、Word（docx）、PDF";

export function assistantExt(name: string): AssistantFileExt | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name.trim())?.[1]?.toLowerCase();
  return ext && ext in ASSISTANT_FILE_TYPES ? (ext as AssistantFileExt) : null;
}

/** 一个附件给人看的样子：图片带地址可直接显示；文件带提取到的字数，cut 是超出上限没带给助手的字数 */
export type AssistantAttachmentView = {
  id: string;
  name: string;
  kind: "image" | "file";
  format: string;
  size: number;
  url: string;
  width: number | null;
  height: number | null;
  chars: number;
  cut: number;
};

export const assistantPage = z.object({
  /** 当前地址（路径加查询串） */
  path: z.string().max(500),
  /** 页面名：页面主标题，没有时取标签页标题 */
  name: z.string().trim().max(100),
  /** 页面上选中的页签（第一组页签里 aria-selected 的那个） */
  tab: z.string().trim().max(40).optional(),
  /** 页面上看得到的文字，已按优先级排好、截过长度 */
  text: z.string().max(ASSISTANT_LIMIT.pageChars + 2000),
  /** 地址里的筛选与选中对象（查询参数、路径里的编号） */
  params: z.record(z.string().max(60), z.string().max(200)).default({}),
});
export type AssistantPage = z.infer<typeof assistantPage>;

export const assistantChatBody = z.object({
  chatId: zUuid.optional(),
  /** 只附了文件时可以不写问题 */
  question: z.string().trim().max(ASSISTANT_LIMIT.questionChars, `最多 ${ASSISTANT_LIMIT.questionChars} 字`),
  page: assistantPage,
  /** 先上传好的附件编号 */
  attachments: z.array(zUuid).max(ASSISTANT_ATTACH.maxCount, `一次最多附 ${ASSISTANT_ATTACH.maxCount} 个文件`).default([]),
}).refine((b) => b.question.length > 0 || b.attachments.length > 0, { message: "先写个问题", path: ["question"] });
export type AssistantChatBody = z.infer<typeof assistantChatBody>;

export const assistantFeedbackBody = z.object({ feedback: z.enum(["up", "down"]).nullable() });

/** 助手能准备的操作：都要提问人在卡上点确认才执行（DESIGN §8「悬浮助手」确认卡） */
export const ASSISTANT_ACTION_LABEL = { create_ticket: "建工单", transfer_conversation: "转交会话", draft_qa: "存成待审核问答", start_practice: "练习接待买家", run_bench: "测 AI 准不准" } as const;
/** 执行完直接打开结果页的操作，按钮上写要做什么 */
export const ASSISTANT_ACTION_GO: Partial<Record<AssistantActionKind, string>> = { start_practice: "开始练习", run_bench: "开始测试" };
export type AssistantActionKind = keyof typeof ASSISTANT_ACTION_LABEL;
/** 确认后照着执行的参数 */
export type AssistantActionPayload =
  | { kind: "create_ticket"; body: CreateTicketBody }
  /** from 是填卡时的处理人：确认时处理人变了就不执行 */
  | { kind: "transfer_conversation"; conversationId: string; from: string; to: string; withTickets: boolean }
  | { kind: "draft_qa"; body: QaBody }
  | { kind: "start_practice"; body: PracticeStartBody }
  | { kind: "run_bench"; body: BenchRunBody };
/** 卡上的一行：link 是站内地址；long 的内容另起一段、保留换行 */
export type AssistantActionField = { label: string; value: string; link?: string; long?: boolean };
export type AssistantActionResult = { text: string; link: string };
export type AssistantActionView = {
  id: string;
  kind: AssistantActionKind;
  fields: AssistantActionField[];
  /** running：点了确认、还没有结果 */
  status: "pending" | "running" | "done" | "cancelled";
  result: AssistantActionResult | null;
  /** 上次点确认没有执行成的原因，改好后可以再点 */
  error: string | null;
};

export type AssistantQuota = { member: { used: number; limit: number }; merchant: { used: number; limit: number } };

/** 工具用一句话说给人看：查了什么、查到什么 */
export type AssistantToolStep = { name: string; label: string; note: string; ok: boolean };

/**
 * 流式回答的每一行（application/x-ndjson）：
 * start 先到，带对话与两条消息的编号；tool 每调一次工具发两行（running、done）；text 是回答的增量；
 * done 收尾，带追问建议与剩余次数；error 时这次不计入次数
 */
export type AssistantEvent =
  | { type: "start"; chatId: string; questionId: string; answerId: string; title: string }
  | { type: "tool"; id: string; name: string; label: string; status: "running" | "done" | "error"; note: string }
  | { type: "text"; delta: string }
  /** text：收尾时改过的全文（回答里有对不上的站内链接被改正或去掉时才有），前端用它替换已显示的文字 */
  | { type: "done"; status: "done" | "stopped"; suggestions: string[]; quota: AssistantQuota; text?: string; actions?: AssistantActionView[] }
  | { type: "error"; message: string };

export type AssistantMessageView = {
  id: string;
  role: "user" | "assistant";
  text: string;
  page: { name: string; path: string; chars: number } | null;
  attachments: AssistantAttachmentView[];
  tools: AssistantToolStep[];
  suggestions: string[];
  actions: AssistantActionView[];
  status: "done" | "stopped" | "failed" | null;
  feedback: "up" | "down" | null;
  createdAt: string;
};

export type AssistantChatSummary = { id: string; title: string; updatedAt: string };
export type AssistantChatList = { items: AssistantChatSummary[]; quota: AssistantQuota };
export type AssistantChatDetail = { id: string; title: string; messages: AssistantMessageView[] };
