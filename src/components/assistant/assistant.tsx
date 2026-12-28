"use client";

// 悬浮助手（DESIGN §8「悬浮助手」）：右下角一个圆按钮，点开是 400 × 680 的小窗（屏幕矮时更矮），手机上铺满整屏。
// 窗口外壳、对话线程、输入区、历史、停止生成、复制与评价、追问的结构改自 Mimicset 的 ai-chat-widget 模板，配色、按钮用 Shopilot 现有组件。
// 按钮与窗口都在顶层（popover），能开在对话框、抽屉上面读它们的内容：
// - 点它们不算点到对话框外面（DismissableLayer.Branch），对话框不会被关掉；
// - 窗口打开或被点到时压上一层不困焦点的 FocusScope，下面对话框的焦点陷阱暂停，输入框才打得进字；
// - 滚轮与触摸滑动不往外冒，对话框的滚动锁不拦窗口里的滚动；Esc 在窗口里只收起助手（overlay-lifecycle）。
// 按钮的位置见 placement.ts。文件拖到窗口任意处都能附上（输入框里粘贴、回形针见 composer.tsx）。
import { ChevronDownIcon, HistoryIcon, SquarePenIcon, XIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DismissableLayer, FocusScope } from "radix-ui/internal";
import { toast } from "sonner";
import { SymbolLine } from "@/components/brand/logo";
import { useTour } from "@/components/guide/tour-store";
import { ASSISTANT_ATTACH, type AssistantAttachmentView } from "@/contracts/assistant";
import { useMe } from "@/hooks/use-me";
import { cn } from "@/lib/utils";
import { Composer } from "./composer";
import { History } from "./history";
import { LAUNCHER_SIZE, placeLauncher, type Box, type Spot } from "./placement";
import { capturePageSettled } from "./snapshot";
import { Thread, Welcome } from "./thread";
import { useAssistant } from "./use-assistant";

const AVOID = "[data-guide] > *, [data-guide-avoid], [data-assistant-avoid], [role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']";
const WIDTH = 400;
const HEIGHT = 680;
const PHONE = "(max-width: 47.999rem)";

const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

/** 圆按钮的位置：跟着窗口大小、底栏、指南卡、输入框、对话框变化重新算 */
function useLauncherSpot(paused: boolean): { spot: Spot | null; floor: number } {
  const [state, setState] = useState<{ spot: Spot | null; floor: number }>({ spot: null, floor: 0 });
  useLayoutEffect(() => {
    if (paused) return;
    let frame = 0;
    const seen = new WeakSet<Element>();
    const measure = () => {
      frame = 0;
      const view = { width: window.innerWidth, height: window.innerHeight };
      const dock = document.querySelector("nav.app-dock")?.getBoundingClientRect();
      const floor = dock?.height ? dock.top : view.height;
      const avoid: Box[] = [];
      for (const el of document.querySelectorAll(AVOID)) {
        if (el.closest("[data-assistant]")) continue;
        if (!seen.has(el)) {
          seen.add(el);
          ro.observe(el);
        }
        avoid.push(box(el.getBoundingClientRect()));
      }
      const spot = placeLauncher(view, floor, avoid);
      setState((s) => (s.floor === floor && s.spot?.left === spot?.left && s.spot?.top === spot?.top ? s : { spot, floor }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const ro = new ResizeObserver(schedule);
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "data-guide-view", "style"] });
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [paused]);
  return state;
}

function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

const pageTitle = () => (typeof document === "undefined" ? "当前页面" : document.title.replace(/\s*·\s*Shopilot$/, "").trim() || "当前页面");

export function Assistant() {
  const me = useMe();
  const pathname = usePathname();
  const touring = !!useTour().tour;
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [withPage, setWithPage] = useState(true);
  const [scopeKey, setScopeKey] = useState(0);
  const [title, setTitle] = useState("当前页面");
  const [dragging, setDragging] = useState(false);
  const drags = useRef(0);
  const a = useAssistant(open);
  const { spot, floor } = useLauncherSpot(open && phone);
  const launcher = useRef<HTMLButtonElement>(null);
  const win = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const available = !!me.data && me.data.active.merchantStatus !== "pending_deletion";
  const showLauncher = available && !touring && !!spot && !(open && phone);

  // 页面名跟着换页走（外壳按路由改标签页标题，晚一帧）
  useEffect(() => {
    const t = setTimeout(() => setTitle(pageTitle()), 50);
    return () => clearTimeout(t);
  }, [pathname, open]);

  // 两个顶层元素：按钮常驻，窗口按 open 开合
  useLayoutEffect(() => {
    const el = launcher.current;
    if (!el) return;
    if (showLauncher && !el.matches(":popover-open")) el.showPopover();
    if (!showLauncher && el.matches(":popover-open")) el.hidePopover();
  }, [showLauncher]);
  useLayoutEffect(() => {
    const el = win.current;
    if (!el) return;
    if (open && available && !el.matches(":popover-open")) {
      el.showPopover();
    }
    if ((!open || !available) && el.matches(":popover-open")) el.hidePopover();
  }, [open, available]);

  // 打开后光标进输入框；收起后焦点回到按钮
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 120);
      wasOpen.current = true;
      return () => clearTimeout(t);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      if (win.current?.contains(document.activeElement) || document.activeElement === document.body) launcher.current?.focus({ preventScroll: true });
    }
  }, [open]);

  // 手机上铺满整屏时是模态：下面的页面不可操作
  useEffect(() => {
    if (!open || !phone) return;
    const app = document.querySelector<HTMLElement>("[data-shopilot-app]");
    if (!app) return;
    app.inert = true;
    return () => {
      app.inert = false;
    };
  }, [open, phone]);

  // 滚轮、触摸滑动不往外冒：下面开着的对话框的滚动锁听的是 document
  useEffect(() => {
    const el = win.current;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("touchmove", stop, { passive: true });
    return () => {
      el.removeEventListener("wheel", stop);
      el.removeEventListener("touchmove", stop);
    };
  }, []);

  const send = useCallback(
    (q: string, files: AssistantAttachmentView[] = []) => {
      setHistory(false);
      // 「不带上这页」只管这一次：发出后恢复带上，免得之后每个问题都读不到页面
      setWithPage(true);
      void (async () => a.send(q, withPage ? await capturePageSettled() : null, files))();
    },
    [a, withPage],
  );
  const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  // 窗口位置：桌面上在按钮上方、右边对齐按钮；上方放不下 420px 高时贴底栏、靠右
  const vw = typeof window === "undefined" ? 1440 : window.innerWidth;
  const vh = typeof window === "undefined" ? 900 : window.innerHeight;
  const anchorTop = spot ? spot.top - 12 : floor - 12;
  const above = anchorTop - 16 >= 420;
  const right = spot && above ? Math.max(16, vw - (spot.left + LAUNCHER_SIZE)) : 24;
  const bottom = above ? vh - anchorTop : Math.max(12, vh - (floor || vh) + 12);
  const height = Math.min(HEIGHT, (above ? anchorTop : floor || vh) - 28);

  if (!available) return null;
  const pageName = title;
  return (
    <DismissableLayer.Branch asChild>
      <div data-assistant className="contents">
        <button
          ref={launcher}
          type="button"
          popover="manual"
          aria-label={open ? "收起助手" : "问助手"}
          title={open ? "收起助手" : "问助手：读这页、查数据"}
          aria-expanded={open}
          aria-controls="assistant-window"
          onClick={() => setOpen((v) => !v)}
          style={spot ? { left: spot.left, top: spot.top, pointerEvents: "auto" } : undefined}
          className={cn(
            "state-layer focus-ring fixed m-0 grid size-11 place-items-center overflow-visible rounded-full border-0 bg-primary p-0 text-primary-foreground shadow-float pointer-coarse:size-12",
            "transition-[opacity,scale,left,top,display,overlay] transition-discrete duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) starting:opacity-0 motion-safe:starting:scale-75 motion-reduce:transition-opacity",
            // grid 会盖掉浏览器给收起的 popover 的 display:none，走引导时按钮要真的不见
            "not-[:popover-open]:hidden not-[:popover-open]:opacity-0",
            "active:scale-95",
          )}
        >
          <SymbolLine className={cn("col-start-1 row-start-1 size-5 transition-[opacity,rotate,scale] duration-(--semantic-motion-duration-base)", open && "rotate-90 scale-60 opacity-0")} />
          <XIcon aria-hidden className={cn("col-start-1 row-start-1 size-5 transition-[opacity,rotate,scale] duration-(--semantic-motion-duration-base)", !open && "-rotate-90 scale-60 opacity-0")} />
        </button>
        <div
          ref={win}
          id="assistant-window"
          popover="manual"
          role="dialog"
          aria-modal={(open && phone) || undefined}
          aria-label="助手"
          onPointerDownCapture={() => {
            if (!win.current?.contains(document.activeElement)) setScopeKey((k) => k + 1);
          }}
          onFocusCapture={(e) => {
            if (!win.current?.contains(e.relatedTarget as Node | null)) setScopeKey((k) => k + 1);
          }}
          onDragEnter={(e) => {
            if (!carriesFiles(e)) return;
            e.preventDefault();
            drags.current += 1;
            setDragging(true);
          }}
          onDragOver={(e) => {
            if (!carriesFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(e) => {
            if (!carriesFiles(e)) return;
            drags.current -= 1;
            if (drags.current <= 0) {
              drags.current = 0;
              setDragging(false);
            }
          }}
          onDrop={(e) => {
            if (!carriesFiles(e)) return;
            e.preventDefault();
            drags.current = 0;
            setDragging(false);
            setHistory(false);
            a.attach([...e.dataTransfer.files]);
            input.current?.focus({ preventScroll: true });
          }}
          onKeyDown={(e) => {
            // 不看 defaultPrevented：下面开着的对话框收到同一次 Esc 时已经把它标成 prevented（见 overlay-lifecycle）
            if (e.key !== "Escape") return;
            e.preventDefault();
            if (history) setHistory(false);
            else setOpen(false);
          }}
          style={phone ? { pointerEvents: "auto" } : { right, bottom, height, width: `min(${WIDTH}px, calc(100vw - 32px))`, pointerEvents: "auto" }}
          className={cn(
            "fixed m-0 flex flex-col overflow-clip border-0 bg-popover p-0 text-popover-foreground",
            phone
              ? "inset-0 h-dvh w-full pt-[env(safe-area-inset-top)]"
              : "inset-auto origin-bottom-right rounded-(--semantic-radius-lg) shadow-float ring-1 ring-border",
            "transition-[opacity,scale,display,overlay] transition-discrete duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard)",
            // flex 会盖掉浏览器给收起的 popover 的 display:none，不写 hidden 时透明的窗口会挡住下面的点击
            "not-[:popover-open]:hidden not-[:popover-open]:opacity-0 motion-safe:not-[:popover-open]:scale-95 starting:open:opacity-0 motion-safe:starting:open:scale-95",
          )}
        >
          {open && <FocusScope.Root key={scopeKey} trapped={false} onMountAutoFocus={(e) => e.preventDefault()} onUnmountAutoFocus={(e) => e.preventDefault()} className="hidden" />}
          <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border ps-1.5 pe-1.5">
            <button
              type="button"
              aria-label={history ? "回到对话" : "历史对话"}
              aria-expanded={history}
              title={history ? "回到对话" : "历史对话"}
              onClick={() => setHistory((v) => !v)}
              className={cn("state-layer focus-ring grid size-9 place-items-center rounded-md text-muted-foreground pointer-coarse:size-11", history && "bg-muted text-foreground")}
            >
              <HistoryIcon aria-hidden className="size-4.5" />
            </button>
            <h2 className="flex min-w-0 flex-1 items-center gap-2 px-1 text-[0.9375rem] font-semibold">
              {!history && <SymbolLine className="size-5 shrink-0 text-primary" />}
              <span className="truncate">{history ? "历史对话" : (a.title ?? "助手")}</span>
            </h2>
            <button
              type="button"
              aria-label="新对话"
              title="新对话"
              disabled={a.busy}
              onClick={() => {
                a.newChat();
                setHistory(false);
                input.current?.focus();
              }}
              className="state-layer focus-ring grid size-9 place-items-center rounded-md text-muted-foreground disabled:opacity-40 pointer-coarse:size-11"
            >
              <SquarePenIcon aria-hidden className="size-4.5" />
            </button>
            <button type="button" aria-label="收起助手" title="收起（Esc）" onClick={() => setOpen(false)} className="state-layer focus-ring grid size-9 place-items-center rounded-md text-muted-foreground pointer-coarse:size-11">
              <ChevronDownIcon aria-hidden className="size-4.5" />
            </button>
          </header>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div inert={history || undefined} className="flex min-h-0 flex-1 flex-col">
              {a.loadingChat ? (
                <div className="flex flex-1 items-center justify-center text-[0.8125rem] text-muted-foreground">正在打开…</div>
              ) : a.messages.length ? (
                <Thread messages={a.messages} onAsk={(q) => send(q)} onRetry={send} onDecide={(m, id, d) => a.decide(m, id, d).catch((e: Error) => void toast.error(e.message))} onRate={(id, f) => a.rate(id, f).catch((e: Error) => toast.error(e.message))} />
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <Welcome path={pathname} onAsk={(q) => send(q)} />
                </div>
              )}
              <Composer
                ref={input}
                draftKey={a.draftKey}
                draft={a.draft}
                onDraft={a.setDraft}
                pageName={pageName}
                withPage={withPage}
                onWithPage={setWithPage}
                busy={a.busy}
                stopping={a.messages.some((m) => m.status === "stopping")}
                quota={a.quota}
                attachments={a.attachments}
                notice={a.notice}
                onAttach={a.attach}
                onRemoveAttachment={a.removeAttachment}
                onRetryAttachment={a.retryAttachment}
                onSend={(q, files) => {
                  send(q, files);
                  a.clearAttachments();
                }}
                onStop={a.stop}
              />
            </div>
            <div
              inert={!history || undefined}
              aria-hidden={!history || undefined}
              className={cn(
                "absolute inset-0 flex flex-col bg-popover transition-[opacity,translate] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) motion-reduce:transition-opacity",
                history ? "translate-x-0 opacity-100" : "pointer-events-none -translate-x-6 opacity-0",
              )}
            >
              {history && (
                <History
                  chats={a.chats}
                  current={a.chatId}
                  loading={a.chatsLoading}
                  error={a.chatsError}
                  onRetry={() => void a.refetchChats()}
                  onPick={(id) => {
                    setHistory(false);
                    a.openChat(id).catch(() => toast.error("这段对话没打开，再试一次。"));
                  }}
                  onDelete={(id) => a.removeChat(id).catch(() => void toast.error("没删掉，再试一次。"))}
                  onClearAll={() => a.clearAll().catch(() => void toast.error("没清空，再试一次。"))}
                />
              )}
            </div>
          </div>
          {dragging && (
            <div aria-hidden className="pointer-events-none absolute inset-1.5 z-20 grid place-items-center rounded-(--semantic-radius-lg) border-2 border-dashed border-primary bg-popover/92 motion-safe:animate-in motion-safe:fade-in-0">
              <div className="text-center">
                <p className="text-sm font-semibold">松开就附上</p>
                <p className="mt-1 text-xs text-muted-foreground">图片、表格、Word、PDF，一次最多 {ASSISTANT_ATTACH.maxCount} 个</p>
              </div>
            </div>
          )}
          <p role="status" className="sr-only">
            {a.busy ? "正在回答" : a.messages.at(-1)?.status === "done" ? "回答好了" : ""}
          </p>
        </div>
      </div>
    </DismissableLayer.Branch>
  );
}
