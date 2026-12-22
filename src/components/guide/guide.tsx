"use client";

// 新手指南（REQ-GUIDE-001）：员工、组长、管理员各有自己的清单，同一套界面。右下角的清单卡，可收成进度药丸；每项「带我去」跑聚光引导，可跳过；
// 全部完成后换成祝贺卡，点「好的」关闭，之后不再出现，可从帮助、账号菜单重新打开。
// 位置避开底栏和工作台输入框：卡片横向和输入框重叠时整体抬到输入框上方。
// 结构改自 Mimicset 的 onboarding-checklist 模板，配色、按钮用 Shopilot 现有组件。
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { GUIDE_TOUR_TASKS, type GuideState, type GuideTaskId, type GuideTaskStatus } from "@/contracts/guide";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GUIDE_COPY, GUIDE_TASK_LIST, tour, type GuideTask } from "./tasks";
import { TourLayer } from "./tour";
import { onTourEnd, startTour, useTour } from "./tour-store";
import { findTarget } from "./tour-target";
import { useGuide, useUpdateGuide } from "./use-guide";

const TITLE = "新手指南";
const tourId = (task: GuideTaskId) => `guide:${task}`;
const settled = (s: GuideTaskStatus) => s === "done" || s === "skipped";

/** 底栏与 [data-guide-avoid] 标出的区域（工作台输入框）之上的距离；横向不重叠的区域不用避开 */
function useSafeBottom(ref: React.RefObject<HTMLElement | null>) {
  const [bottom, setBottom] = useState(72);
  useLayoutEffect(() => {
    let frame = 0;
    const seen = new WeakSet<Element>();
    const measure = () => {
      frame = 0;
      const box = ref.current?.getBoundingClientRect();
      const vh = window.innerHeight;
      let top = vh;
      const dock = document.querySelector("nav.app-dock")?.getBoundingClientRect();
      if (dock?.height) top = Math.min(top, dock.top);
      for (const el of document.querySelectorAll("[data-guide-avoid]")) {
        if (!seen.has(el)) {
          seen.add(el);
          ro.observe(el);
        }
        const r = el.getBoundingClientRect();
        if (r.height && box && r.right > box.left && r.left < box.right) top = Math.min(top, r.top);
      }
      setBottom(Math.max(12, vh - top + 12));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const ro = new ResizeObserver(schedule);
    if (ref.current) ro.observe(ref.current);
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [ref]);
  return bottom;
}

export function GuideChecklist() {
  const guide = useGuide();
  const update = useUpdateGuide();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const away = !!useTour().tour;
  const box = useRef<HTMLDivElement>(null);
  const bottom = useSafeBottom(box);
  const [focusTo, setFocusTo] = useState<"pill" | "card" | null>(null);
  const data = guide.data;

  // 走完引导就算的项：引导走完（不是中途关掉）记到服务端
  const mutate = update.mutate;
  useEffect(
    () =>
      onTourEnd((tour, reason) => {
        if (reason !== "done") return;
        const id = (GUIDE_TOUR_TASKS as readonly string[]).find((t) => tourId(t as GuideTaskId) === tour.id);
        if (id) mutate({ toured: id as (typeof GUIDE_TOUR_TASKS)[number] });
      }),
    [mutate],
  );

  // 这次打开页面后由未完成变成完成的项：读屏播报一次，打勾动画由状态变化自然带出
  const prev = useRef<GuideState | undefined>(undefined);
  const [recent, setRecent] = useState<GuideTaskId | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = data;
    if (!before || !data) return;
    const ticked = data.tasks.find((t) => t.status === "done" && before.tasks.find((b) => b.id === t.id)?.status !== "done");
    if (ticked) setRecent(ticked.id);
  }, [data]);

  if (!data || data.view === "closed") return <TourLayer />;

  const showMe = (task: GuideTask) => {
    const plan = task.tour({ pathname, view: params.get("view"), has: (name) => !!findTarget(tour(name)) });
    if (plan.href) router.push(plan.href);
    startTour({ id: tourId(task.id), steps: plan.steps });
  };

  const available = data.tasks.filter((t) => t.status !== "blocked");
  const done = available.filter((t) => settled(t.status)).length;
  const recentTask = recent ? GUIDE_TASK_LIST.find((t) => t.id === recent) : undefined;

  return (
    <>
      <TourLayer />
      <div
        ref={box}
        data-guide
        inert={away || undefined}
        style={{ bottom, ["--guide-bottom" as string]: `${bottom}px` }}
        className={cn(
          "pointer-events-none fixed end-6 z-30 flex justify-end max-sm:inset-x-3",
          "transition-[opacity,translate] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard)",
          away && "opacity-0 motion-safe:translate-y-2",
        )}
      >
        {data.view === "collapsed" ? (
          <Pill
            done={done}
            total={available.length}
            autoFocus={focusTo === "pill"}
            onOpen={() => {
              setFocusTo("card");
              update.mutate({ view: "open" });
            }}
          />
        ) : (
          <Card
            data={data}
            autoFocus={focusTo === "card"}
            onMinimize={() => {
              setFocusTo("pill");
              update.mutate({ view: "collapsed" });
            }}
            onClose={(finished) => {
              update.mutate({ view: "closed" });
              if (!finished) toast("新手指南已关闭", { description: "想再看时，从「帮助」里打开。" });
            }}
            onShowMe={showMe}
            onSkip={(id) => update.mutate({ skip: id })}
          />
        )}
        <p role="status" className="sr-only">
          {recentTask && !away ? `${recentTask.title}，已完成。完成 ${done} / ${available.length}` : ""}
        </p>
      </div>
    </>
  );
}

function Pill({ done, total, autoFocus, onOpen }: { done: number; total: number; autoFocus: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-guide-view="pill"
      aria-expanded={false}
      autoFocus={autoFocus}
      onClick={onOpen}
      className={cn(
        "state-layer focus-ring pointer-events-auto flex h-10 items-center gap-2 rounded-full border border-border bg-popover ps-3 pe-4 text-[0.8125rem] font-medium text-popover-foreground shadow-float pointer-coarse:h-11",
        "origin-bottom-right transition-[opacity,scale] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) starting:opacity-0 motion-safe:starting:scale-90",
      )}
    >
      <ProgressRing done={done} total={total} />
      {TITLE}
      <span aria-hidden className="text-muted-foreground tabular-nums">
        · {done}/{total}
      </span>
      <span className="sr-only">，完成 {done} / {total}</span>
    </button>
  );
}

function Card({
  data,
  autoFocus,
  onMinimize,
  onClose,
  onShowMe,
  onSkip,
}: {
  data: GuideState;
  autoFocus: boolean;
  onMinimize: () => void;
  onClose: (finished: boolean) => void;
  onShowMe: (task: GuideTask) => void;
  onSkip: (id: GuideTaskId) => void;
}) {
  const titleId = useId();
  const doneButton = useRef<HTMLButtonElement>(null);
  const copy = GUIDE_COPY[data.role];
  const rows = data.tasks.flatMap(({ id, status }) => {
    const task = GUIDE_TASK_LIST.find((t) => t.id === id);
    return task ? [{ task, status }] : [];
  });
  const available = data.tasks.filter((t) => t.status !== "blocked");
  const done = available.filter((t) => settled(t.status)).length;
  const complete = data.completedAt !== null;

  // 展开的那项：点过的那项，否则第一项没做的；null 表示全部收起
  const [picked, setPicked] = useState<GuideTaskId | null | undefined>(undefined);
  const todos = data.tasks.filter((t) => t.status === "todo").map((t) => t.id);
  const openId = picked === null ? null : picked && todos.includes(picked) ? picked : (todos[0] ?? null);

  // 刚做完最后一项时先让勾画完，再换成祝贺卡；打开时已经完成的直接显示
  // 只有当场完成时把焦点交给「好的」；打开页面时已完成的不抢焦点
  const [finished, setFinished] = useState(complete);
  const focusOnFinish = useRef(false);
  const [listAgain, setListAgain] = useState(false);
  useEffect(() => {
    if (!complete || finished) return;
    const timer = setTimeout(() => {
      focusOnFinish.current = true;
      setFinished(true);
    }, 700);
    return () => clearTimeout(timer);
  }, [complete, finished]);
  useEffect(() => {
    if (!finished || !focusOnFinish.current) return;
    focusOnFinish.current = false;
    doneButton.current?.focus({ preventScroll: true });
  }, [finished]);

  if (finished && !listAgain) {
    return (
      <section
        data-guide-view="complete"
        aria-labelledby={titleId}
        className="pointer-events-auto grid w-[22.5rem] justify-items-start gap-1 rounded-(--semantic-radius-lg) border border-border bg-popover p-5 text-popover-foreground shadow-float transition-opacity duration-(--semantic-motion-duration-base) starting:opacity-0 max-sm:w-full"
      >
        <span aria-hidden className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground">
          <CheckIcon className="size-5" />
        </span>
        <h2 id={titleId} className="mt-3 text-[0.9375rem] leading-snug font-semibold">
          上手了
        </h2>
        <p className="text-[0.8125rem] leading-[1.5] text-pretty text-muted-foreground">{copy.finished}有不懂的随时从「帮助」里再打开新手指南。</p>
        <div className="mt-3 flex items-center gap-1 justify-self-end">
          <Button size="sm" variant="ghost" onClick={() => setListAgain(true)} className="text-muted-foreground">
            看清单
          </Button>
          <Button ref={doneButton} size="sm" onClick={() => onClose(true)}>
            好的
          </Button>
        </div>
      </section>
    );
  }

  const blocked = data.tasks.some((t) => t.status === "blocked");
  return (
    <section
      data-guide-view="list"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onMinimize();
      }}
      className={cn(
        "pointer-events-auto flex max-h-[min(36rem,calc(100dvh-var(--guide-bottom,4.5rem)-5rem))] w-[22.5rem] flex-col rounded-(--semantic-radius-lg) border border-border bg-popover text-popover-foreground shadow-float max-sm:max-h-[min(60dvh,calc(100dvh-var(--guide-bottom,4.5rem)-5rem))] max-sm:w-full",
        "origin-bottom-right transition-[opacity,scale] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) starting:opacity-0 motion-safe:starting:scale-96",
      )}
    >
      <header className="grid gap-3 ps-4 pe-2 pt-2.5">
        <div className="flex items-center gap-2">
          <h2 id={titleId} className="text-[0.9375rem] leading-snug font-semibold">
            {TITLE}
          </h2>
          <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
            {done} / {available.length}
          </span>
          <div className="ms-auto flex items-center">
            <Button autoFocus={autoFocus} variant="ghost" size="icon-sm" aria-label="收起" onClick={onMinimize} className="text-muted-foreground pointer-coarse:size-11">
              <ChevronDownIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="关闭新手指南" onClick={() => onClose(false)} className="text-muted-foreground pointer-coarse:size-11">
              <XIcon />
            </Button>
          </div>
        </div>
        <progress
          value={done}
          max={Math.max(1, available.length)}
          aria-labelledby={titleId}
          aria-valuetext={`完成 ${done} / ${available.length}`}
          className={cn(
            "me-2 block h-1 w-auto appearance-none overflow-clip rounded-full border-0 bg-muted",
            "[&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary motion-safe:[&::-webkit-progress-value]:transition-[inline-size] motion-safe:[&::-webkit-progress-value]:duration-(--semantic-motion-duration-slow)",
            "[&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary",
          )}
        />
        {blocked && <p className="-mt-1 text-xs text-muted-foreground">{copy.blockedNote}</p>}
      </header>
      <ol className="scroll-y min-h-0 overscroll-contain p-2 pt-2.5">
        {rows.map(({ task, status }) => (
          <TaskRow
            key={task.id}
            task={task}
            status={status}
            blockedText={copy.blocked}
            open={openId === task.id}
            onToggle={() => setPicked(openId === task.id ? null : task.id)}
            onShowMe={() => onShowMe(task)}
            onSkip={() => onSkip(task.id)}
          />
        ))}
      </ol>
    </section>
  );
}

function TaskRow({ task, status, blockedText, open, onToggle, onShowMe, onSkip }: { task: GuideTask; status: GuideTaskStatus; blockedText: string; open: boolean; onToggle: () => void; onShowMe: () => void; onSkip: () => void }) {
  const bodyId = useId();
  const todo = status === "todo";
  const label = status === "done" ? "已完成" : status === "skipped" ? "已跳过" : blockedText;
  return (
    <li data-guide-task={task.id} data-guide-state={status} className="relative">
      {/* 放在按钮外面：完成后还是同一个元素，勾才画得出来 */}
      <TaskMark status={status} className="pointer-events-none absolute start-2.5 top-3 pointer-coarse:top-3.5" />
      {todo ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="state-layer focus-ring flex min-h-11 w-full items-center gap-2 rounded-(--semantic-radius-md) ps-10 pe-2.5 text-start text-sm font-medium pointer-coarse:min-h-12"
        >
          <span className="min-w-0 flex-1 py-2.5 text-pretty">{task.title}</span>
          <ChevronDownIcon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground duration-(--semantic-motion-duration-base) motion-safe:transition-transform", open && "rotate-180")} />
        </button>
      ) : (
        <p className={cn("flex min-h-11 flex-wrap items-center gap-x-2 ps-10 pe-2.5 text-sm text-muted-foreground pointer-coarse:min-h-12", status === "done" && "line-through decoration-muted-foreground/50")}>
          <span className="min-w-0 py-2.5 text-pretty">
            {task.title}
            {status !== "blocked" && <span className="sr-only">，{label}</span>}
          </span>
          {status === "blocked" && <span className="-mt-2 basis-full pb-2 text-xs no-underline">{blockedText}</span>}
        </p>
      )}
      {/* 按高度收起；收起时不进 Tab 顺序和朗读顺序 */}
      <div
        id={bodyId}
        inert={!open || undefined}
        className={cn(
          "grid duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) motion-safe:transition-[grid-template-rows,opacity] motion-reduce:transition-opacity",
          open && todo ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="grid gap-3 ps-10 pe-3 pb-3">
            <p className="-mt-1 text-[0.8125rem] leading-[1.5] text-pretty text-muted-foreground">{task.body}</p>
            <p className="-mt-2 text-[0.8125rem] leading-[1.5] text-pretty text-muted-foreground">{task.doneWhen}</p>
            <div className="flex items-center gap-1">
              <Button size="sm" onClick={onShowMe} className="pointer-coarse:h-10">
                带我去
              </Button>
              <Button size="sm" variant="ghost" onClick={onSkip} className="text-muted-foreground pointer-coarse:h-10">
                跳过
              </Button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

const tick = "fill-none [stroke-dasharray:1] [stroke-linecap:round] [stroke-linejoin:round]";

/** 一项的圆标：空心圈；跳过是虚线圈；等店铺是点线圈；完成是实心圈、勾自己画出来，减弱动态时改为淡入 */
function TaskMark({ status, className }: { status: GuideTaskStatus; className?: string }) {
  const done = status === "done";
  return (
    <svg aria-hidden viewBox="0 0 20 20" className={cn("size-5 shrink-0 overflow-visible", className)}>
      <circle
        cx="10"
        cy="10"
        r="9.25"
        className={cn(
          "fill-none stroke-muted-foreground/45 [stroke-width:1.5] transition-[stroke] duration-(--semantic-motion-duration-base)",
          status === "skipped" && "[stroke-dasharray:2.2_2.6]",
          status === "blocked" && "[stroke-dasharray:0.6_2.4] [stroke-linecap:round]",
          done && "stroke-primary",
        )}
      />
      <circle
        cx="10"
        cy="10"
        r="10"
        className={cn("origin-center fill-primary transition-[opacity,scale] duration-(--semantic-motion-duration-base) [transform-box:fill-box]", done ? "opacity-100" : "opacity-0 motion-safe:scale-50")}
      />
      <path
        d="M6 10.4l2.7 2.7L14 7.8"
        pathLength={1}
        className={cn(
          tick,
          "stroke-primary-foreground [stroke-width:1.75]",
          "motion-safe:transition-[stroke-dashoffset] motion-safe:duration-(--semantic-motion-duration-slow) motion-reduce:transition-opacity motion-reduce:duration-(--semantic-motion-duration-base)",
          done ? "[stroke-dashoffset:0] motion-safe:delay-100" : "[stroke-dashoffset:1] motion-reduce:opacity-0",
        )}
      />
    </svg>
  );
}

/** 药丸里的进度环 */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const share = total ? done / total : 0;
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 -rotate-90">
      <circle cx="8" cy="8" r="6.5" className="fill-none stroke-muted-foreground/40 [stroke-width:2]" />
      <circle
        cx="8"
        cy="8"
        r="6.5"
        pathLength={1}
        style={{ strokeDashoffset: 1 - share }}
        className={cn("fill-none stroke-primary [stroke-dasharray:1] [stroke-width:2] motion-safe:transition-[stroke-dashoffset] motion-safe:duration-(--semantic-motion-duration-slow)", share === 0 && "opacity-0")}
      />
    </svg>
  );
}
