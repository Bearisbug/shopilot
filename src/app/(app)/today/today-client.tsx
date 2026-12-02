"use client";

// PAGE-TODAY（/today）：页头 → 待办三格与三句简报并排 → 店铺卡 → 我的指标 → AI 做了什么（REQ-DASH-004、API-DASH-008）。
// 只看今天与本月：打开页面时取一次，不轮询，切回标签页也不重取（FLOW-TODAY S1）。
import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { zhCN } from "date-fns/locale";
import { ChevronDownIcon, TargetIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import type { Me } from "@/contracts/auth";
import type { TodayBriefLine, TodayResponse, TodayTodo } from "@/contracts/today";
import { ErrorState, PageHeader, PageScroll, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { AssessmentTargetsDialog } from "./targets-dialog";
import { MetricsPanel } from "./today-metrics";
import { AiPanel, QueuePanel, ShopsSection } from "./today-panels";

const QUEUE_ID = "today-queue";

function greeting(hour: number) {
  if (hour >= 5 && hour < 12) return "早上好";
  if (hour >= 12 && hour < 18) return "下午好";
  return "晚上好";
}

export function TodayClient({ me }: { me: Me }) {
  const today = useQuery({ queryKey: ["today"], queryFn: () => api.get<TodayResponse>("/api/v1/today"), refetchOnWindowFocus: false });
  const [queueOpen, setQueueOpen] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const d = today.data;
  const tz = me.active.timezone;
  const canSetTargets = me.active.permissions.includes("assessment.manage");
  const title = `${greeting(Number(inTz(new Date(), tz, "H")))}，${me.user.name}`;
  const facts = d ? `${format(parseISO(d.date), "M 月 d 日 EEEE", { locale: zhCN })} · ${ROLE_LABEL[d.role]} · ${d.scopeLabel} · ${inTz(d.generatedAt, tz, "HH:mm")} 更新` : " ";

  return (
    <PageScroll>
      <PageHeader title={title} facts={facts}>
        {canSetTargets && (
          <Button variant="outline" onClick={() => setTargetsOpen(true)}>
            <TargetIcon />
            考核目标线
          </Button>
        )}
      </PageHeader>
      {today.isError && !d ? (
        <Panel>
          <ErrorState error={today.error} onRetry={() => today.refetch()} />
        </Panel>
      ) : !d ? (
        <TodaySkeleton />
      ) : (
        <div className={cn("flex flex-col gap-4", today.isFetching && "opacity-70")} aria-busy={today.isFetching}>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <TodosPanel todos={d.todos} queue={d.pendingQueue ? { open: queueOpen, toggle: () => setQueueOpen((o) => !o) } : null} />
            <BriefPanel lines={d.briefing} queue={d.pendingQueue ? { open: queueOpen, count: d.pendingQueue.length, toggle: () => setQueueOpen((o) => !o) } : null} />
          </div>
          {d.pendingQueue && queueOpen && <QueuePanel id={QUEUE_ID} items={d.pendingQueue} generatedAt={d.generatedAt} wbHref={d.todos.find((t) => t.key === "my_waiting")?.href} />}
          <ShopsSection d={d} canConnect={me.active.permissions.includes("shops.manage")} />
          <MetricsPanel key={d.role} d={d} />
          <AiPanel d={d} tz={tz} />
        </div>
      )}
      {canSetTargets && <AssessmentTargetsDialog open={targetsOpen} onOpenChange={setTargetsOpen} tz={tz} />}
    </PageScroll>
  );
}

const tileClass = "state-layer focus-ring flex h-full w-full flex-col gap-1 rounded-md bg-muted p-4 text-left";

function TileBody({ todo, chevron }: { todo: TodayTodo; chevron?: boolean }) {
  return (
    <>
      <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        {todo.label}
        {chevron !== undefined && <ChevronDownIcon className={cn("size-4 shrink-0 transition-transform duration-(--semantic-motion-duration-fast)", chevron && "rotate-180")} aria-hidden />}
      </span>
      <span className="text-[1.875rem] leading-tight font-semibold tracking-tight tabular-nums">{num(todo.count)}</span>
      <span className="text-xs text-muted-foreground">{todo.detail}</span>
    </>
  );
}

/** 待办三格：整格是链接；员工的「等我回复」就地展开待处理队列（FLOW-TODAY S3），它的链接放在队列右上角 */
function TodosPanel({ todos, queue }: { todos: TodayTodo[]; queue: { open: boolean; toggle: () => void } | null }) {
  return (
    <Panel>
      <PanelHeader title="待办" />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {todos.map((t) => (
          <li key={t.key}>
            {queue && t.key === "my_waiting" ? (
              <button type="button" className={tileClass} aria-expanded={queue.open} aria-controls={queue.open ? QUEUE_ID : undefined} onClick={queue.toggle}>
                <TileBody todo={t} chevron={queue.open} />
              </button>
            ) : (
              <Link href={t.href} className={tileClass}>
                <TileBody todo={t} />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** 简报一句：parts 依次拼接，strong 加粗，tone 标色（warning 带三角图标） */
function BriefText({ line }: { line: TodayBriefLine }) {
  return line.map((p, i) => {
    const tone = p.tone === "error" ? "text-destructive" : p.tone === "warning" ? "text-(--semantic-color-feedback-warning)" : undefined;
    const content = (
      <>
        {p.tone === "warning" && <TriangleAlertIcon className="mr-0.5 inline size-3.5 align-[-0.125em]" aria-hidden />}
        {p.text}
      </>
    );
    if (p.strong) return <strong key={i} className={cn("font-semibold", tone)}>{content}</strong>;
    if (tone) return <span key={i} className={tone}>{content}</span>;
    return <Fragment key={i}>{p.text}</Fragment>;
  });
}

function BriefPanel({ lines, queue }: { lines: TodayBriefLine[]; queue: { open: boolean; count: number; toggle: () => void } | null }) {
  return (
    <Panel className="flex flex-col">
      <PanelHeader title="简报" />
      <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm marker:text-muted-foreground">
        {lines.map((line, i) => (
          <li key={i} className="pl-1">
            <BriefText line={line} />
          </li>
        ))}
      </ol>
      {queue && (
        <div className="mt-auto pt-4">
          <Button variant="outline" size="sm" aria-expanded={queue.open} aria-controls={queue.open ? QUEUE_ID : undefined} onClick={queue.toggle}>
            <ChevronDownIcon className={cn("transition-transform duration-(--semantic-motion-duration-fast)", queue.open && "rotate-180")} />
            {queue.open ? "收起待处理队列" : queue.count ? `逐件看 ${queue.count} 条待处理队列` : "查看待处理队列"}
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** 加载态按真实版面占位（IA-006） */
function TodaySkeleton() {
  const bar = "animate-none bg-muted motion-safe:animate-pulse";
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="今日看板加载中">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel as="div" className="flex flex-col gap-4">
          <Skeleton className={cn(bar, "h-6 w-20")} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className={cn(bar, "h-28")} />
            ))}
          </div>
        </Panel>
        <Panel as="div" className="flex flex-col gap-3">
          <Skeleton className={cn(bar, "h-6 w-20")} />
          <Skeleton className={cn(bar, "h-5 w-full")} />
          <Skeleton className={cn(bar, "h-5 w-full")} />
          <Skeleton className={cn(bar, "h-5 w-4/5")} />
        </Panel>
      </div>
      <Skeleton className={cn(bar, "mt-2 h-6 w-24")} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {[0, 1].map((i) => (
          <Panel as="div" key={i} className="flex flex-col gap-4">
            <Skeleton className={cn(bar, "h-6 w-2/5")} />
            <Skeleton className={cn(bar, "h-28 w-full")} />
          </Panel>
        ))}
      </div>
      <Panel as="div" className="flex flex-col gap-4">
        <Skeleton className={cn(bar, "h-6 w-28")} />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className={cn(bar, "h-20")} />
          ))}
        </div>
      </Panel>
    </div>
  );
}
