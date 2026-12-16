"use client";

// 一个跟踪专题的报告（FLOW-VOC、REQ-OPS-002）：逐周段数，以及问题类别、产品、市场的构成；能分享这个专题、结束跟踪。
// 结束跟踪走 POST /api/v1/voc/topics/{id}/stop：只有管理员或建专题的人能结束，结束后停在最后一个完整周、不能恢复。
// 给了 range 时报告带 ?from&to，只算跟踪期里落在这段日期的部分；跟踪起止和已分享的专题网页不变。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClockIcon, ChartColumnIcon, Share2Icon, SquareIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ErrorState } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { VocTopic, VocTopicReport } from "@/contracts/voc";
import { api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CellLabel, Clip, PanelHead, PanelSkeleton, STACK_SM, ShareBar, Spark, VocEmpty, VocPanel, WeeklyChart } from "./voc-parts";
import { NO_PRODUCT_LABEL, periodLabel } from "./voc-lib";
import { dateText, type DateRangeYmd } from "./voc-range";

export const TARGET_KIND_LABEL = { product: "产品", category: "问题类别", market: "市场" } as const;
/** 构成表最多列几行 */
const TOP = 10;

type Props = { id: string; tz: string; range: DateRangeYmd | null; onClearRange: () => void; onShare: (t: VocTopic) => void };

export function TopicReportPanel({ id, tz, range, onClearRange, onShare }: Props) {
  const qc = useQueryClient();
  const rangeQs = range ? `?${new URLSearchParams(range).toString()}` : "";
  const q = useQuery({ queryKey: ["voc", "topic", id, rangeQs], queryFn: () => api.get<VocTopicReport>(`/api/v1/voc/topics/${id}${rangeQs}`) });
  const [stopping, setStopping] = useState(false);
  const stop = useMutation({
    mutationFn: () => api.post<VocTopic>(`/api/v1/voc/topics/${id}/stop`, undefined, newKey()),
    onSuccess: (t) => {
      toast.success(`已结束跟踪「${t.title}」`, { description: "专题停在最后一个完整周，不再每周更新。" });
      setStopping(false);
      qc.invalidateQueries({ queryKey: ["voc", "topics"] });
      qc.invalidateQueries({ queryKey: ["voc", "topic", id] });
    },
    onError: (e) => {
      toast.error(errorText(e));
      setStopping(false);
      qc.invalidateQueries({ queryKey: ["voc", "topics"] });
      qc.invalidateQueries({ queryKey: ["voc", "topic", id] });
    },
  });

  if (q.isError && !q.data)
    return (
      <VocPanel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </VocPanel>
    );
  if (!q.data) return <PanelSkeleton rows={5} />;
  const r = q.data;
  const t = r.topic;
  const facts = [
    `${TARGET_KIND_LABEL[t.target.kind]}：${t.target.label}`,
    range ? (r.weeks.length ? `只看所选时间里的 ${periodLabel(r.weeks)}` : `所选时间 ${dateText(range)}`) : r.weeks.length ? `${periodLabel(r.weeks)}，共 ${r.weeks.length} 周` : `从 ${t.fromWeek} 那周起`,
    `${t.createdBy ?? "已移除的成员"} 建于 ${inTz(t.createdAt, tz, "yyyy-MM-dd")}`,
    t.stoppedAt ? `${inTz(t.stoppedAt, tz, "yyyy-MM-dd")} 结束跟踪` : "每周一自动加上上一周",
  ];

  return (
    <VocPanel>
      <PanelHead icon={ChartColumnIcon} title={t.title} description={<span className="tabular-nums">{facts.join(" · ")}</span>}>
        {t.stoppedAt && <Badge variant="secondary">已结束</Badge>}
        <Button variant="outline" size="sm" onClick={() => onShare(t)}>
          <Share2Icon />
          分享这个专题
        </Button>
        {t.canStop && (
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setStopping(true)}>
            <SquareIcon />
            结束跟踪
          </Button>
        )}
      </PanelHead>

      {r.weeks.length === 0 && range ? (
        <VocEmpty
          icon={CalendarClockIcon}
          title="所选时间和这个专题的跟踪时间没有重叠"
          description={`专题从 ${t.fromWeek} 那周起${t.stoppedAt ? `，${inTz(t.stoppedAt, tz, "yyyy-MM-dd")} 结束跟踪` : "，只算已过完的周"}。换一段时间，或看整个跟踪期。`}
        >
          <Button variant="outline" size="sm" onClick={onClearRange}>
            看整个跟踪期
          </Button>
        </VocEmpty>
      ) : r.weeks.length === 0 ? (
        <VocEmpty icon={CalendarClockIcon} title="第一周还没过完" description={`专题从 ${t.fromWeek} 那周起，那周过完后的周一出第一周的数据。`} />
      ) : (
        <div className="flex flex-col gap-5">
          <section className="min-w-0" aria-label="逐周段数">
            <h3 className="mb-1 text-sm font-semibold">逐周段数</h3>
            <p className="mb-3 text-xs text-muted-foreground tabular-nums">共 {num(r.total)} 段；纠错剔除的段不算。</p>
            <WeeklyChart weeks={r.weeks} series={[{ label: "段数", data: r.weekly }]} label={`专题「${t.title}」逐周段数`} height={200} />
          </section>
          {t.target.kind !== "category" && <CategoryBlock r={r} />}
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 xl:grid-cols-2">
            {t.target.kind !== "product" && <ProductBlock r={r} />}
            {t.target.kind !== "market" && <MarketBlock r={r} />}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={stopping}
        onOpenChange={(o) => !o && !stop.isPending && setStopping(false)}
        title={`结束跟踪「${t.title}」？`}
        desc="结束后专题停在最后一个完整周，不再加新的一周；已分享出去的专题网页也停在那里。结束后不能恢复，要接着看就新建一个专题。"
        confirmText="结束跟踪"
        destructive
        pending={stop.isPending}
        onConfirm={() => stop.mutate()}
      />
    </VocPanel>
  );
}

function CategoryBlock({ r }: { r: VocTopicReport }) {
  const rows = r.categories.filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  const max = Math.max(1, ...rows.map((c) => c.total));
  return (
    <section className="@container min-w-0" aria-label="问题类别">
      <h3 className="mb-2 text-sm font-semibold">问题类别</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">没有计入统计的问题。</p>
      ) : (
        <Table className={STACK_SM.table}>
          <TableHeader className={STACK_SM.head}>
            <TableRow>
              <TableHead className="pl-0">类别</TableHead>
              <TableHead>各周</TableHead>
              <TableHead className="w-1/4 @max-3xl:hidden">
                <span className="sr-only">占比条</span>
              </TableHead>
              <TableHead className="text-right">合计</TableHead>
              <TableHead className="pr-0 text-right">占比</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className={STACK_SM.body}>
            {rows.slice(0, TOP).map((c) => (
              <TableRow key={c.categoryId} className={cn(STACK_SM.row, "@max-md:grid-cols-3")}>
                <TableCell className="col-span-full pl-0 whitespace-normal @md:max-w-56 @md:min-w-32">
                  <Clip text={r.categoryNames[c.categoryId] ?? "已删除的类别"} />
                </TableCell>
                <TableCell>
                  <CellLabel sm>各周</CellLabel>
                  <Spark weeks={r.weeks} values={c.weekly} />
                </TableCell>
                <TableCell aria-hidden="true" className="@max-3xl:hidden">
                  <ShareBar value={c.total} max={max} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <CellLabel sm>合计</CellLabel>
                  {num(c.total)}
                </TableCell>
                <TableCell className="pr-0 text-right text-muted-foreground tabular-nums">
                  <CellLabel sm>占比</CellLabel>
                  {r.total ? Math.round((c.total / r.total) * 100) : 0}%
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {rows.length > TOP && <p className="mt-2 text-xs text-muted-foreground">只列段数最多的 {TOP} 类，另有 {rows.length - TOP} 类。</p>}
    </section>
  );
}

function ProductBlock({ r }: { r: VocTopicReport }) {
  const rows = r.products.filter((p) => p.total > 0).sort((a, b) => (a.productId === null ? 1 : b.productId === null ? -1 : b.total - a.total));
  return (
    <section className="min-w-0" aria-label="产品">
      <h3 className="mb-2 text-sm font-semibold">产品</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">没有计入统计的问题。</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-0">产品</TableHead>
              <TableHead className="text-right">段数</TableHead>
              <TableHead className="pr-0 text-right">每千单</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, TOP).map((p) => (
              <TableRow key={p.productId ?? "none"}>
                <TableCell className="max-w-56 pl-0 whitespace-normal">
                  <Clip text={p.productId === null ? NO_PRODUCT_LABEL : (r.productNames[p.productId] ?? "已删除的产品")} className={p.productId === null ? "text-muted-foreground" : undefined} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{num(p.total)}</TableCell>
                <TableCell className="pr-0 text-right tabular-nums">{p.perThousand === null ? <span className="text-muted-foreground">—</span> : `${p.perThousand}‰`}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

function MarketBlock({ r }: { r: VocTopicReport }) {
  const rows = r.markets.filter((m) => m.total > 0).sort((a, b) => b.total - a.total);
  return (
    <section className="min-w-0" aria-label="市场">
      <h3 className="mb-2 text-sm font-semibold">市场</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">没有计入统计的问题。</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-0">市场</TableHead>
              <TableHead className="text-right">段数</TableHead>
              <TableHead className="pr-0 text-right">售前段</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.market}>
                <TableCell className="max-w-48 pl-0 whitespace-normal">
                  <Clip text={m.label} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{num(m.total)}</TableCell>
                <TableCell className="pr-0 text-right tabular-nums">{num(m.presale)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
