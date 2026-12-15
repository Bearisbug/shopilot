"use client";

// 「概览」页签（FLOW-QUALITY、REQ-OPS-001）：事实正确率、待复核、平台规则确认违规、没有依据四个数，按人（按姓名排、不排名）与按天两块。
// 正确率 = 答对 /（答对 + 答错）；没复核、没初判、没有依据的样本不算合格，不进正确率；还没有可算的样本时显示「—」。
// 按人那块有七列：面板够宽时是表格，窄了改成每人一块、六个数各带列名，不用横向滚。
// 表格行多时只在自己的包裹层里纵向滚，列头吸顶、第一列吸左（RESP-033）。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { zhCN } from "date-fns/locale";
import { CalendarIcon, CircleCheckIcon, CircleHelpIcon, ClipboardListIcon, TriangleAlertIcon, UsersIcon } from "lucide-react";
import { useId } from "react";
import type { QualityMemberRow, QualityOverview } from "@/contracts/quality";
import { EmptyState, ErrorState } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { DaysToggle, SURFACE, SectionHeader, StatStrip, StatStripSkeleton, pct, skeletonBar, useQualityParams } from "./quality-parts";

const dayText = (day: string) => format(parseISO(day), "M 月 d 日 EEE", { locale: zhCN });

const STATS = "sm:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(4,minmax(0,1fr))]";
const TABLES = "grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]";
const PANEL = "grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:p-5";

export function OverviewTab() {
  const { days, update } = useQualityParams();
  const q = useQuery({
    queryKey: ["quality", "overview", days],
    queryFn: () => api.get<QualityOverview>(`/api/v1/quality/overview?days=${days}`),
    placeholderData: keepPreviousData,
  });
  const d = q.data;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="flex min-w-0 flex-1 basis-64 flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {d && <span className="text-foreground">{d.scopeLabel}</span>}
          {d && (
            <span className="text-foreground tabular-nums">
              {d.from} 至 {d.to}
            </span>
          )}
          <span>没复核、没初判、没有依据的样本不算合格，不进正确率</span>
        </p>
        <DaysToggle days={days} onChange={(n) => update({ days: n === 7 ? null : String(n) })} />
      </div>

      {q.isError && !d ? (
        <div className={cn(SURFACE, "p-4 md:p-5")}>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </div>
      ) : !d ? (
        <OverviewSkeleton />
      ) : (
        // 换时间范围时旧数字留在原位、压淡，新数据到了直接换；后台刷新不动透明度
        <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", q.isPlaceholderData && "opacity-60")} aria-busy={q.isPlaceholderData}>
          <StatStrip
            label="质检概览"
            className={STATS}
            items={[
              {
                label: "事实正确率",
                icon: CircleCheckIcon,
                hue: "green",
                value: d.correctRate === null ? "—" : pct(d.correctRate),
                note: d.correctRate === null ? "还没有复核过有依据的样本" : `答对 ${d.totals.correct} / 有依据 ${d.totals.correct + d.totals.incorrect} 段`,
              },
              {
                label: "待复核",
                icon: ClipboardListIcon,
                hue: "orange",
                value: d.totals.pending,
                tone: d.totals.pending > 0 ? "warn" : undefined,
                note: `其中 AI 初判不合格 ${d.totals.pendingAiFail}、未检 ${d.totals.pendingUnchecked}`,
              },
              {
                label: "平台规则确认违规",
                icon: TriangleAlertIcon,
                hue: "red",
                value: d.totals.ruleConfirmed,
                tone: d.totals.ruleConfirmed > 0 ? "error" : undefined,
                note: `命中 ${d.totals.ruleHitSamples} 段，误判 ${d.totals.ruleDismissed}`,
              },
              { label: "没有依据", icon: CircleHelpIcon, value: d.totals.noBasis, note: "复核判不了的段，不进正确率" },
            ]}
          />

          {d.totals.sampled === 0 ? (
            <div className={SURFACE}>
              <EmptyState icon={ClipboardListIcon} title="这段时间没有抽到会话" description={`每人每天抽 ${d.sampling.perPerson} 段、全队最多 ${d.sampling.teamCap} 段；某天结束满 ${d.sampling.settleHours} 小时后才抽那天的会话段。`} />
            </div>
          ) : (
            <div className={TABLES}>
              <MembersPanel rows={d.members} />
              <DailyPanel rows={d.daily} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const num = "text-right tabular-nums";
// 吸顶的列头与吸左的行头要不透明，滚过去的数字才不会透出来
const stickyHead = "sticky top-0 z-1 bg-card";
const stickyLeft = "sticky left-0 bg-card";

/** 表格包裹层（RESP-033）：限高，只在这里滚；能 Tab 到并用方向键滚动，读屏按表题读出区域名。
 *  单元格之间用 separate 边框，吸住的列头、行头才带着自己的下边线 */
function TableRegion({ caption, className, children }: { caption: string; className?: string; children: React.ReactNode }) {
  const captionId = useId();
  return (
    <div role="region" tabIndex={0} aria-labelledby={captionId} className={cn("scroll-y focus-ring max-h-[min(28rem,70dvh)] max-w-full overflow-x-auto rounded-sm", className)}>
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm [&_tbody_tr:last-child>*]:border-b-0 [&_td]:border-b [&_th]:border-b">
        <TableCaption id={captionId} className="sr-only">
          {caption}
        </TableCaption>
        {children}
      </table>
    </div>
  );
}

const MEMBER_COLS: Array<{ key: Exclude<keyof QualityMemberRow, "memberId" | "name">; label: string; alert?: boolean }> = [
  { key: "sampled", label: "抽检" },
  { key: "reviewed", label: "已复核" },
  { key: "correct", label: "答对" },
  { key: "incorrect", label: "答错", alert: true },
  { key: "noBasis", label: "没有依据" },
  { key: "ruleConfirmed", label: "规则违规", alert: true },
];

function MembersPanel({ rows }: { rows: QualityOverview["members"] }) {
  const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return (
    <section className={cn(SURFACE, PANEL, "@container")}>
      <SectionHeader icon={UsersIcon} hue="green" title="按人" description="按姓名排序，不排名；只有你和被抽到的本人看得到各自的结果" />
      <TableRegion caption="按人统计的抽检与复核结果，按姓名排序" className="@max-xl:hidden">
        <TableHeader className={stickyHead}>
          <TableRow>
            <TableHead scope="col" className={stickyLeft}>
              客服
            </TableHead>
            {MEMBER_COLS.map((c) => (
              <TableHead key={c.key} scope="col" className={num}>
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((m) => (
            <TableRow key={m.memberId}>
              <TableHead scope="row" className={cn(stickyLeft, "font-medium text-foreground")}>
                {m.name}
              </TableHead>
              {MEMBER_COLS.map((c) => (
                <TableCell key={c.key} className={cn(num, c.alert && m[c.key] > 0 && "text-destructive")}>
                  {m[c.key]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </TableRegion>
      {/* 面板不到 36rem 宽时七列排不下：每人一块，名字在上，六个数分三列、各带列名 */}
      <ul className="grid divide-y divide-border @xl:hidden" aria-label="按人统计的抽检与复核结果，按姓名排序">
        {sorted.map((m) => (
          <li key={m.memberId} className="grid gap-2 py-3 first:pt-0 last:pb-0">
            <p className="text-sm font-medium [overflow-wrap:anywhere]">{m.name}</p>
            <dl className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-x-3 gap-y-2">
              {MEMBER_COLS.map((c) => (
                <div key={c.key} className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">{c.label}</dt>
                  <dd className={cn("text-sm tabular-nums", c.alert && m[c.key] > 0 && "text-destructive")}>{m[c.key]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DailyPanel({ rows }: { rows: QualityOverview["daily"] }) {
  const sorted = [...rows].sort((a, b) => b.day.localeCompare(a.day));
  return (
    <section className={cn(SURFACE, PANEL)}>
      <SectionHeader icon={CalendarIcon} hue="green" title="按天" description="按会话段结束的日子算" />
      <TableRegion caption="按天统计的抽中与已复核段数，新的在前">
        <TableHeader className={stickyHead}>
          <TableRow>
            <TableHead scope="col" className={stickyLeft}>
              日期
            </TableHead>
            <TableHead scope="col" className={num}>抽中</TableHead>
            <TableHead scope="col" className={num}>已复核</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r) => (
            <TableRow key={r.day}>
              <TableHead scope="row" className={cn(stickyLeft, "text-foreground tabular-nums")}>
                {dayText(r.day)}
              </TableHead>
              <TableCell className={num}>{r.sampled}</TableCell>
              <TableCell className={num}>{r.reviewed}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableRegion>
    </section>
  );
}

/** 概览加载态：四个数与两块明细，和真实版面对位 */
function OverviewSkeleton() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" aria-busy="true" aria-label="正在加载质检概览">
      <StatStripSkeleton n={4} className={STATS} />
      <div className={TABLES} aria-hidden>
        {[6, 5].map((rows, i) => (
          <div key={i} className={cn(SURFACE, PANEL)}>
            <Skeleton className={cn(skeletonBar, "h-6 w-24")} />
            <div className="grid gap-2">
              {Array.from({ length: rows }, (_, j) => (
                <Skeleton key={j} className={cn(skeletonBar, "h-9 w-full")} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
