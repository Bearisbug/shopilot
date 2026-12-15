/**
 * 官网首屏工作台示例的状态（PAGE-SITE）：当前筛选、选中的会话、各会话输入框里的字、AI 草稿的发送 / 改后发送 / 忽略、认领、引导高亮。
 * 纯函数，不依赖 React 与 DOM；新消息的时间由分钟计数推出，不读系统时钟，服务端与浏览器首帧渲染一致。
 */
import type { DemoConversation, DemoDraft, DemoMessage, DemoView } from "./demo-data";

export const DEMO_VIEWS: DemoView[] = ["queue", "mine", "team"];
export const DEMO_GUIDES = ["translation", "citation", "claim"] as const;
export type DemoGuide = (typeof DEMO_GUIDES)[number];

/** 引导按钮指向的会话（demo-data.ts）：c1 带译文与 AI 草稿，c2 是 AI 转来、等人认领的会话 */
const DRAFT_DEMO_ID = "c1";
const CLAIM_DEMO_ID = "c2";

/** 新消息的时间从 10:41 起，每条加一分钟（示例数据里最晚的一条是 10:40） */
const CLOCK_START = 10 * 60 + 41;

export const INPUT_MAX = 2000;

/** 买家原话的语言（lang 属性），按站点推断 */
export const MARKET_LANG: Record<string, string> = { MY: "ms", TH: "th", VN: "vi", ID: "id", SG: "en", PH: "en" };

/** 写进新消息的界面字样，由组件从文案传入：by 用 you；noTranslate 含 {lang} 占位符 */
export type DemoLabels = { you: string; noTranslate: string };

export type DemoStatusKey = "sent" | "ignored" | "claimed" | "reset";

/** 引导高亮：哪个会话里的哪一处；seq 每次递增，同一处连点两次也能重新触发 */
export type DemoSpot = { target: DemoGuide; conversationId: string; messageId?: string; seq: number };

export type DemoState = {
  /** 开始时的会话，重置时用 */
  initial: DemoConversation[];
  labels: DemoLabels;
  conversations: DemoConversation[];
  view: DemoView;
  /** 当前筛选为空时是 null */
  selectedId: string | null;
  /** 每个会话输入框里的字，按会话 id 存 */
  inputs: Record<string, string>;
  /** 正在「改后发送」的会话 id */
  editing: string[];
  /** 已发出的新消息条数，用来推下一条的时间 */
  clock: number;
  seq: number;
  /** 操作结果提示；seq 让同一句话连续出现时读屏仍会播报 */
  status: { key: DemoStatusKey; seq: number } | null;
  spot: DemoSpot | null;
  /** 请组件把焦点移到输入框或「认领」按钮 */
  focus: { target: "input" | "claim"; seq: number } | null;
};

export type DemoAction =
  | { type: "select"; id: string }
  | { type: "view"; view: DemoView }
  | { type: "input"; text: string }
  | { type: "send" }
  | { type: "sendDraft" }
  | { type: "editDraft" }
  | { type: "cancelEdit" }
  | { type: "ignoreDraft" }
  | { type: "claim" }
  | { type: "guide"; guide: DemoGuide }
  | { type: "spotDone" }
  | { type: "reset" };

export function formatClock(n: number): string {
  const total = CLOCK_START + n;
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** 字数按字素计（I18N-008）：一个 emoji 或带声调的泰文、越南文字母算一个字 */
export function graphemeCount(text: string): number {
  if (typeof Intl.Segmenter !== "function") return Array.from(text).length;
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)).length;
}

export function buyerInitial(buyer: string): string {
  return buyer.charAt(0).toUpperCase();
}

export function buyerLang(c: DemoConversation): string | undefined {
  return MARKET_LANG[c.market];
}

/** 消息正文的语言：买家原话用买家语言；我方消息带原文（发出的是译文）或会话不翻译时也是买家语言；示例里自己写的、没翻译的回复不标 */
export function messageLang(c: DemoConversation, m: DemoMessage): string | undefined {
  if (m.from === "buyer") return buyerLang(c);
  if (m.from === "agent" && (m.original || c.lang === "")) return buyerLang(c);
  return undefined;
}

export function lastMessage(c: DemoConversation): DemoMessage | undefined {
  return c.messages[c.messages.length - 1];
}

/** 最后一句不是系统提示的话是我方说的 */
export function isReplied(c: DemoConversation): boolean {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.from !== "system") return m.from === "agent";
  }
  return false;
}

export type DemoRowStatus = { kind: "queue"; handoff?: string } | { kind: "team"; owner: string } | { kind: "draft" } | { kind: "replied" } | { kind: "mine" };

/** 列表行最下面一行显示什么 */
export function rowStatus(c: DemoConversation): DemoRowStatus {
  if (c.view === "queue") return { kind: "queue", handoff: c.handoff };
  if (c.view === "team") return { kind: "team", owner: c.owner ?? "" };
  if (c.draft) return { kind: "draft" };
  if (isReplied(c)) return { kind: "replied" };
  return { kind: "mine" };
}

/** "HH:MM" 换成当天的分钟数，排序按数值比（I18N-019） */
function minutesOf(time: string | undefined): number {
  if (!time) return -1;
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/** 某个筛选里的会话，按最后一条消息的时间倒序；同一分钟的保持原有先后 */
export function conversationsIn(s: DemoState, view: DemoView): DemoConversation[] {
  return s.conversations.filter((c) => c.view === view).sort((a, b) => minutesOf(lastMessage(b)?.time) - minutesOf(lastMessage(a)?.time));
}

export function viewCounts(s: DemoState): Record<DemoView, number> {
  const counts: Record<DemoView, number> = { queue: 0, mine: 0, team: 0 };
  for (const c of s.conversations) counts[c.view] += 1;
  return counts;
}

export function currentConversation(s: DemoState): DemoConversation | undefined {
  return s.conversations.find((c) => c.id === s.selectedId);
}

export function isEditing(s: DemoState, id: string): boolean {
  return s.editing.includes(id);
}

export function inputOf(s: DemoState, id: string): string {
  return s.inputs[id] ?? "";
}

export function createDemoState(conversations: DemoConversation[], labels: DemoLabels): DemoState {
  const s: DemoState = { initial: conversations, labels, conversations, view: "mine", selectedId: null, inputs: {}, editing: [], clock: 0, seq: 0, status: null, spot: null, focus: null };
  return withView(s, "mine");
}

/** 切换筛选：当前会话不在新筛选里时选中新筛选的第一个，筛选为空时不选 */
function withView(s: DemoState, view: DemoView): DemoState {
  const list = conversationsIn(s, view);
  const keep = list.some((c) => c.id === s.selectedId);
  return { ...s, view, selectedId: keep ? s.selectedId : (list[0]?.id ?? null) };
}

function replaceConversation(s: DemoState, next: DemoConversation): DemoConversation[] {
  return s.conversations.map((c) => (c.id === next.id ? next : c));
}

/** 退出编辑并清空这个会话的输入框 */
function clearInput(s: DemoState, id: string): DemoState {
  return { ...s, inputs: { ...s.inputs, [id]: "" }, editing: s.editing.filter((e) => e !== id) };
}

type ReplyBody = { text: string; original?: string; note?: string };

function draftBody(d: DemoDraft): ReplyBody {
  return d.translation ? { text: d.text, original: d.translation } : { text: d.text };
}

/** 追加一条我方消息：删掉草稿、清空输入框、时间加一分钟 */
function reply(s: DemoState, c: DemoConversation, body: ReplyBody): DemoState {
  const message: DemoMessage = { id: `${c.id}-r${s.clock}`, from: "agent", time: formatClock(s.clock), by: s.labels.you, ...body };
  const next: DemoConversation = { ...c, messages: [...c.messages, message], draft: undefined };
  return {
    ...clearInput({ ...s, conversations: replaceConversation(s, next) }, c.id),
    clock: s.clock + 1,
    status: { key: "sent", seq: s.seq },
    focus: { target: "input", seq: s.seq },
  };
}

function reset(s: DemoState): DemoState {
  return { ...createDemoState(s.initial, s.labels), seq: s.seq, status: { key: "reset", seq: s.seq } };
}

function guide(s: DemoState, g: DemoGuide): DemoState {
  if (g === "translation") {
    const c = s.conversations.find((x) => x.id === DRAFT_DEMO_ID);
    const m = c?.messages.find((x) => x.from === "buyer" && x.translation);
    if (!c || !m) return s;
    return { ...s, view: c.view, selectedId: c.id, spot: { target: g, conversationId: c.id, messageId: m.id, seq: s.seq } };
  }
  if (g === "citation") {
    let t = s;
    let c = conversationsIn(t, "mine").find((x) => x.draft);
    if (!c) {
      t = reset(s);
      c = t.conversations.find((x) => x.id === DRAFT_DEMO_ID);
    }
    if (!c) return s;
    // 草稿区在编辑时收起，要先退出编辑才看得到依据行
    if (isEditing(t, c.id)) t = clearInput(t, c.id);
    return { ...t, view: c.view, selectedId: c.id, spot: { target: g, conversationId: c.id, seq: s.seq } };
  }
  const c = s.conversations.find((x) => x.id === CLAIM_DEMO_ID);
  if (!c) return s;
  if (c.view !== "queue") return { ...s, view: c.view, selectedId: c.id };
  return { ...s, view: "queue", selectedId: c.id, spot: { target: g, conversationId: c.id, seq: s.seq }, focus: { target: "claim", seq: s.seq } };
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  if (action.type === "input") {
    if (!state.selectedId) return state;
    return { ...state, inputs: { ...state.inputs, [state.selectedId]: action.text } };
  }
  if (action.type === "spotDone") return state.spot ? { ...state, spot: null } : state;

  // 其余操作：上一次的提示、高亮与焦点请求都作废，需要的由本次重新给出
  const s: DemoState = { ...state, seq: state.seq + 1, status: null, spot: null, focus: null };
  const c = currentConversation(s);
  switch (action.type) {
    case "select":
      return s.conversations.some((x) => x.id === action.id) ? { ...s, selectedId: action.id } : state;
    case "view":
      return withView(s, action.view);
    case "send": {
      if (!c || c.view !== "mine") return state;
      const text = inputOf(s, c.id).trim();
      if (!text || graphemeCount(text) > INPUT_MAX) return state;
      // 改后发送但一个字没改，等同原样发送草稿
      if (c.draft && isEditing(s, c.id) && text === c.draft.text.trim()) return reply(s, c, draftBody(c.draft));
      return reply(s, c, c.lang ? { text, note: s.labels.noTranslate.replace("{lang}", c.lang) } : { text });
    }
    case "sendDraft":
      if (!c || c.view !== "mine" || !c.draft) return state;
      return reply(s, c, draftBody(c.draft));
    case "editDraft":
      if (!c || c.view !== "mine" || !c.draft) return state;
      return { ...s, inputs: { ...s.inputs, [c.id]: c.draft.text }, editing: [...s.editing.filter((e) => e !== c.id), c.id], focus: { target: "input", seq: s.seq } };
    case "cancelEdit":
      if (!c || !isEditing(s, c.id)) return state;
      return { ...clearInput(s, c.id), focus: { target: "input", seq: s.seq } };
    case "ignoreDraft": {
      if (!c || !c.draft) return state;
      const next = clearInput({ ...s, conversations: replaceConversation(s, { ...c, draft: undefined }) }, c.id);
      return { ...next, status: { key: "ignored", seq: s.seq }, focus: { target: "input", seq: s.seq } };
    }
    case "claim": {
      if (!c || c.view !== "queue") return state;
      const next: DemoState = { ...s, conversations: replaceConversation(s, { ...c, view: "mine" }) };
      return { ...next, view: "mine", selectedId: c.id, status: { key: "claimed", seq: s.seq }, focus: { target: "input", seq: s.seq } };
    }
    case "guide":
      return guide(s, action.guide);
    case "reset":
      return reset(s);
  }
}
