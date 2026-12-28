"use client";

// 页头的提问框（voc2 方案 §7.4，API-VOC-038、039）：输入一句中文问题，回车后页签条下面展开回答卡，地址带 ask=<id>。
// 聚焦时列出推荐的 5 问和本人最近 5 问：推荐的点了直接问，最近的点了打开当时的回答（不占当天的次数）。
import { CornerDownLeftIcon, SearchIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { TOUCH_ICON } from "@/components/shell/page";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import type { VocQuery } from "@/contracts/voc";
import { VOC_ASK_LIMIT, type VocAskAnswer } from "@/contracts/voc-ai";
import { ApiError, errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { VocCtx } from "./voc-ctx";
import { useAsk, useAskHistory } from "./voc-data";

const PLACEHOLDER = "上周泰国退款最多的是哪个产品";
export const ASK_LIMIT_TEXT = "今天的提问次数用完了，明天再来，或直接去市场、产品、售后页看。";
const MIN_CHARS = 2;
/** 剩余次数少于这个数才提示 */
const LEFT_WARN = 10;
/** 离上限还有这么多字时开始显示字数 */
const COUNT_FROM = VOC_ASK_LIMIT.chars - 40;
const ROTATE_MS = 5000;

/** 提问时带上的当前筛选：模型把「这个产品」「这段时间」这类说法落到页面正在看的范围上 */
export function askContext(q: VocQuery): Partial<VocQuery> {
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as Partial<VocQuery>;
}

/** 提问失败时给人看的那句话：超过当天次数是固定文案 */
export const askErrorText = (e: unknown) => (e instanceof ApiError && e.status === 429 ? ASK_LIMIT_TEXT : errorText(e));

/** 提问并打开回答卡：提问框、回答卡里的改写建议、「再问一次」共用 */
export function useAskQuestion(ctx: VocCtx) {
  const ask = useAsk();
  // 回答回来时页面可能已经换了视图或筛选，打开回答卡要基于那时的地址
  const params = useRef(ctx.params);
  useEffect(() => {
    params.current = ctx.params;
  });
  const submit = (question: string, onDone?: (a: VocAskAnswer) => void) => {
    const q = question.trim();
    if (q.length < MIN_CHARS || q.length > VOC_ASK_LIMIT.chars || ask.isPending) return;
    ask.mutate(
      { question: q, context: askContext(params.current.period) },
      {
        onSuccess: (a) => {
          onDone?.(a);
          params.current.openAsk(a.id);
        },
      },
    );
  };
  return { submit, ask };
}

type Option = { key: string; text: string; /** 最近问过的：打开当时的回答 */ answerId?: string };

export function AskBox({ ctx }: { ctx: VocCtx }) {
  const id = useId();
  const listId = `${id}-list`;
  const hintId = `${id}-hint`;
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [tick, setTick] = useState(0);
  const history = useAskHistory();
  const { submit, ask } = useAskQuestion(ctx);

  const typed = text.trim();
  const over = typed.length > VOC_ASK_LIMIT.chars;
  const match = (s: string) => !typed || s.includes(typed);
  const suggested: Option[] = (history.data?.suggested ?? []).filter(match).slice(0, 5).map((s) => ({ key: `s:${s}`, text: s }));
  const recent: Option[] = (history.data?.items ?? []).filter((i) => match(i.question)).slice(0, 5).map((i) => ({ key: `r:${i.id}`, text: i.question, answerId: i.id }));
  const options = [...suggested, ...recent];
  const left = history.data?.left ? Math.min(history.data.left.member, history.data.left.merchant) : null;
  const leftLow = left !== null && left < LEFT_WARN;
  const error = ask.isError ? askErrorText(ask.error) : null;
  const limited = ask.error instanceof ApiError && ask.error.status === 429;
  const hasPanel = options.length > 0 || over || Boolean(error) || leftLow;

  // 占位文字在三个例子之间轮换；正在输入、聚焦、减少动态效果时不换
  const examples = [PLACEHOLDER, ...(history.data?.suggested ?? []).filter((s) => s !== PLACEHOLDER)].slice(0, 3);
  useEffect(() => {
    if (examples.length < 2 || focused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [examples.length, focused]);

  useEffect(() => {
    if (active >= 0) document.getElementById(`${id}-o${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id]);

  const done = () => {
    setText("");
    setOpen(false);
    setActive(-1);
    input.current?.blur();
  };
  const choose = (o: Option) => {
    if (o.answerId) {
      done();
      ctx.params.openAsk(o.answerId);
    } else {
      setText(o.text);
      submit(o.text, done);
    }
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // 输入法还在选字时，回车和方向键归输入法
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!options.length) return;
      e.preventDefault();
      setOpen(true);
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % options.length : i <= 0 ? options.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && active >= 0 && options[active]) choose(options[active]);
      else submit(text, done);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  };

  const group = (title: string, items: Option[], offset: number) =>
    items.length > 0 && (
      <div role="group" aria-labelledby={`${id}-g${offset}`} className="flex flex-col">
        <p id={`${id}-g${offset}`} className="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">
          {title}
        </p>
        {items.map((o, i) => {
          const index = offset + i;
          return (
            <div
              key={o.key}
              id={`${id}-o${index}`}
              role="option"
              aria-selected={index === active}
              className={cn("cursor-default rounded-nest-1 px-2 py-1.5 text-sm [overflow-wrap:anywhere]", index === active && "bg-accent text-accent-foreground")}
              // 点选项时焦点留在输入框里
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(o)}
            >
              {o.text}
            </div>
          );
        })}
      </div>
    );

  return (
    <Popover open={open && hasPanel} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div role="search" aria-label="问一问" data-ask-anchor className="w-full sm:w-80 lg:w-104">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              ref={input}
              role="combobox"
              aria-label="问一问"
              aria-expanded={open && hasPanel}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={open && active >= 0 ? `${id}-o${active}` : undefined}
              aria-invalid={over || undefined}
              aria-describedby={over || error ? hintId : undefined}
              aria-busy={ask.isPending || undefined}
              autoComplete="off"
              enterKeyHint="search"
              placeholder={`问一问：${examples[tick % examples.length]}`}
              value={text}
              readOnly={ask.isPending}
              onChange={(e) => {
                setText(e.target.value);
                setActive(-1);
                setOpen(true);
                if (ask.isError) ask.reset();
              }}
              onFocus={() => {
                setFocused(true);
                setOpen(true);
              }}
              onBlur={(e) => {
                setFocused(false);
                if (!(e.relatedTarget instanceof Element && e.relatedTarget.closest("[data-ask-panel]"))) setOpen(false);
              }}
              onKeyDown={onKeyDown}
            />
            <InputGroupAddon align="inline-end">
              {typed.length > COUNT_FROM && (
                <InputGroupText className={cn("text-xs tabular-nums", over && "text-destructive")}>
                  {typed.length}/{VOC_ASK_LIMIT.chars}
                </InputGroupText>
              )}
              {ask.isPending ? (
                <Spinner aria-label="正在查" className="mx-1 text-muted-foreground" />
              ) : (
                <InputGroupButton size="icon-xs" className={TOUCH_ICON} aria-label="提问" disabled={typed.length < MIN_CHARS || over} onClick={() => submit(text, done)}>
                  <CornerDownLeftIcon />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </div>
      </PopoverAnchor>
      <PopoverContent
        data-ask-panel
        align="start"
        className="max-h-[min(26rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) gap-0 overflow-y-auto p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target instanceof Element && e.target.closest("[data-ask-anchor]")) e.preventDefault();
        }}
      >
        {(over || error) && (
          <div id={hintId} role="alert" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-1.5 text-sm text-destructive">
            <span className="min-w-0 text-pretty">{over ? `问题最长 ${VOC_ASK_LIMIT.chars} 字，现在 ${typed.length} 字，删掉一些再问。` : error}</span>
            {!over && error && !limited && ask.variables && (
              <button type="button" className="focus-ring shrink-0 rounded-sm font-medium text-(--semantic-color-text-link)" onClick={() => submit(ask.variables.question, done)}>
                再试一次
              </button>
            )}
          </div>
        )}
        <div id={listId} role="listbox" aria-label="推荐的问题和最近问过的">
          {group("可以这样问", suggested, 0)}
          {group("最近问过", recent, suggested.length)}
        </div>
        {leftLow && <p className="px-2 py-1.5 text-xs text-muted-foreground tabular-nums">{left > 0 ? `今天还能问 ${left} 次。` : ASK_LIMIT_TEXT}</p>}
      </PopoverContent>
    </Popover>
  );
}
