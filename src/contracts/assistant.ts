// 悬浮助手的契约（DESIGN §8「悬浮助手」）：提问带上当前页面的快照，回答按行流式返回；历史按成员存。
import { z } from "zod";
import { zUuid } from "./common";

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
  /** 每个工具结果给模型看的最多几个字 */
  toolResultChars: 3000,
  /** 每次回答最多输出的 token */
  answerTokens: 900,
  /** 历史列表最多几段对话 */
  chats: 30,
} as const;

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
  question: z.string().trim().min(1, "先写个问题").max(ASSISTANT_LIMIT.questionChars, `最多 ${ASSISTANT_LIMIT.questionChars} 字`),
  page: assistantPage,
});
export type AssistantChatBody = z.infer<typeof assistantChatBody>;

export const assistantFeedbackBody = z.object({ feedback: z.enum(["up", "down"]).nullable() });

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
  | { type: "done"; status: "done" | "stopped"; suggestions: string[]; quota: AssistantQuota; text?: string }
  | { type: "error"; message: string };

export type AssistantMessageView = {
  id: string;
  role: "user" | "assistant";
  text: string;
  page: { name: string; path: string; chars: number } | null;
  tools: AssistantToolStep[];
  suggestions: string[];
  status: "done" | "stopped" | "failed" | null;
  feedback: "up" | "down" | null;
  createdAt: string;
};

export type AssistantChatSummary = { id: string; title: string; updatedAt: string };
export type AssistantChatList = { items: AssistantChatSummary[]; quota: AssistantQuota };
export type AssistantChatDetail = { id: string; title: string; messages: AssistantMessageView[] };
