"use client";

import { useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { BookOpenCheck, ChartColumn, Check, CheckCheck, ClipboardCheck, Inbox, Info, Languages, MessagesSquare, Package, RotateCcw, Send, Ticket, TriangleAlert, Truck, UserRoundCheck } from "lucide-react";
import { Lockup } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SiteCopy } from "./content";
import type { DemoConversation, DemoMessage } from "./demo-data";
import {
  DEMO_GUIDES,
  DEMO_VIEWS,
  INPUT_MAX,
  buyerInitial,
  buyerLang,
  conversationsIn,
  createDemoState,
  currentConversation,
  demoReducer,
  formatCount,
  graphemeCount,
  inputOf,
  isEditing,
  lastMessage,
  messageLang,
  rowStatus,
  viewCounts,
  type DemoGuide,
} from "./demo-state";
import "./workbench-demo.css";

type Copy = SiteCopy["demo"];

const GUIDE_ICONS = { translation: Languages, citation: BookOpenCheck, claim: UserRoundCheck };

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 官网首屏的多店铺工作台示例（PAGE-SITE）：HTML/CSS 自绘，可以切换筛选与会话、发送或改写 AI 草稿、认领转来的会话。
 * 数据来自 demo-data.ts（虚构），行为全部走 demo-state.ts 的 reducer，不连接任何商户。
 * 布局按自身宽度（容器查询）：≥64rem 三栏，48–64rem 列表 + 对话，更窄只有对话栏和顶部的会话切换条。
 */
export function WorkbenchDemo({ copy, conversations }: { copy: Copy; conversations: DemoConversation[] }) {
  const [state, dispatch] = useReducer(demoReducer, conversations, (list: DemoConversation[]) => createDemoState(list, { you: copy.you, noTranslate: copy.noTranslate }));
  const rootRef = useRef<HTMLElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const switcherRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const claimRef = useRef<HTMLButtonElement>(null);

  const list = conversationsIn(state, state.view);
  const counts = viewCounts(state);
  const current = currentConversation(state);
  const editing = current ? isEditing(state, current.id) : false;
  const draft = current?.view === "mine" && !editing ? current.draft : undefined;
  const text = current ? inputOf(state, current.id) : "";
  const length = graphemeCount(text);
  const over = length > INPUT_MAX;
  // 开始时就有的消息不放进场动画，只有示例里新发出的才放
  const initialIds = useMemo(() => new Set(state.initial.flatMap((c) => c.messages.map((m) => m.id))), [state.initial]);

  const currentId = current?.id;
  const messageCount = current?.messages.length ?? 0;
  const draftShown = Boolean(draft);

  // 换会话、出现新消息、草稿区收起时，时间线滚到底；只在时间线自己能滚时（≥48rem）生效，窄屏不动页面
  useEffect(() => {
    const el = timelineRef.current;
    if (el && el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollHeight });
  }, [currentId, messageCount, draftShown]);

  // 窄屏切换条：选中的会话不在视野里时只横向滚动切换条本身，不带动页面
  useEffect(() => {
    const bar = switcherRef.current;
    const chip = bar?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!bar || !chip || bar.clientWidth === 0) return;
    const pad = parseFloat(getComputedStyle(bar).scrollPaddingInlineStart) || 0;
    const start = chip.offsetLeft - pad;
    const end = chip.offsetLeft + chip.offsetWidth + pad - bar.clientWidth;
    const left = bar.scrollLeft > start ? start : bar.scrollLeft < end ? end : null;
    if (left !== null) bar.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [state.selectedId, state.view]);

  // 引导高亮的地方滚进视野（窄屏常在首屏下方）
  useEffect(() => {
    if (!state.spot) return;
    const el = rootRef.current?.querySelector<HTMLElement>("[data-spot]");
    el?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [state.spot]);

  // 认领、发送、改后发送等之后把焦点放到输入框（光标在末尾）；引导「认领」时放到认领按钮
  useEffect(() => {
    const f = state.focus;
    if (!f) return;
    if (f.target === "claim") {
      claimRef.current?.focus({ preventScroll: true });
      return;
    }
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [state.focus]);

  /** 被引导高亮的元素拿到 data-spot；a / b 轮换，连点同一个引导时动画重新开始 */
  const spotAttr = (target: DemoGuide, conversationId: string, messageId?: string) => {
    const s = state.spot;
    if (!s || s.target !== target || s.conversationId !== conversationId || (messageId && s.messageId !== messageId)) return undefined;
    return s.seq % 2 ? "a" : "b";
  };

  const select = (id: string) => dispatch({ type: "select", id });

  return (
    <section
      ref={rootRef}
      aria-label={copy.label}
      className="wbd @container"
      onAnimationEnd={(e) => {
        if (e.animationName.startsWith("wbd-spot")) dispatch({ type: "spotDone" });
      }}
    >
      <div className="mb-3 grid grid-cols-2 gap-2 @3xl:flex @3xl:flex-wrap @3xl:items-center">
        <span className="sr-only text-sm font-medium @3xl:not-sr-only">{copy.tryLabel}</span>
        {DEMO_GUIDES.map((g) => {
          const Icon = GUIDE_ICONS[g];
          return (
            <Button key={g} type="button" variant="outline" size="sm" className="h-auto min-h-8 gap-1.5 px-2 py-1.5 text-xs text-balance whitespace-normal @3xl:px-3 @5xl:text-sm" onClick={() => dispatch({ type: "guide", guide: g })}>
              <Icon aria-hidden />
              {copy.guides[g]}
            </Button>
          );
        })}
        <Button type="button" variant="ghost" size="sm" className="h-auto min-h-8 gap-1.5 px-2 py-1.5 text-xs whitespace-normal text-muted-foreground @3xl:ml-auto @5xl:text-sm" onClick={() => dispatch({ type: "reset" })}>
          <RotateCcw aria-hidden />
          {copy.reset}
        </Button>
      </div>

      <div className="wbd-window site-panel overflow-clip text-foreground">
        <div className="wbd-body">
          {/* 会话列表（≥48rem） */}
          <div className="wbd-rule-r hidden min-h-0 flex-col @3xl:flex">
            {list.length > 0 ? (
              <ul aria-label={copy.listLabel} className="wbd-scroll min-h-0 flex-1">
                {list.map((c) => (
                  <ListRow key={c.id} c={c} copy={copy} selected={c.id === state.selectedId} onSelect={() => select(c.id)} />
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-sm text-muted-foreground">{copy.empty}</p>
            )}
          </div>

          {/* 对话栏 */}
          <div className="flex min-w-0 flex-col @3xl:min-h-0">
            {list.length > 0 && (
              <div className="site-rule-b @3xl:hidden">
                <ul ref={switcherRef} data-hscroll="intended" aria-label={copy.switcherLabel} className="wbd-switcher flex gap-1.5 px-3 py-2">
                  {list.map((c) => {
                    const selected = c.id === state.selectedId;
                    return (
                      <li key={c.id} className="shrink-0">
                        <button
                          type="button"
                          aria-current={selected ? "true" : undefined}
                          onClick={() => select(c.id)}
                          className={cn("state-layer focus-ring inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm whitespace-nowrap", selected ? "bg-accent font-semibold text-(--semantic-color-text-link)" : "wbd-control bg-card")}
                        >
                          <span>{c.buyer}</span>
                          <span className="text-xs font-normal text-muted-foreground">{c.market}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {current ? (
              <>
                <div className="site-rule-b flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate text-sm font-semibold">{current.buyer}</span>
                      <PlatformTag c={current} />
                      <span className="truncate text-sm text-muted-foreground">{current.shop}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{stateText(current, copy)}</span>
                      <span className="inline-flex gap-2">
                        <span>{copy.modeLabel}</span>
                        <span className="text-foreground">{current.mode}</span>
                      </span>
                    </div>
                  </div>
                  {current.view === "queue" && (
                    <Button ref={claimRef} type="button" className="shrink-0" data-spot={spotAttr("claim", current.id)} onClick={() => dispatch({ type: "claim" })}>
                      {copy.claim}
                    </Button>
                  )}
                </div>

                {current.view === "queue" && current.waited && (
                  <p className="flex items-start gap-2 bg-(--semantic-color-feedback-warning-soft) px-4 py-2 text-xs text-(--semantic-color-feedback-warning)">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    <span className="tabular-nums">{current.waited}</span>
                  </p>
                )}

                <div ref={timelineRef} role="group" aria-label={copy.timelineLabel} tabIndex={0} className="wbd-timeline wbd-inset focus-ring flex min-h-0 flex-1 flex-col gap-3 px-4 py-4">
                  {current.messages.map((m) => (
                    <Message key={m.id} c={current} m={m} copy={copy} fresh={!initialIds.has(m.id)} spot={m.from === "buyer" ? spotAttr("translation", current.id, m.id) : undefined} />
                  ))}
                </div>

                {draft && (
                  <div role="group" aria-label={copy.aiDraft} className="wbd-ring mx-3 mt-1 rounded-lg bg-background px-3 py-3 sm:mx-4 sm:px-4">
                    <p className="flex items-center gap-2 text-xs">
                      <AiTag label={copy.aiTag} />
                      <span className="font-semibold">{copy.aiDraft}</span>
                    </p>
                    <p lang={buyerLang(current)} className="mt-2 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {draft.text}
                    </p>
                    {draft.translation && (
                      <p className="mt-1.5 flex items-start gap-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        <Tag>{copy.translated}</Tag>
                        <span>{draft.translation}</span>
                      </p>
                    )}
                    {draft.citations.length > 0 && (
                      <p data-spot={spotAttr("citation", current.id)} className="mt-2 rounded-sm text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {copy.basis}
                        <span className="text-foreground">{draft.citations.join(copy.listSep)}</span>
                      </p>
                    )}
                    {draft.card && (
                      <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                        <span>
                          {copy.card}
                          <span className="text-foreground">{copy.cardTitle.replace("{title}", draft.card.title)}</span>
                        </span>
                        <span className="tabular-nums">{copy.step.replace("{n}", String(draft.card.step))}</span>
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Button type="button" size="sm" onClick={() => dispatch({ type: "sendDraft" })}>
                        <Send aria-hidden />
                        {copy.sendDraft}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => dispatch({ type: "editDraft" })}>
                        {copy.edit}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => dispatch({ type: "ignoreDraft" })}>
                        {copy.ignore}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-16 text-sm text-muted-foreground">
                <Inbox className="size-8" aria-hidden />
                <p>{copy.empty}</p>
              </div>
            )}

            {/* 操作结果：可见的小字，同时供读屏播报；key 换新让同一句话连续出现时也会再播报 */}
            <p role="status" aria-live="polite" className="flex min-h-6 items-center px-4 pt-1 text-xs text-muted-foreground">
              {state.status && (
                <span key={state.status.seq} className="wbd-note inline-flex items-center gap-2">
                  <Check className="size-4 shrink-0" aria-hidden />
                  {copy.status[state.status.key]}
                </span>
              )}
            </p>

            {current?.view === "mine" && (
              <form
                className="px-4 pt-1 pb-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  dispatch({ type: "send" });
                }}
              >
                <div className="wbd-control focus-ring is-field flex flex-col rounded-lg bg-card">
                  <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-2 text-xs text-muted-foreground">
                    {editing ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <AiTag label={copy.aiTag} />
                        <span>{copy.editing}</span>
                        <Button type="button" variant="ghost" size="xs" onClick={() => dispatch({ type: "cancelEdit" })}>
                          {copy.cancelEdit}
                        </Button>
                      </span>
                    ) : (
                      current.lang && (
                        <span className="flex min-w-0 items-center gap-2">
                          <Languages className="size-4 shrink-0" aria-hidden />
                          <span>{copy.translateTo.replace("{lang}", current.lang)}</span>
                        </span>
                      )
                    )}
                    {/* 超过上限不截断、照常能输入，计数标红并且不能发送（I18N-008） */}
                    <span className={cn("ml-auto tabular-nums", over && "text-destructive")}>
                      {formatCount(length)} / {formatCount(INPUT_MAX)}
                    </span>
                  </div>
                  <div className="flex items-end gap-2 px-3 pb-2">
                    <textarea
                      ref={inputRef}
                      rows={2}
                      value={text}
                      aria-label={copy.inputLabel}
                      aria-invalid={over || undefined}
                      placeholder={current.lang ? copy.placeholder.replace("{buyer}", current.buyer).replace("{lang}", current.lang) : copy.placeholderSame.replace("{buyer}", current.buyer)}
                      onChange={(e) => dispatch({ type: "input", text: e.target.value })}
                      onKeyDown={(e) => {
                        // Enter 发送、Shift+Enter 换行；输入法选字的回车不发送（INT-023）
                        if (e.key !== "Enter" || e.shiftKey) return;
                        e.preventDefault();
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        e.currentTarget.form?.requestSubmit();
                      }}
                      className="wbd-input min-w-0 flex-1 bg-transparent py-1.5 text-sm leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none"
                    />
                    <Button type="submit" variant="outline" size="icon-sm" aria-label={copy.send} disabled={!text.trim() || over}>
                      <Send aria-hidden />
                    </Button>
                  </div>
                </div>
              </form>
            )}
            {current && current.view !== "mine" && (
              <p className="mx-4 mt-1 mb-4 flex items-start gap-2 rounded-lg bg-muted px-3 py-3 text-sm text-muted-foreground">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{current.view === "queue" ? copy.queueHint : copy.teamHint.replace("{owner}", current.owner ?? "")}</span>
              </p>
            )}
          </div>

          <BuyerPanel c={current} copy={copy} />
        </div>

        {/* 底栏：工作台三个筛选可点；工单、看板只是标签 */}
        <div className="site-rule-t flex items-center gap-3 bg-background px-2 py-2 text-xs @3xl:px-3 @3xl:text-sm">
          <div role="group" aria-label={copy.workbench} className="flex min-w-0 flex-1 items-center gap-1 @3xl:flex-none">
            <span aria-hidden className="hidden items-center gap-2 px-2 font-semibold @3xl:inline-flex">
              <MessagesSquare className="size-4" />
              {copy.workbench}
            </span>
            {DEMO_VIEWS.map((v) => {
              const on = state.view === v;
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={on}
                  onClick={() => dispatch({ type: "view", view: v })}
                  className={cn(
                    "state-layer focus-ring inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 whitespace-nowrap @3xl:flex-none @3xl:gap-1.5 @3xl:px-3",
                    on ? "bg-card font-semibold text-foreground shadow-field" : "text-muted-foreground",
                  )}
                >
                  <span>{copy.views[v]}</span>{" "}
                  <span aria-hidden className="tabular-nums">
                    {counts[v]}
                  </span>
                  <span className="sr-only">{copy.countLabel.replace("{n}", String(counts[v]))}</span>
                </button>
              );
            })}
          </div>
          <span aria-hidden className="wbd-vsep hidden shrink-0 @3xl:block" />
          <span className="hidden items-center gap-2 text-muted-foreground @3xl:inline-flex">
            <ClipboardCheck className="size-4" aria-hidden />
            {copy.tickets}
          </span>
          <span className="hidden items-center gap-2 text-muted-foreground @3xl:inline-flex">
            <ChartColumn className="size-4" aria-hidden />
            {copy.dashboard}
          </span>
          <Lockup className="ml-auto hidden h-4 @3xl:block" />
        </div>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{copy.sample}</p>
    </section>
  );
}

function stateText(c: DemoConversation, copy: Copy): string {
  if (c.view === "queue") return copy.stateQueue;
  if (c.view === "team") return copy.stateTeam.replace("{owner}", c.owner ?? "");
  return copy.stateMine;
}

function ListRow({ c, copy, selected, onSelect }: { c: DemoConversation; copy: Copy; selected: boolean; onSelect: () => void }) {
  const last = lastMessage(c);
  return (
    <li className="site-rule-b">
      <button type="button" aria-current={selected ? "true" : undefined} onClick={onSelect} className={cn("wbd-inset state-layer focus-ring relative flex w-full items-start gap-3 px-4 py-3 text-left", selected && "bg-accent")}>
        {selected && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-(--semantic-color-text-link)" />}
        <Avatar name={c.buyer} className="size-8 text-sm" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate text-sm font-semibold">{c.buyer}</span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{last?.time}</span>
          </span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <PlatformTag c={c} />
            <span className="truncate">{c.shop}</span>
          </span>
          {last && (
            <span lang={messageLang(c, last)} className="truncate text-sm text-muted-foreground">
              {last.text}
            </span>
          )}
          <RowStatus c={c} copy={copy} />
        </span>
      </button>
    </li>
  );
}

function RowStatus({ c, copy }: { c: DemoConversation; copy: Copy }) {
  const s = rowStatus(c);
  if (s.kind === "queue") {
    return (
      <span className="flex min-w-0 items-center gap-2 text-xs text-(--semantic-color-feedback-warning)">
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        <span className="shrink-0">{copy.stateQueue}</span>
        {s.handoff && <span className="truncate">{s.handoff}</span>}
      </span>
    );
  }
  if (s.kind === "draft") return <span className="text-xs font-semibold text-(--semantic-color-text-link)">{copy.draftReady}</span>;
  if (s.kind === "replied") {
    return (
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <CheckCheck className="size-4 shrink-0" aria-hidden />
        {copy.replied}
      </span>
    );
  }
  return <span className="truncate text-xs text-muted-foreground">{s.kind === "team" ? copy.stateTeam.replace("{owner}", s.owner) : copy.stateMine}</span>;
}

/** 一条消息：买家在左（原文 + 译文），我方在右（发出的话 + 原文 + 说明），系统提示居中 */
function Message({ c, m, copy, fresh, spot }: { c: DemoConversation; m: DemoMessage; copy: Copy; fresh: boolean; spot?: string }) {
  if (m.from === "system") {
    return (
      <p className={cn("flex flex-wrap justify-center gap-x-2 self-center px-6 text-center text-xs text-muted-foreground", fresh && "wbd-fresh")}>
        <span>{m.text}</span>
        <span className="tabular-nums">{m.time}</span>
      </p>
    );
  }
  const ours = m.from === "agent";
  return (
    <div className={cn("flex max-w-[85%] min-w-0 flex-col", ours ? "items-end self-end" : "items-start self-start", fresh && "wbd-fresh")}>
      <div className={cn("max-w-full rounded-lg px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]", ours ? "rounded-tr-sm bg-accent" : "rounded-tl-sm bg-muted")}>
        <p lang={messageLang(c, m)} className="whitespace-pre-wrap">
          {m.text}
        </p>
        {m.from === "buyer" && m.translation && (
          <p data-spot={spot} className="site-rule-t mt-1.5 flex items-start gap-2 rounded-sm pt-1.5 text-xs text-muted-foreground">
            <Tag>{copy.translated}</Tag>
            <span>{m.translation}</span>
          </p>
        )}
        {m.from === "agent" && m.original && (
          <p className="site-rule-t mt-1.5 flex items-start gap-2 pt-1.5 text-xs text-muted-foreground">
            <Tag>{copy.original}</Tag>
            <span>{m.original}</span>
          </p>
        )}
        {m.from === "agent" && m.note && (
          <p className="site-rule-t mt-1.5 flex items-start gap-2 pt-1.5 text-xs text-muted-foreground">
            <Info className="size-4 shrink-0" aria-hidden />
            <span>{m.note}</span>
          </p>
        )}
      </div>
      <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        {m.from === "agent" &&
          (m.ai ? (
            <>
              <AiTag label={copy.aiTag} />
              <span>{copy.aiSent}</span>
            </>
          ) : (
            <span>{m.by}</span>
          ))}
        <span className="tabular-nums">{m.time}</span>
      </span>
    </div>
  );
}

/** 右栏（≥64rem，只读）：买家、会话阶段、订单、工单 */
function BuyerPanel({ c, copy }: { c: DemoConversation | undefined; copy: Copy }) {
  const p = copy.panel;
  return (
    <div role="group" aria-label={p.label} className="wbd-scroll wbd-rule-l hidden flex-col @5xl:flex">
      {c && (
        <>
          <div className="flex flex-col items-start gap-2 px-4 py-4">
            <Avatar name={c.buyer} className="size-10 text-base" />
            <p className="font-semibold">{c.buyer}</p>
            <div className="flex flex-wrap items-center gap-2">
              <PlatformTag c={c} />
              <span className="text-xs text-muted-foreground">{c.shop}</span>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">{c.history}</p>
          </div>
          <div className="site-rule-t px-4 py-4">
            <p className="text-xs font-semibold text-muted-foreground">{p.stage}</p>
            <ol aria-label={p.stage} className="wbd-stages mt-3">
              {p.stages.map((label, i) => (
                <li key={label} aria-current={i === c.stage ? "step" : undefined} data-stage={i < c.stage ? "done" : i === c.stage ? "current" : "todo"} className="flex flex-col items-center gap-1.5 text-center text-xs">
                  <span aria-hidden className="wbd-dot" />
                  <span className={i === c.stage ? "font-semibold text-(--semantic-color-text-link)" : "text-muted-foreground"}>{label}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="site-rule-t px-4 py-4">
            <p className="flex items-center gap-2 text-xs font-semibold">
              <Package aria-hidden className="size-4" />
              {p.order}
            </p>
            {c.order ? (
              <div className="mt-2 flex flex-col gap-1.5 text-sm">
                <p className="flex flex-wrap items-center justify-between gap-x-2">
                  <span className="font-medium tabular-nums">{c.order.id}</span>
                  <span className="text-xs text-muted-foreground">{c.order.status}</span>
                </p>
                <p>{c.order.item}</p>
                <p className="font-semibold tabular-nums">{c.order.total}</p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Truck className="size-4 shrink-0" aria-hidden />
                  <span className="tabular-nums">{c.order.tracking}</span>
                </p>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">{p.noOrder}</p>
            )}
          </div>
          <div className="site-rule-t px-4 py-4">
            <p className="flex items-center gap-2 text-xs font-semibold">
              <Ticket aria-hidden className="size-4" />
              {p.tickets}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">{p.noTicket}</p>
          </div>
        </>
      )}
    </div>
  );
}

function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-muted font-semibold text-foreground", className)}>
      {buyerInitial(name)}
    </span>
  );
}

/** 平台徽标：平台名与站点代码是两个独立的字，不用中点（I18N-011），不用平台 logo 与品牌色 */
function PlatformTag({ c }: { c: DemoConversation }) {
  return (
    <span className="wbd-ring inline-flex h-5 shrink-0 items-center gap-2 rounded-sm px-1.5 text-xs whitespace-nowrap text-muted-foreground">
      <span>{c.platform}</span>
      <span className="font-semibold">{c.market}</span>
    </span>
  );
}

/** 「译」「原文」小标签 */
function Tag({ children }: { children: ReactNode }) {
  return <span className="wbd-ring inline-flex h-5 shrink-0 items-center rounded-sm bg-card px-1.5 text-xs whitespace-nowrap text-muted-foreground">{children}</span>;
}

/** 「AI」小标 */
function AiTag({ label }: { label: string }) {
  return <span className="inline-flex h-5 shrink-0 items-center rounded-sm bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{label}</span>;
}
