"use client";

// 「概览」页签（FLOW-QUALITY、REQ-OPS-001）：事实正确率、待复核、平台规则确认违规、没有依据四格，按人表（按姓名排、不排名）与按天表。
// 正确率 = 答对 /（答对 + 答错）；没复核、没初判、没有依据的样本不算合格，不进正确率；还没有可算的样本时显示「—」。
// 两张表在窄屏横向滚、行多时纵向滚，都只在表格包裹层里滚，列头吸顶、第一列吸左（RESP-033）。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { zhCN } from "date-fns/locale";
import { ClipboardListIcon } from "lucide-react";
import { useId } from "react";
import type { QualityOverview } from "@/contracts/quality";
import { EmptyState, ErrorState, Panel, PanelHeader, Stat } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { DaysToggle, StatSkeletons, pct, skeletonBar, useQualityParams } from "./quality-parts";

const dayText = (day: string) => format(parseISO(day), "M 月 d 日 EEE", { locale: zhCN });

export function OverviewTab() {
  const { days, update } = useQualityParams();
  const q = useQuery({
    queryKey: ["quality", "overview", days],
    queryFn: () => api.get<QualityOverview>(`/api/v1/quality/overview?days=${days}`),
    placeholderData: keepPreviousData,
  });
  const d = q.data;

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-(--semantic-color-text-secondary)">
          {d && <span>{d.scopeLabel}</span>}
          {d && (
            <span className="tabular-nums">
              {d.from} 至 {d.to}
            </span>
          )}
          <span>没复核、没初判、没有依据的样本不算合格，不进正确率</span>
        </p>
        <DaysToggle days={days} onChange={(n) => update({ days: n === 7 ? null : String(n) })} />
      </div>

      {q.isError && !d ? (
        <Panel>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Panel>
      ) : !d ? (
        <OverviewSkeleton />
      ) : (
        <div className={cn("grid gap-5", q.isFetching && "opacity-70")} aria-busy={q.isFetching}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              label="事实正确率"
              value={d.correctRate === null ? "—" : pct(d.correctRate)}
              note={d.correctRate === null ? "还没有复核过有依据的样本" : `答对 ${d.totals.correct} / 有依据 ${d.totals.correct + d.totals.incorrect} 段`}
            />
            <Stat
              label="待复核"
              value={d.totals.pending}
              tone={d.totals.pending > 0 ? "warn" : undefined}
              note={`其中 AI 初判不合格 ${d.totals.pendingAiFail}、未检 ${d.totals.pendingUnchecked}`}
            />
            <Stat
              label="平台规则确认违规"
              value={d.totals.ruleConfirmed}
              tone={d.totals.ruleConfirmed > 0 ? "error" : undefined}
              note={`命中 ${d.totals.ruleHitSamples} 段，误判 ${d.totals.ruleDismissed}`}
            />
            <Stat label="没有依据" value={d.totals.noBasis} note="复核判不了的段，不进正确率" />
          </div>

          {d.totals.sampled === 0 ? (
            <Panel>
              <EmptyState icon={ClipboardListIcon} title="这段时间没有抽到会话" description={`每人每天抽 ${d.sampling.perPerson} 段、全队最多 ${d.sampling.teamCap} 段；某天结束满 ${d.sampling.settleHours} 小时后才抽那天的会话段。`} />
            </Panel>
          ) : (
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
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

/** 表格包裹层（RESP-033）：限高，两个方向都只在这里滚；能 Tab 到并用方向键滚动，读屏按表题读出区域名。
 *  单元格之间用 separate 边框，吸住的列头、行头才带着自己的下边线 */
function TableRegion({ caption, children }: { caption: string; children: React.ReactNode }) {
  const captionId = useId();
  return (
    <div role="region" tabIndex={0} aria-labelledby={captionId} className="scroll-y focus-ring max-h-[min(28rem,70dvh)] max-w-full overflow-x-auto rounded-sm">
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm [&_tbody_tr:last-child>*]:border-b-0 [&_td]:border-b [&_th]:border-b">
        <TableCaption id={captionId} className="sr-only">
          {caption}
        </TableCaption>
        {children}
      </table>
    </div>
  );
}

function MembersPanel({ rows }: { rows: QualityOverview["members"] }) {
  const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return (
    <Panel>
      <PanelHeader title="按人" description="按姓名排序，不排名；只有你和被抽到的本人看得到各自的结果" />
      <TableRegion caption="按人统计的抽检与复核结果，按姓名排序">
        <TableHeader className={stickyHead}>
          <TableRow>
            <TableHead scope="col" className={stickyLeft}>
              客服
            </TableHead>
            <TableHead scope="col" className={num}>抽检</TableHead>
            <TableHead scope="col" className={num}>已复核</TableHead>
            <TableHead scope="col" className={num}>答对</TableHead>
            <TableHead scope="col" className={num}>答错</TableHead>
            <TableHead scope="col" className={num}>没有依据</TableHead>
            <TableHead scope="col" className={num}>规则违规</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((m) => (
            <TableRow key={m.memberId}>
              <TableHead scope="row" className={cn(stickyLeft, "font-medium text-foreground")}>
                {m.name}
              </TableHead>
              <TableCell className={num}>{m.sampled}</TableCell>
              <TableCell className={num}>{m.reviewed}</TableCell>
              <TableCell className={num}>{m.correct}</TableCell>
              <TableCell className={cn(num, m.incorrect > 0 && "text-destructive")}>{m.incorrect}</TableCell>
              <TableCell className={num}>{m.noBasis}</TableCell>
              <TableCell className={cn(num, m.ruleConfirmed > 0 && "text-destructive")}>{m.ruleConfirmed}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableRegion>
    </Panel>
  );
}

function DailyPanel({ rows }: { rows: QualityOverview["daily"] }) {
  const sorted = [...rows].sort((a, b) => b.day.localeCompare(a.day));
  return (
    <Panel>
      <PanelHeader title="按天" description="按会话段结束的日子算" />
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
    </Panel>
  );
}

/** 概览加载态：四格数字与两张表，和真实版面对位 */
function OverviewSkeleton() {
  return (
    <div className="grid gap-5" aria-busy="true" aria-label="正在加载质检概览">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-hidden>
        <StatSkeletons n={4} />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" aria-hidden>
        {[6, 5].map((rows, i) => (
          <Panel as="div" key={i} className="flex flex-col gap-3">
            <Skeleton className={cn(skeletonBar, "h-6 w-24")} />
            {Array.from({ length: rows }, (_, j) => (
              <Skeleton key={j} className={cn(skeletonBar, "h-9 w-full")} />
            ))}
          </Panel>
        ))}
      </div>
    </div>
  );
}
