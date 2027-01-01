"use client";

import { useSyncExternalStore } from "react";
import { toast } from "@/components/ds/toast";
import { ALL_TICKETS, BUYER_REPLY, type Conv, CONVS, type ConvState, deadline, INCOMING, QUICK_REPLIES } from "./demo-data";
import { CATEGORIES, type Category, OTHER } from "./dashboard-tab-data";
import { reveal } from "./anchor";
import { CATEGORIES_PANEL, fromHash, type ReceptionPage, type RouteTab, toHash } from "./place";
import { type Reception, RECEPTION, savedFrom } from "./reception-data";
import { ACCOUNT, ACTIVE_ID, type Message, SEND_LANGUAGES, type Ticket, TICKET_STATES } from "./mock";

/* 测试站的流程：认领、回复、建工单、改工单都改这一份内存里的数据，刷新页面就还原，不连任何接口 */

/** 底栏「工作台」的分组名对应的会话状态 */
export const GROUP_STATE: Record<string, ConvState> = { 待认领: "queue", 我处理中: "mine", 他人处理: "team" };

export const SCENES = [
  { value: "normal", label: "正常" },
  { value: "loading", label: "加载中" },
  { value: "empty", label: "没有数据" },
  { value: "error", label: "加载失败" },
] as const;
export type Scene = (typeof SCENES)[number]["value"];

/** 接待时限（分钟） */
export const LIMIT = 15;
export const waitText = (min: number) => (min < 1 ? "不到 1 分钟" : min < 60 ? `${min} 分钟` : `${Math.floor(min / 60)} 小时${min % 60 ? ` ${min % 60} 分` : ""}`);

/** demo 是编的演示数据，shadow 是线上会话的脱敏副本 */
export type Source = "demo" | "shadow";

type Draft = { text: string; images: string[] };
type State = { /** 已经按地址定好在哪一页；之前只显示加载页 */ placed: boolean; /** 问题类别，「其他」在最后 */ categories: readonly Category[]; convs: Conv[]; tickets: Ticket[]; /** 当前模块 */ tab: RouteTab; /** 工单、看板各自选中的分组；工作台的是 group */ groups: { tickets: string; dashboard: string }; group: string; activeId: string | null; /** 会话里正在看的图片、视频 */ photo: string | null; /** 「管理问题类别」开着 */ managing: boolean; /** 「用量与套餐」开着 */ usage: boolean; /** 「接待设置」开着哪一页 */ reception: ReceptionPage | null; receptionSaved: Reception; /** 改了还没保存的；没改过是空 */ receptionDraft: Reception | null; openTicket: string | null; /** 工单页的搜索词，看板的搜索也走这里 */ ticketQuery: string; drafts: Record<string, Draft>; scene: Scene; arrived: number; /** 有没有线上副本可以切 */ hasShadow: boolean; source: Source };

const INITIAL: State = { placed: false, categories: CATEGORIES, convs: CONVS, tickets: ALL_TICKETS, tab: "wb", groups: { tickets: "全部", dashboard: "全局" }, group: "待认领", activeId: ACTIVE_ID, photo: null, managing: false, usage: false, reception: null, receptionSaved: RECEPTION, receptionDraft: null, openTicket: null, ticketQuery: "", drafts: {}, scene: "normal", arrived: 0, hasShadow: false, source: "demo" };
let state = INITIAL;
const listeners = new Set<() => void>();
const timers = new Set<ReturnType<typeof setTimeout>>();

function set(patch: Partial<State>) {
  // 换了会话，看图窗口就不是这个会话的了
  state = { ...state, ...(patch.activeId !== undefined && patch.activeId !== state.activeId ? { photo: null } : {}), ...patch };
  listeners.forEach((l) => l());
}
function after(ms: number, run: () => void) {
  const t = setTimeout(() => {
    timers.delete(t);
    run();
  }, ms);
  timers.add(t);
}
export const useDemo = () =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => INITIAL,
  );

let seq = 0;
const newId = () => `x${++seq}`;
const pad = (n: number) => `${n}`.padStart(2, "0");
const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const conv = (id: string) => state.convs.find((c) => c.id === id);
const patchConv = (id: string, patch: (c: Conv) => Partial<Conv>) => set({ convs: state.convs.map((c) => (c.id === id ? { ...c, ...patch(c) } : c)) });

export const searchTickets = (ticketQuery: string) => set({ ticketQuery });

// ── 会话 ──

/** 同一组里置顶的在前，其余保持原来的先后 */
export const convsIn = (s: State) => s.convs.filter((c) => c.state === GROUP_STATE[s.group]).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));

export function openGroup(group: string) {
  if (group === state.group) return;
  set({ group });
  const rows = convsIn(state);
  if (!rows.some((c) => c.id === state.activeId)) set({ activeId: rows[0]?.id ?? null });
}
/** 切模块、切分组 */
export function navigate(tab: RouteTab, groups: Record<string, string> = {}) {
  if (groups.wb) openGroup(groups.wb);
  set({ tab, groups: { tickets: groups.tickets ?? state.groups.tickets, dashboard: groups.dashboard ?? state.groups.dashboard } });
}
export const openPhoto = (photo: string | null) => set({ photo });
export const openUsage = (usage: boolean) => set({ usage });
/** 打开「接待设置」或换一页；给空是关掉。从「用量与套餐」过来时那边先关上 */
export const openReception = (reception: ReceptionPage | null) => set({ reception, usage: false });
export const editReception = (patch: (r: Reception) => Partial<Reception>) => {
  const now = state.receptionDraft ?? state.receptionSaved;
  set({ receptionDraft: { ...now, ...patch(now) } });
};
export function saveReception() {
  if (state.receptionDraft) set({ receptionSaved: savedFrom(state.receptionDraft, state.receptionSaved, `12-07 ${clock()}`), receptionDraft: null });
}
export const manageCategories = (managing: boolean) => set({ managing });
export const openConv = (id: string) => set({ activeId: id });
export const togglePin = (id: string) => patchConv(id, (c) => ({ pinned: !c.pinned }));

export function claim(id: string) {
  patchConv(id, () => ({ state: "mine", owner: ACCOUNT.name }));
  set({ group: "我处理中", activeId: id });
}
export function unclaim(id: string) {
  patchConv(id, () => ({ state: "queue", owner: undefined, reason: "人工转交" }));
  set({ group: "待认领", activeId: id });
}

/** 会话离开当前分组，提示里可以撤销 */
function leave(id: string, text: string, patch: (c: Conv) => Partial<Conv>) {
  const before = conv(id);
  if (!before) return;
  patchConv(id, patch);
  toast.success(text, { action: { label: "撤销", onClick: () => patchConv(id, () => before) } });
}
export const resolve = (id: string) =>
  leave(id, "已标记解决", (c) => ({
    state: "done",
    waited: null,
    messages: [...c.messages, { kind: "system", id: newId(), text: "客服已结束对话", original: "Chat ended by customer service agent.", time: clock() }],
  }));
export const giveToAi = (id: string) => leave(id, "已交给 AI 接待", () => ({ state: "ai", owner: undefined }));

/** 快捷回复有现成译文；自己打的中文没接翻译，用占位说明；本来就是外文的原样发 */
function translated(zh: string, lang: string): { text: string; zh?: string } {
  if (!/\p{Script=Han}/u.test(zh)) return { text: zh };
  const label = SEND_LANGUAGES.find((l) => l.value === lang)?.label;
  return { text: QUICK_REPLIES.find((q) => q.zh === zh)?.to[lang] ?? `（测试站没接翻译，线上这里是${label}译文）`, zh };
}

const FAIL_WORD = "发送失败";
type Outgoing = { kind: "text"; zh: string; lang: string } | { kind: "image"; src: string } | { kind: "card"; image: string; title: string; note: string };

/** 发送：待认领的先自动认领；先显示发送中，再发出去，几秒后买家回一句。正文里带「发送失败」四个字就停在失败。返回新消息的 id */
export function send(id: string, items: Outgoing[]) {
  if (conv(id)?.state === "queue") claim(id);
  const sent = items.map((it): Message => {
    const base = { id: newId(), from: "agent" as const, by: ACCOUNT.name, time: clock(), send: "sending" as const };
    return it.kind === "text" ? { ...base, kind: "text", lang: it.lang, ...translated(it.zh, it.lang) } : { ...base, ...it };
  });
  patchConv(id, (c) => ({ messages: [...c.messages, ...sent], waited: null, time: clock() }));
  sent.forEach((m) => deliver(id, m.id, m.kind === "text" && !!m.zh?.includes(FAIL_WORD)));
  return sent.map((m) => m.id);
}
export function retry(id: string, message: string) {
  mark(id, message, "sending");
  deliver(id, message, false);
}
const mark = (id: string, message: string, status?: "sending" | "failed") => patchConv(id, (c) => ({ messages: c.messages.map((m) => (m.id === message ? ({ ...m, send: status } as Message) : m)) }));

const replying = new Set<string>();
function deliver(id: string, message: string, fail: boolean) {
  after(900, () => {
    mark(id, message, fail ? "failed" : undefined);
    if (fail || replying.has(id)) return;
    replying.add(id);
    after(3500, () => {
      replying.delete(id);
      const c = conv(id);
      if (c?.state !== "mine") return;
      const [text, zh] = BUYER_REPLY[c.lang];
      patchConv(id, () => ({ messages: [...c.messages, { kind: "text", id: newId(), from: "buyer", lang: c.lang, text, zh, time: clock() }], waited: 0, time: clock() }));
    });
  });
}

const NO_DRAFT: Draft = { text: "", images: [] };
export const draftOf = (s: State, id: string) => s.drafts[id] ?? NO_DRAFT;
export const setDraft = (id: string, patch: Partial<Draft>) => set({ drafts: { ...state.drafts, [id]: { ...draftOf(state, id), ...patch } } });

export function invoice(id: string) {
  patchConv(id, (c) => ({ profile: { ...c.profile, order: c.profile.order && { ...c.profile.order, invoice: "已发送" } } }));
  toast.success("发票已开出并发给买家");
}
/** 还没发货的才能取消 */
export function cancelOrder(id: string) {
  const o = conv(id)?.profile.order;
  if (!o) return;
  if (!["UNPAID", "READY_TO_SHIP", "AWAITING_SHIPMENT"].includes(o.status)) return void toast.error("没有取消成功", { description: `订单已经是 ${o.status}，不能再取消。` });
  patchConv(id, (c) => ({ profile: { ...c.profile, order: { ...o, status: "CANCELLED", latest: "Order cancelled by seller", latestAt: `今天 ${clock()}` } } }));
  toast.success("订单已取消");
}

// ── 工单 ──

function updatedNow(): Ticket["updated"] {
  const d = new Date();
  return { time: clock(d), full: `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${clock(d)}` };
}
export const ticketsOf = (s: State, c: Conv) => s.tickets.filter((t) => t.conv === c.id && t.step < 2);

export function createTicket(id: string, type: Ticket["type"]) {
  const c = conv(id);
  if (!c) return;
  const o = c.profile.order;
  const number = `T-${Math.max(...state.tickets.map((t) => Number(t.id.slice(2)))) + 1}`;
  const ticket: Ticket = {
    id: number, type, platform: c.platform, buyer: c.buyer, order: o?.number ?? "未关联", reason: `从会话建单：${c.reason || "人工跟进"}`,
    step: 0, state: "待处理", progress: `待处理 • ${type}`, ...deadline(47.9, 48, "平台截止"),
    owner: { name: ACCOUNT.name, shop: c.shop }, updated: updatedNow(), mine: true, conv: id,
    item: o ? `${o.item.title} ×${o.item.qty} · ${o.item.price} · ${o.status}` : "没有关联商品",
    log: [{ text: `${ACCOUNT.name} 从会话建单 ${number}`, detail: `今天 ${clock()} · 指派 ${ACCOUNT.name} · 待处理`, source: "页面" }],
  };
  set({ tickets: [ticket, ...state.tickets] });
  toast.success(`已建工单 ${number}`, { action: { label: "查看", onClick: () => showTicket(number) } });
}

/** 到工单页打开这一张 */
export function showTicket(id: string) {
  set({ tab: "tickets", openTicket: id });
}
/** 截止时间，按还剩几小时从现在算 */
export function dueAt(t: Ticket) {
  const d = new Date(Date.now() + (t.left ?? 0) * 3600_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock(d)}`;
}
export const openTicket = (id: string | null) => set({ openTicket: id });

function patchTicket(id: string, text: string, detail: string, patch: Partial<Ticket>) {
  set({ tickets: state.tickets.map((t) => (t.id === id ? { ...t, ...patch, updated: updatedNow(), log: [...(t.log ?? []), { text, detail: `今天 ${clock()} · ${detail}`, source: "页面" }] } : t)) });
}
export const ticketState = (t: Ticket) => t.state ?? (t.step === 1 ? "等待中" : TICKET_STATES.find((s) => s.step === t.step)!.value);

export function setTicketState(t: Ticket, next: string) {
  const { step } = TICKET_STATES.find((s) => s.value === next)!;
  const at = updatedNow();
  patchTicket(t.id, `${ACCOUNT.name} 改为 ${next} · ${t.type}`, `${ticketState(t)} → ${next}`, { state: next, step, progress: step === 2 ? `已解决 • ${at.full.replace(" ", " – ")}` : `${next} • ${t.type}` });
}
export const setTicketOwner = (t: Ticket, name: string) => patchTicket(t.id, `${ACCOUNT.name} 改派给 ${name}`, `${t.owner.name} → ${name}`, { owner: { ...t.owner, name }, mine: name === ACCOUNT.name });
export const addNote = (t: Ticket, text: string) => patchTicket(t.id, `${ACCOUNT.name} 贴了备注`, text, {});
export function voidTicket(id: string) {
  const before = state.tickets;
  set({ tickets: before.filter((t) => t.id !== id), openTicket: null });
  toast.success(`${id} 已作废`, { action: { label: "撤销", onClick: () => set({ tickets: before }) } });
}

// ── 问题类别 ──

/** 新类别排在「其他」前面 */
export function addCategory(name: string) {
  const c = { id: ++seq + CATEGORIES.length, name };
  set({ categories: [...state.categories.filter((x) => x.id !== OTHER), c, ...state.categories.filter((x) => x.id === OTHER)] });
}
export const renameCategory = (id: number, name: string) => set({ categories: state.categories.map((c) => (c.id === id ? { ...c, name } : c)) });
export const removeCategory = (id: number) => set({ categories: state.categories.filter((c) => c.id !== id) });

// ── 测试状态 ──

/** 也记在地址里（?state=loading），能直接发链接 */
export function setScene(scene: Scene) {
  const url = new URL(window.location.href);
  if (scene === "normal") url.searchParams.delete("state");
  else url.searchParams.set("state", scene);
  window.history.replaceState(window.history.state, "", url);
  set({ scene });
}
export function readScene() {
  const wanted = new URLSearchParams(window.location.search).get("state");
  const scene = SCENES.find((s) => s.value === wanted)?.value;
  if (scene) set({ scene });
}
/** 来一条新会话，排到待认领最上面 */
export function arrive() {
  const next = INCOMING[state.arrived % INCOMING.length];
  const time = clock();
  set({ arrived: state.arrived + 1, convs: [{ ...next, id: newId(), time, messages: next.messages.map((m) => ({ ...m, time }) as Message) }, ...state.convs] });
  toast(`${next.buyer} 发来新会话`, { description: "在「待认领」里" });
}
export function reset() {
  timers.forEach(clearTimeout);
  timers.clear();
  replying.clear();
  set({ ...INITIAL, ...start(state.source), tab: state.tab, groups: state.groups, placed: state.placed, scene: state.scene, hasShadow: state.hasShadow });
}

let shadowConvs: Conv[] = [];
const start = (source: Source): Partial<State> => {
  if (source === "demo") return { source };
  return { source, convs: shadowConvs, activeId: shadowConvs.find((c) => c.state === "queue")?.id ?? null };
};
/** 服务器带来的线上副本；地址里有 ?data=shadow 就直接用它 */
export function readSource(convs: Conv[]) {
  shadowConvs = convs;
  const wanted = convs.length > 0 && new URLSearchParams(window.location.search).get("data") === "shadow";
  set({ hasShadow: convs.length > 0, ...(wanted && state.source !== "shadow" ? start("shadow") : {}) });
}
export function setSource(source: Source) {
  const url = new URL(window.location.href);
  if (source === "demo") url.searchParams.delete("data");
  else url.searchParams.set("data", source);
  window.history.replaceState(window.history.state, "", url);
  state = { ...state, source };
  reset();
}

// ── 地址 ──

const hashOf = (s: State) =>
  s.tab === "wb"
    ? toHash({ usage: s.usage, reception: s.reception ?? undefined, tab: "wb", group: s.group, item: s.activeId ?? undefined, photo: s.photo ?? undefined })
    : s.tab === "tickets"
      ? toHash({ usage: s.usage, reception: s.reception ?? undefined, tab: "tickets", group: s.groups.tickets, item: s.openTicket ?? undefined })
      : toHash({ usage: s.usage, reception: s.reception ?? undefined, tab: "dashboard", group: s.groups.dashboard, item: s.managing ? CATEGORIES_PANEL : undefined });
/** 哪个模块的哪个分组；换了就在后退里多一步 */
const placeOf = (s: State) => `${s.tab}/${s.tab === "wb" ? s.group : s.groups[s.tab]}`;
/** 现在开着的东西是从哪里点开的 */
const anchorsOf = (s: State) => (s.tab === "wb" ? [s.activeId, s.photo] : s.tab === "tickets" ? [s.openTicket] : [s.managing ? CATEGORIES_PANEL : null]).filter((id) => id !== null);
const windowOf = (s: State) => s.usage || s.reception !== null || (s.tab === "wb" ? !!s.photo : s.tab === "tickets" ? !!s.openTicket : s.managing);

/** 按地址打开那个地方。会话以它现在所在的分组为准；找不到的会话、工单、图片不打开 */
function readHash() {
  const to = fromHash(window.location.hash);
  if (!to) return;
  const closed = { photo: null, managing: false, openTicket: null, usage: !!to.usage, reception: to.reception ?? null };
  if (to.tab === "wb") {
    const c = conv(to.item ?? "");
    const group = Object.keys(GROUP_STATE).find((g) => GROUP_STATE[g] === c?.state);
    if (!c || !group) {
      set({ ...closed, tab: "wb" });
      if (to.group) openGroup(to.group);
      return;
    }
    const photo = c.messages.find((m) => m.id === to.photo && (m.kind === "image" || m.kind === "video"))?.id ?? null;
    return set({ ...closed, tab: "wb", group, activeId: c.id, photo });
  }
  const groups = { ...state.groups, ...(to.group && { [to.tab]: to.group }) };
  const ticket = to.tab === "tickets" ? to.item : undefined;
  const found = state.tickets.find((t) => t.id === ticket);
  // 「和我相关」里没有这一张，关掉窗口就看不到它了
  if (found && !found.mine) groups.tickets = "全部";
  if (ticket && !found) toast.error(`没有找到工单 ${ticket}`, { description: "测试站刷新后会还原，新建的工单不会留下。" });
  set({ ...closed, tab: to.tab, groups, openTicket: found ? ticket! : null, managing: to.tab === "dashboard" && groups.dashboard === "数据" && to.item === CATEGORIES_PANEL });
}

/** 地址和页面互相跟随：打开链接、前进后退时按地址走，在页面里切换时改地址。
 *  切模块、切分组、开窗口各记一步，后退先关窗口；换会话、换图片只改地址，不记 */
export function followRoute() {
  let seen = state;
  // 正在读地址，或者正在退回开窗口之前那一步，这时不写地址
  let busy = false;
  const read = () => {
    busy = true;
    readHash();
    if (!state.placed) set({ placed: true });
    busy = false;
    seen = state;
    if (hashOf(state) !== window.location.hash) window.history.replaceState(null, "", hashOf(state));
    anchorsOf(state).forEach((id) => reveal(id));
  };
  const write = () => {
    const was = seen;
    if (busy) return;
    seen = state;
    const hash = hashOf(state);
    if (hash === window.location.hash) return;
    const same = placeOf(was) === placeOf(state);
    if (same && windowOf(was) && !windowOf(state)) anchorsOf(was).forEach((id) => reveal(id));
    const opened = windowOf(state) && !windowOf(was);
    if (same && windowOf(was) && !windowOf(state) && window.history.state?.uiWindow) {
      busy = true;
      return window.history.back();
    }
    if (!same || opened) window.history.pushState({ uiWindow: same && opened }, "", hash);
    else window.history.replaceState({ uiWindow: !!window.history.state?.uiWindow && windowOf(state) }, "", hash);
  };
  read();
  listeners.add(write);
  window.addEventListener("hashchange", read);
  return () => {
    listeners.delete(write);
    window.removeEventListener("hashchange", read);
  };
}
