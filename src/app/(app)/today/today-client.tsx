"use client";

// PAGE-TODAY（/today）：页头 → 待办一排 → 主块与简报并排（员工是待处理队列，组长是团队现在，管理员是 AI 成效）→ 各角色其余的块（REQ-DASH-004、API-DASH-008）。
// 只看今天与本月：打开页面时取一次，不轮询，切回标签页也不重取（FLOW-TODAY S1）。
import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { zhCN } from "date-fns/locale";
import { AudioLinesIcon, BookOpenCheckIcon, ClipboardCheckIcon, ClockIcon, GaugeIcon, InboxIcon, MessageCircleIcon, PackageSearchIcon, PencilLineIcon, StoreIcon, TargetIcon, TicketIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";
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
import { PeopleNowPanel, QualityPanel } from "./today-team";
import { VocChangePanel } from "./today-voc";

const MAIN_SIDE = "grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]";
// 质检或买家之声没有数时只剩一块，占满整行
const HALVES = "grid grid-cols-1 items-start gap-4 has-[>:nth-child(2)]:xl:grid-cols-2";

function greeting(hour: number) {
  if (hour >= 5 && hour < 12) return "早上好";
  if (hour >= 12 && hour < 18) return "下午好";
  return "晚上好";
}

export function TodayClient({ me }: { me: Me }) {
  const today = useQuery({ queryKey: ["today"], queryFn: () => api.get<TodayResponse>("/api/v1/today"), refetchOnWindowFocus: false });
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
          <TodosPanel todos={d.todos} />
          <div className={MAIN_SIDE}>
            {d.pendingQueue ? <QueuePanel items={d.pendingQueue} generatedAt={d.generatedAt} wbHref="/wb?view=mine" /> : d.people ? <PeopleNowPanel people={d.people} /> : <AiPanel d={d} tz={tz} />}
            <BriefPanel lines={d.briefing} />
          </div>
          {d.role === "agent" ? (
            <>
              <MetricsPanel key={d.role} d={d} />
              <div className={HALVES}>
                {d.quality && <QualityPanel q={d.quality} />}
                <AiPanel d={d} tz={tz} />
              </div>
              <ShopsSection d={d} canConnect={false} />
            </>
          ) : (
            <>
              <ShopsSection d={d} canConnect={me.active.permissions.includes("shops.manage")} />
              <div className={HALVES}>
                {d.quality && <QualityPanel q={d.quality} />}
                {d.voc && <VocChangePanel voc={d.voc} />}
              </div>
              <MetricsPanel key={d.role} d={d} />
              {d.role === "lead" && <AiPanel d={d} tz={tz} />}
            </>
          )}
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
  my_confirm: BookOpenCheckIcon,
  unclaimed_overdue: InboxIcon,
  review_backlog: BookOpenCheckIcon,
  tickets_due: ClockIcon,
  quality_review: ClipboardCheckIcon,
  voc_unclaimed: AudioLinesIcon,
  shop_health: StoreIcon,
  platform_below: GaugeIcon,
  unmapped_products: PackageSearchIcon,
  knowledge_backlog: BookOpenCheckIcon,
};

/** 待办一格，整格是链接。面板够宽时上下排：名称、数字、说明；窄时一格一行：名称与说明在左，数字在右。悬停与按下走状态层 */
const tileClass =
  "state-layer focus-ring grid h-full w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-md p-3 text-left @3xl:flex @3xl:flex-col @3xl:items-stretch @3xl:gap-1";

/** 待办：员工、管理员四格，组长五格，一排排满，格间一条细线 */
function TodosPanel({ todos }: { todos: TodayTodo[] }) {
  return (
    <Block title="待办" className="@container">
      <ul
        className="-mx-3 -mb-2 grid grid-cols-1 divide-y divide-border @3xl:-mx-4 @3xl:grid-cols-[repeat(var(--cols),minmax(0,1fr))] @3xl:divide-x @3xl:divide-y-0"
        style={{ "--cols": todos.length } as React.CSSProperties}
      >
        {todos.map((todo) => (
          <li key={todo.key} className="py-1 @3xl:px-1 @3xl:py-0">
            <Link href={todo.href} className={tileClass}>
              <span className="flex min-w-0 items-start gap-1.5 text-[13px] leading-6 font-medium text-muted-foreground">
                <HueIcon icon={TODO_ICON[todo.key]} hue="amber" className="mt-1" />
                <span className="min-w-0">{todo.label}</span>
              </span>
              <span className={cn("col-start-2 row-span-2 row-start-1 text-3xl leading-9 font-semibold tracking-tight tabular-nums", todo.count === 0 && "text-muted-foreground")}>{num(todo.count)}</span>
              <span className="col-start-1 text-xs leading-5 text-pretty text-muted-foreground tabular-nums">{todo.detail}</span>
            </Link>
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

function BriefPanel({ lines }: { lines: TodayBriefLine[] }) {
  return (
    <Block title="简报">
      <ol className="flex list-decimal flex-col gap-2.5 ps-5 text-sm leading-6 marker:text-muted-foreground marker:tabular-nums">
        {lines.map((line, i) => (
          <li key={i} className="ps-1 text-pretty [overflow-wrap:anywhere]">
            <BriefText line={line} />
          </li>
        ))}
      </ol>
    </Block>
  );
}

/** 加载态按真实版面占位（IA-006）：待办一排、主块与简报并排、下面一块 */
function TodaySkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="今日看板加载中">
      <div className={cn(BLOCK_FRAME, "@container flex flex-col gap-4")}>
        <Skeleton className="h-6 w-20" />
        <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 @3xl:h-24" />
          ))}
        </div>
      </div>
      <div className={MAIN_SIDE}>
        {[0, 1].map((i) => (
          <div key={i} className={cn(BLOCK_FRAME, "flex flex-col gap-3")}>
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-4/5" />
          </div>
        ))}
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
