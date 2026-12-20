"use client";

// PAGE-TODAY（/today）：页头 → 待办三格与三句简报并排 → 店铺面板 → 我的指标 → AI 做了什么（REQ-DASH-004、API-DASH-008）。
// 只看今天与本月：打开页面时取一次，不轮询，切回标签页也不重取（FLOW-TODAY S1）。
import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { zhCN } from "date-fns/locale";
import {
  BookOpenCheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  ClockIcon,
  InboxIcon,
  ListTodoIcon,
  MessageCircleIcon,
  PackageSearchIcon,
  PencilLineIcon,
  StoreIcon,
  TargetIcon,
  TicketIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import type { Me } from "@/contracts/auth";
import type { TodayBriefLine, TodayResponse, TodayTodo, TodayTodoKey } from "@/contracts/today";
import { ErrorState, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { Facts } from "@/components/common/facts";
import { BLOCK_FRAME, Block, HueIcon } from "../dashboard/board-parts";
import { num } from "../dashboard/dashboard-lib";
import { AssessmentTargetsDialog } from "./targets-dialog";
import { MetricsPanel } from "./today-metrics";
import { AiPanel, QueuePanel, ShopsSection } from "./today-panels";
import { VocChangePanel } from "./today-voc";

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
  const facts = d ? <Facts items={[format(parseISO(d.date), "M 月 d 日 EEEE", { locale: zhCN }), ROLE_LABEL[d.role], d.scopeLabel, `${inTz(d.generatedAt, tz, "HH:mm")} 更新`]} /> : " ";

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
          {d.voc && <VocChangePanel voc={d.voc} />}
        </div>
      )}
      {canSetTargets && <AssessmentTargetsDialog open={targetsOpen} onOpenChange={setTargetsOpen} tz={tz} />}
    </PageScroll>
  );
}

const TODO_ICON: Record<TodayTodoKey, LucideIcon> = {
  my_waiting: MessageCircleIcon,
  my_drafts: PencilLineIcon,
  my_tickets: TicketIcon,
  unclaimed_overdue: InboxIcon,
  review_backlog: BookOpenCheckIcon,
  tickets_due: ClockIcon,
  shop_health: StoreIcon,
  unmapped_products: PackageSearchIcon,
  knowledge_backlog: BookOpenCheckIcon,
};

/**
 * 待办一格。面板够宽（三格并排）时上下排：名称、数字、说明；窄时一格一行：名称与说明在左，数字在右。
 * 整格是一个链接或按钮，名称行末的箭头说明点了会去别处（向右）还是就地展开（向下）。
 * 悬停与按下走状态层；展开着待处理队列的那一格垫当前模块的浅色，和箭头方向一起表示「开着」。
 */
const tileClass =
  "state-layer focus-ring grid h-full w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-md p-3 text-left aria-expanded:bg-(--nav-soft) @2xl:flex @2xl:flex-col @2xl:items-stretch @2xl:gap-1";

function TileBody({ todo, expanded }: { todo: TodayTodo; expanded?: boolean }) {
  const Arrow = expanded === undefined ? ChevronRightIcon : ChevronDownIcon;
  return (
    <>
      <span className="flex min-w-0 items-start gap-1.5 text-[13px] leading-6 font-medium text-muted-foreground">
        <HueIcon icon={TODO_ICON[todo.key]} hue="amber" className="mt-1" />
        <span className="min-w-0">{todo.label}</span>
        <Arrow className={cn("mt-1 size-4 shrink-0", expanded && "rotate-180")} aria-hidden />
      </span>
      <span className={cn("col-start-2 row-span-2 row-start-1 text-3xl leading-9 font-semibold tracking-tight tabular-nums", todo.count === 0 && "text-muted-foreground")}>{num(todo.count)}</span>
      <span className="col-start-1 text-xs leading-5 text-balance text-muted-foreground tabular-nums">{todo.detail}</span>
    </>
  );
}

/**
 * 待办三格：整格是链接；员工的「等我回复」就地展开待处理队列（FLOW-TODAY S3），它的链接放在队列右上角。
 * 和简报并排时两张面板等高，三格跟着面板长高，格间的细线通到底
 */
function TodosPanel({ todos, queue }: { todos: TodayTodo[]; queue: { open: boolean; toggle: () => void } | null }) {
  return (
    <Block icon={ListTodoIcon} hue="amber" title="待办" className="@container flex flex-col">
      <ul className="-mx-3 -mb-2 grid grow grid-cols-1 divide-y divide-border @2xl:-mx-4 @2xl:grid-cols-3 @2xl:divide-x @2xl:divide-y-0">
        {todos.map((t) => (
          <li key={t.key} className="py-1 @2xl:px-1 @2xl:py-0">
            {queue && t.key === "my_waiting" ? (
              <button type="button" className={tileClass} aria-expanded={queue.open} aria-controls={queue.open ? QUEUE_ID : undefined} onClick={queue.toggle}>
                <TileBody todo={t} expanded={queue.open} />
              </button>
            ) : (
              <Link href={t.href} className={tileClass}>
                <TileBody todo={t} />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Block>
  );
}

/** 简报一句：parts 依次拼接，strong 加粗，tone 标色（warning 带三角图标；字用加深的警告前景，图标留浅彩） */
function BriefText({ line }: { line: TodayBriefLine }) {
  return line.map((p, i) => {
    const tone = p.tone === "error" ? "text-destructive" : p.tone === "warning" ? "text-(--console-text-warning)" : undefined;
    const content = (
      <>
        {p.tone === "warning" && <TriangleAlertIcon className="me-0.5 inline size-3.5 align-[-0.125em] text-(--semantic-color-feedback-warning)" aria-hidden />}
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
    <Block icon={ClipboardListIcon} hue="amber" title="简报" className="flex flex-col">
      <ol className="flex list-decimal flex-col gap-2.5 ps-5 text-sm leading-6 marker:text-muted-foreground marker:tabular-nums">
        {lines.map((line, i) => (
          <li key={i} className="ps-1 text-pretty [overflow-wrap:anywhere]">
            <BriefText line={line} />
          </li>
        ))}
      </ol>
      {queue && (
        <div className="mt-auto pt-4">
          <Button variant="outline" size="sm" aria-expanded={queue.open} aria-controls={queue.open ? QUEUE_ID : undefined} onClick={queue.toggle}>
            <ChevronDownIcon className={cn(queue.open && "rotate-180")} />
            {queue.open ? "收起待处理队列" : queue.count ? `逐件看 ${queue.count} 条待处理队列` : "查看待处理队列"}
          </Button>
        </div>
      )}
    </Block>
  );
}

/** 加载态按真实版面占位（IA-006）：待办与简报、店铺面板、我的指标；待办三格和真实版面一样按面板宽度并排 */
function TodaySkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="今日看板加载中">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className={cn(BLOCK_FRAME, "@container flex flex-col gap-4")}>
          <Skeleton className="h-6 w-20" />
          <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 @2xl:h-24" />
            ))}
          </div>
        </div>
        <div className={cn(BLOCK_FRAME, "flex flex-col gap-3")}>
          <Skeleton className="h-6 w-20" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-4/5" />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="px-1 pt-4">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="mt-0.5 h-5 w-48 max-w-full" />
        </div>
        <div className={cn(BLOCK_FRAME, "flex flex-col gap-4")}>
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      </div>
      <div className={cn(BLOCK_FRAME, "flex flex-col gap-4")}>
        <Skeleton className="h-6 w-28" />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      </div>
    </div>
  );
}
