"use client";

// 助手的对话线程（DESIGN §8「悬浮助手」）：提问下面写「已读取：页面名」，点开看这次发了什么；回答先列在查什么（工具），答完收成一行；
// 回答下面是要确认的操作、复制、有用、没用，最新一条回答下面是追问建议。贴底跟随只认用户往上滚来关闭（INT-024）。
import { ArrowDownIcon, CheckIcon, ChevronRightIcon, CopyIcon, CornerDownRightIcon, FileTextIcon, RotateCcwIcon, SearchIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SymbolLine } from "@/components/brand/logo";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { AssistantActionView, AssistantAttachmentView } from "@/contracts/assistant";
import { ActionCard } from "./action-card";
import { SentAttachments } from "./attachments";
import type { UiMessage, UiTool } from "./use-assistant";

const nf = new Intl.NumberFormat("zh-CN");

// Markdown 渲染（Streamdown 及其解析器，gzip 后约 170 KB）按需加载，不压在每个页面的首屏包里；对话窗一打开就预取
const loadAnswer = () => import("./answer");
const AnswerText = lazy(() => loadAnswer().then((m) => ({ default: m.Answer })));

type Decide = (messageId: string, actionId: string, decision: "confirm" | "cancel") => Promise<AssistantActionView | void>;

/** 新对话里给的问法：按当前页面挑 */
export function suggestionsFor(path: string): string[] {
  if (/^\/wb\/[0-9a-f-]{36}/i.test(path)) return ["这个买家想要什么", "帮我总结这段会话", "给这个会话建个工单"];
  if (path.startsWith("/wb")) return ["哪些会话等得最久", "这页上哪些要先处理"];
  if (path.startsWith("/orders")) return ["这页哪些订单要尽快处理", "最近有退款的订单吗"];
  if (path.startsWith("/voc")) return ["这周最该处理的问题是什么", "退款意图为什么升了"];
  if (path.startsWith("/quality")) return ["这条为什么扣分", "这页哪些会话不合格"];
  if (path.startsWith("/knowledge")) return ["这条问答说了什么", "知识库里有没有讲退款的"];
  if (path.startsWith("/tickets")) return ["这张工单卡在哪一步", "哪些工单快超时了"];
  return ["这页是做什么的", "这页上有什么要我注意的"];
}

export function Welcome({ path, onAsk }: { path: string; onAsk: (q: string) => void }) {
  useEffect(() => void loadAnswer(), []);
  return (
    <div className="px-4 pt-6 pb-2">
      <h2 className="text-[0.9375rem] font-semibold">有什么想问的？</h2>
      <p className="mt-1 text-[0.8125rem] leading-[1.5] text-muted-foreground">我能读到你正在看的页面，也能查会话、订单这些你有权限看的数据，还能帮你填好工单、转交和知识库问答，你点确认才执行。不会替你给买家发消息。</p>
      <ul className="mt-3 flex flex-col items-start gap-0.5" aria-label="可以这样问">
        {suggestionsFor(path).map((q) => (
          <li key={q}>
            <button type="button" onClick={() => onAsk(q)} className="state-layer focus-ring flex items-start gap-2 rounded-md py-1.5 ps-2 pe-2.5 text-start text-sm pointer-coarse:min-h-11 pointer-coarse:items-center">
              <CornerDownRightIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground pointer-coarse:mt-0" />
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PageRead({ page }: { page: NonNullable<UiMessage["page"]> }) {
  const [open, setOpen] = useState(false);
  const label = `已读取：${page.name}${page.chars ? ` · ${nf.format(page.chars)} 字` : ""}`;
  if (page.text === undefined)
    return (
      <p className="flex items-center gap-1 text-xs text-muted-foreground" title="页面文字没有保存，只记了页面名和字数">
        <FileTextIcon aria-hidden className="size-3.5" />
        {label}
      </p>
    );
  return (
    <div className="flex w-full flex-col items-end">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="state-layer focus-ring inline-flex items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground pointer-coarse:min-h-9">
        <FileTextIcon aria-hidden className="size-3.5" />
        {label}
        <ChevronRightIcon aria-hidden className={cn("size-3.5 transition-transform duration-(--motion-duration-pop)", open && "rotate-90")} />
      </button>
      {open && (
        <div className="mt-1 w-full rounded-md bg-muted p-2">
          <p className="mb-1 text-xs text-muted-foreground">{page.text ? `这次发给助手的页面文字${page.cut ? `（还有 ${nf.format(page.cut)} 字超出上限没带上）` : ""}：` : "这次没有带上页面文字。"}</p>
          {page.text && <pre className="max-h-56 overflow-y-auto font-sans text-xs leading-[1.5] whitespace-pre-wrap [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]">{page.text}</pre>}
        </div>
      )}
    </div>
  );
}

function Tools({ tools, live }: { tools: UiTool[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  if (!tools.length) return null;
  const running = tools.find((t) => t.status === "running");
  if (live && running)
    return (
      <p className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
        <Spinner aria-hidden className="size-3.5" />
        正在{running.label}…
      </p>
    );
  const summary = tools.map((t) => `${t.label}${t.note ? `（${t.note}）` : ""}`).join("、");
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="state-layer focus-ring -ms-1 inline-flex max-w-full items-center gap-1 rounded-sm px-1 text-start text-xs text-muted-foreground pointer-coarse:min-h-9">
        <SearchIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">
          {tools.some((t) => t.name.startsWith("prepare_")) ? "步骤" : "查了"}：{summary}
        </span>
        <ChevronRightIcon aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-(--motion-duration-pop)", open && "rotate-90")} />
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5 ps-5 text-xs text-muted-foreground">
          {tools.map((t) => (
            <li key={t.id} className={cn(t.status === "error" && "text-(--semantic-color-feedback-warning)")}>
              {t.label}：{t.note || (t.status === "error" ? "没查到" : "已查")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Actions({ m, onRate }: { m: UiMessage; onRate: (f: "up" | "down" | null) => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const btn = "state-layer focus-ring relative grid size-7 place-items-center rounded-md text-muted-foreground pointer-coarse:size-10";
  return (
    <div className="-ms-1 flex items-center gap-0.5">
      <button
        type="button"
        className={btn}
        aria-label="复制回答"
        title="复制"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(m.text);
          } catch {
            // 剪贴板不可用时也给反馈，用户可以手动选中复制
          }
          setCopied(true);
        }}
      >
        <CopyIcon aria-hidden className={cn("col-start-1 row-start-1 size-4 transition-[opacity,scale] duration-(--motion-duration-pop)", copied && "scale-75 opacity-0")} />
        <CheckIcon aria-hidden className={cn("col-start-1 row-start-1 size-4 transition-[opacity,scale] duration-(--motion-duration-pop)", !copied && "scale-75 opacity-0")} />
      </button>
      <button type="button" className={cn(btn, m.feedback === "up" && "text-foreground")} aria-label="有用" aria-pressed={m.feedback === "up"} title="有用" onClick={() => onRate(m.feedback === "up" ? null : "up")}>
        <ThumbsUpIcon aria-hidden className={cn("size-4", m.feedback === "up" && "fill-current")} />
      </button>
      <button type="button" className={cn(btn, m.feedback === "down" && "text-foreground")} aria-label="没用" aria-pressed={m.feedback === "down"} title="没用" onClick={() => onRate(m.feedback === "down" ? null : "down")}>
        <ThumbsDownIcon aria-hidden className={cn("size-4", m.feedback === "down" && "fill-current")} />
      </button>
      <span role="status" className={cn("text-xs text-muted-foreground transition-opacity duration-(--motion-duration-pop)", !copied && "opacity-0")}>
        {copied ? "已复制" : " "}
      </span>
    </div>
  );
}

function Answer({ m, newest, question, onAsk, onRate, onRetry, onDecide }: { m: UiMessage; onDecide: Decide; newest: boolean; question: UiMessage | null; onAsk: (q: string) => void; onRate: (f: "up" | "down" | null) => void; onRetry: (q: string, files: AssistantAttachmentView[]) => void }) {
  const live = m.status === "streaming" || m.status === "stopping";
  return (
    <div className="grid min-w-0 flex-1 gap-2 text-sm leading-[1.6]" aria-busy={live || undefined}>
      <Tools tools={m.tools} live={live} />
      {m.text ? (
        <div className={cn("min-w-0", m.status === "failed" && "text-(--semantic-color-feedback-warning)")}>
          <Suspense fallback={<p className="break-words whitespace-pre-wrap">{m.text}</p>}>
            <AnswerText text={m.text} streaming={live} />
          </Suspense>
        </div>
      ) : (
        live &&
        !m.tools.some((t) => t.status === "running") && (
          <p className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
            <Spinner aria-hidden className="size-3.5" />
            正在看页面…
          </p>
        )
      )}
      {m.status === "stopping" && <p className="text-xs text-muted-foreground">正在停止…</p>}
      {m.status === "stopped" && <p className="text-xs text-muted-foreground">已停止</p>}
      {m.status === "failed" && question && (
        <button type="button" onClick={() => onRetry(question.text, question.attachments)} className="state-layer focus-ring -ms-1 inline-flex items-center gap-1 justify-self-start rounded-sm px-1 text-xs font-medium pointer-coarse:min-h-9">
          <RotateCcwIcon aria-hidden className="size-3.5" />
          再问一次
        </button>
      )}
      {m.actions.map((a) => (
        <ActionCard key={a.id} a={a} onDecide={(d) => onDecide(m.id, a.id, d)} />
      ))}
      {(m.status === "done" || m.status === "stopped") && m.text && <Actions m={m} onRate={onRate} />}
      {newest && m.status === "done" && m.suggestions.length > 0 && (
        <ul className="-ms-2 flex flex-col items-start gap-0.5" aria-label="接着问">
          {m.suggestions.map((q, i) => (
            <li key={q} style={{ animationDelay: `${120 + i * 50}ms` }} className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:fill-mode-both">
              <button type="button" onClick={() => onAsk(q)} className="state-layer focus-ring flex items-start gap-2 rounded-md py-1.5 ps-2 pe-2.5 text-start text-sm pointer-coarse:min-h-11 pointer-coarse:items-center">
                <CornerDownRightIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground pointer-coarse:mt-0" />
                {q}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Thread({ messages, onAsk, onRate, onRetry, onDecide }: { messages: UiMessage[]; onDecide: Decide; onAsk: (q: string) => void; onRate: (id: string, f: "up" | "down" | null) => void; onRetry: (q: string, files: AssistantAttachmentView[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const lastAnswer = messages.findLast((m) => m.role === "assistant")?.id;
  useEffect(() => void loadAnswer(), []);

  // 贴底跟随：内容变了且在跟随时直接贴到底（不用平滑滚动，流式时不发飘）
  useLayoutEffect(() => {
    const el = box.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  // 新提问总是回到底部、重新跟随（滚到底触发的 scroll 会收起「跳至最新」）
  const count = messages.length;
  useLayoutEffect(() => {
    following.current = true;
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap <= 40) following.current = true;
    setAway(!following.current && gap > 120);
  };
  const leave = () => {
    following.current = false;
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        onScroll={onScroll}
        onWheel={(e) => e.deltaY < 0 && leave()}
        onTouchMove={leave}
        onKeyDown={(e) => ["ArrowUp", "PageUp", "Home"].includes(e.key) && leave()}
        className="h-full overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin]"
      >
        <ol className="flex flex-col gap-5" aria-label="对话">
          {messages.map((m, i) =>
            m.role === "user" ? (
              <li key={m.id} className="flex flex-col items-end gap-1">
                <SentAttachments items={m.attachments} />
                {m.text && <p className="max-w-[85%] rounded-(--semantic-radius-lg) rounded-ee-sm bg-muted px-3 py-2 text-sm leading-[1.6] break-words whitespace-pre-wrap">{m.text}</p>}
                {m.page && <PageRead page={m.page} />}
              </li>
            ) : (
              <li key={m.id} className="flex gap-2.5">
                <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-foreground">
                  <SymbolLine className="size-4" />
                </span>
                <Answer
                  m={m}
                  newest={m.id === lastAnswer}
                  question={messages[i - 1]?.role === "user" ? messages[i - 1] : null}
                  onAsk={onAsk}
                  onRate={(f) => onRate(m.id, f)}
                  onRetry={onRetry}
                  onDecide={onDecide}
                />
              </li>
            ),
          )}
        </ol>
      </div>
      {away && (
        <button
          type="button"
          onClick={() => {
            following.current = true;
            setAway(false);
            box.current?.scrollTo({ top: box.current.scrollHeight });
          }}
          className="state-layer focus-ring absolute bottom-3 left-1/2 inline-flex h-8 -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-popover px-3 text-xs font-medium shadow-float"
        >
          <ArrowDownIcon aria-hidden className="size-3.5" />
          跳至最新
        </button>
      )}
    </div>
  );
}
