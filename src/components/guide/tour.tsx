"use client";

// 「带我去」的聚光引导层：页面压暗，目标处留一个圆角洞并随目标滑动，旁边一张说明卡。
// 放在浏览器顶层（popover="manual"），不被应用里的 z-index 盖住。只挂一次（新手指南里）。
// 改自 Mimicset onboarding-kit 的 tour：目标等不到且这一步写了 missing 时，居中说明原因并结束，不静默跳过。
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { TipCard, useSize, type CardSpot } from "./tour-card";
import { place } from "./tour-place";
import { endTour, markShown, nextStep, prevStep, skipMissingStep, useTour } from "./tour-store";
import { findTarget, useTarget, useViewport, type Rect } from "./tour-target";
import type { Tour, TourStep } from "./tour-types";

type Shown = { tour: Tour; step: TourStep; index: number; total: number; run: number };
type Hole = Rect & { radius: number };

/** 窄于这个宽度，说明卡横跨屏幕，只放目标上方或下方，放不下就贴边 */
const DOCK_BELOW = 640;
const PAD = 6;
const RADIUS = 10;

export function TourLayer() {
  const live = useTour();
  const layer = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // 画在屏上的一步：进行中的那步；引导结束后淡出期间保留最后一步
  const [shown, setShown] = useState<Shown | null>(null);
  if (live.tour && live.step && (shown?.step !== live.step || shown.run !== live.run || shown.tour !== live.tour)) {
    setShown({ tour: live.tour, step: live.step, index: live.index, total: live.total, run: live.run });
  }
  const active = !!live.tour;
  const step = shown?.step;

  const { element, rect, status } = useTarget(active ? step?.target : undefined, { scroll: true, wait: step?.wait });
  const viewport = useViewport();
  const [cardSize, cardRef] = useSize<HTMLDivElement>();
  // 空状态出现 600ms 后仍在、目标仍没来，才算「不会来了」：刚跳页时上一个分组的空状态可能还没换掉
  const empty = useTarget(active && status === "searching" ? step?.emptyWhen : undefined);
  const [emptyFor, setEmptyFor] = useState<string | null>(null);
  const emptyKey = `${shown?.run}:${shown?.index}`;
  useEffect(() => {
    if (empty.status !== "found" || !step?.emptyWhen) return;
    const { emptyWhen, target } = step;
    const timer = setTimeout(() => {
      if (findTarget(emptyWhen) && !findTarget(target)) setEmptyFor(emptyKey);
    }, 600);
    return () => clearTimeout(timer);
  }, [empty.status, step, emptyKey]);
  const missing = active && !!step?.missing && (status === "missing" || (status === "searching" && emptyFor === emptyKey));

  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    if (active && !el.matches(":popover-open")) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      el.showPopover();
    }
    if (!active && el.matches(":popover-open")) {
      // 点目标结束的，焦点已经在页面上（如刚打开的菜单），抢回来会把它关掉；焦点还在说明卡上才还回去
      const at = document.activeElement;
      const onPage = !!at && at !== document.body && !el.contains(at);
      el.hidePopover();
      const previous = returnFocus.current;
      returnFocus.current = null;
      if (previous?.isConnected && !onPage) previous.focus({ preventScroll: true });
      const timer = setTimeout(() => setShown(null), 320);
      return () => clearTimeout(timer);
    }
  }, [active]);

  // 目标等不到：写了 missing 的居中说明，没写的跳过
  useEffect(() => {
    if (active && status === "missing" && !step?.missing) skipMissingStep();
  }, [active, status, step, shown?.run, shown?.index]);

  useEffect(() => {
    if (active && status === "found") markShown();
  }, [active, status]);

  // 找下一个目标、滚过去期间，洞留在原处
  const [hole, setHole] = useState<Hole | null>(null);
  const center = { x: viewport.width / 2, y: viewport.height / 2, width: 0, height: 0, radius: 0 };
  const nextHole: Hole | null = !step
    ? null
    : missing
      ? center
      : rect
        ? (() => {
            const own = element ? parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0 : 0;
            const width = rect.width + PAD * 2;
            const height = rect.height + PAD * 2;
            return { x: rect.x - PAD, y: rect.y - PAD, width, height, radius: Math.min(own ? own + PAD : RADIUS, width / 2, height / 2) };
          })()
        : hole;
  if (nextHole && (!hole || nextHole.x !== hole.x || nextHole.y !== hole.y || nextHole.width !== hole.width || nextHole.height !== hole.height || nextHole.radius !== hole.radius)) {
    setHole(nextHole);
  }

  const ready = !!step && (status === "found" || missing) && cardSize.width > 0;
  const narrow = viewport.width < DOCK_BELOW;
  const [lastSpot, setLastSpot] = useState<CardSpot>({ center: true });
  const spot: CardSpot = (() => {
    if (missing) return { center: true };
    if (!ready || !hole) return lastSpot;
    if (!narrow) return place(hole, cardSize, step.side ?? "bottom", viewport, { gap: 12 });
    const beside = place(hole, cardSize, step.side === "top" ? "top" : "bottom", viewport, { gap: 12 });
    if (beside.fits && (beside.side === "top" || beside.side === "bottom")) return beside;
    return { dock: hole.y + hole.height / 2 > viewport.height / 2 ? "top" : "bottom" };
  })();
  if (ready && JSON.stringify(spot) !== JSON.stringify(lastSpot)) setLastSpot(spot);

  const [settled, setSettled] = useState(-1);
  useEffect(() => {
    if (!shown || !ready || settled === shown.run) return;
    const frame = requestAnimationFrame(() => setSettled(shown.run));
    return () => cancelAnimationFrame(frame);
  }, [ready, shown, settled]);

  useEffect(() => {
    if (active && ready) card.current?.focus({ preventScroll: true });
  }, [active, ready, shown?.index, shown?.run]);

  // 等点击的一步：点到目标后往下走（点击先交给页面处理）
  const clickStep = step?.advance === "click" && !missing;
  useEffect(() => {
    if (!active || !clickStep || !element || !step) return;
    const onClick = (e: MouseEvent) => {
      // 列表在引导开始后换了分组时，目标已是新渲染的元素：点击时按选择器重新找
      const current = findTarget(step.target) ?? element;
      if (e.target instanceof Node && current.contains(e.target)) setTimeout(nextStep, 0);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [active, clickStep, element, step]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable=true]")) return;
      if (e.key === "Escape") endTour("skipped");
      else if (e.key === "ArrowRight" && !missing) nextStep();
      else if (e.key === "ArrowLeft" && !missing) prevStep();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, missing]);

  const last = !!shown && shown.index === shown.total - 1;
  // 「1 / 2」只数目标在页面上的步：被跳过的不计
  const counted = shown ? shown.tour.steps.filter((s) => s === shown.step || findTarget(s.target)) : [];
  const at = shown ? counted.indexOf(shown.step) : -1;
  const h = hole ?? center;
  const shade: React.CSSProperties = { boxShadow: "0 0 0 1px var(--gd-edge), 0 0 0 200vmax color-mix(in srgb, var(--semantic-color-surface-inverse) var(--gd-dim), transparent)" };
  // 洞四周四块接住压暗处的点击；这一步不等点击时，第五块盖住洞本身
  const panes: React.CSSProperties[] = [
    { left: 0, top: 0, right: 0, height: Math.max(0, h.y) },
    { left: 0, top: h.y + h.height, right: 0, bottom: 0 },
    { left: 0, top: h.y, width: Math.max(0, h.x), height: h.height },
    { left: h.x + h.width, top: h.y, right: 0, height: h.height },
    ...(clickStep ? [] : [{ left: h.x, top: h.y, width: h.width, height: h.height }]),
  ];

  return (
    <div
      ref={layer}
      popover="manual"
      data-guide-tour={shown?.tour.id}
      data-guide-step={shown?.step.id}
      className={cn(
        "pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none overflow-visible border-0 bg-transparent p-0 text-foreground",
        "transition-[opacity,display,overlay] transition-discrete duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) open:opacity-100 starting:open:opacity-0 not-open:opacity-0",
      )}
    >
      {shown && step && (
        <>
          <div
            aria-hidden
            className="absolute top-0 left-0 [--gd-dim:32%] [--gd-edge:transparent] motion-safe:transition-[translate,width,height,border-radius] motion-safe:duration-(--semantic-motion-duration-slow) motion-safe:ease-(--semantic-motion-easing-standard) dark:[--gd-dim:52%] dark:[--gd-edge:color-mix(in_srgb,var(--foreground)_24%,transparent)]"
            style={{ ...shade, translate: `${h.x}px ${h.y}px`, width: h.width, height: h.height, borderRadius: h.radius }}
          />
          {panes.map((style, i) => (
            <div key={i} aria-hidden className="pointer-events-auto absolute" style={style} />
          ))}
          <TipCard
            ref={(el) => {
              card.current = el;
              return cardRef(el);
            }}
            className={cn("pointer-events-auto", narrow && "w-[calc(100vw-1.5rem)]")}
            spot={spot}
            glide={settled === shown.run}
            concealed={!ready}
            contentKey={`${shown.run}:${shown.index}:${missing}`}
            title={missing ? "这里暂时没有可以练手的" : step.title}
            body={missing ? step.missing : step.body}
            counter={!missing && at >= 0 && counted.length > 1 ? `${at + 1} / ${counted.length}` : undefined}
            onClose={() => endTour("skipped")}
            actions={
              missing ? (
                <Button size="sm" onClick={() => endTour("skipped")}>
                  知道了
                </Button>
              ) : (
                <>
                  {shown.index > 0 && (
                    <Button size="sm" variant="ghost" onClick={prevStep}>
                      上一步
                    </Button>
                  )}
                  <Button size="sm" variant={clickStep ? "ghost" : "default"} onClick={nextStep}>
                    {step.nextLabel ?? (last ? "知道了" : "下一步")}
                  </Button>
                </>
              )
            }
          />
        </>
      )}
    </div>
  );
}
