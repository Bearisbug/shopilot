"use client";

// 一个跟踪专题的报告（FLOW-VOC、REQ-OPS-002）：逐周段数、每周问题率（产品专题）、这周比上周、买家拿它做什么、售前在问，
// 跟踪期合计的功能口碑、买家想要的与竞品，以及问题类别、产品、市场的构成和遮蔽后的买家原话；能分享这个专题、结束跟踪。旧接口没有的新块不显示。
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
import { QuoteList, percent, permille } from "@/components/voc/spike-report-content";
import { VOC_MOVE_MIN, VOC_PRESALE_ORDER_DAYS, type VocTopic, type VocTopicReport } from "@/contracts/voc";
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
          {r.rates && r.rates.length > 0 && <RatesBlock r={r} />}
          {r.moves && <MovesBlock r={r} />}
          {(r.scenes || r.concerns || r.features) && (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
                {r.scenes && <ScenesBlock r={r} />}
                {r.features && <FeaturesBlock r={r} />}
                {r.wants && <WantsBlock r={r} />}
                {r.concerns && <ConcernsBlock r={r} />}
                {r.rivals && <RivalsBlock r={r} />}
              </div>
              {r.features && <p className="text-xs text-muted-foreground tabular-nums">以上几块是这 {r.weeks.length} 周合计。</p>}
            </div>
          )}
          {t.target.kind !== "category" && <CategoryBlock r={r} />}
          <div className={cn("grid grid-cols-1 gap-x-6 gap-y-5", t.target.kind === "category" && "xl:grid-cols-2")}>
            {t.target.kind !== "product" && <ProductBlock r={r} />}
            {t.target.kind !== "market" && <MarketBlock r={r} />}
          </div>
          {r.quotes && (
            <section className="min-w-0" aria-label="买家原话">
              <h3 className="mb-2 text-sm font-semibold">买家原话</h3>
              <QuoteList quotes={r.quotes} />
            </section>
          )}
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

/** 每周问题率：行是问题类别、列是各周（‰）；判了突增的格子标色加粗，确认红、观察黄，读屏另读出状态 */
function RatesBlock({ r }: { r: VocTopicReport }) {
  const rows = r.rates ?? [];
  return (
    <section className="min-w-0" aria-label="每周问题率">
      <h3 className="mb-1 text-sm font-semibold">每周问题率</h3>
      <p className="mb-3 text-xs text-pretty text-muted-foreground">每千单发货有几段会话问这类问题（‰）；发货量不够时算不了，显示「—」。标色的那周判了突增：红色是确认，黄色是观察。</p>
      <Table scrollLabel="每周问题率" className="tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead className="sticky left-0 z-1 bg-card pl-0">问题类别</TableHead>
            {r.weeks.map((w, i) => (
              <TableHead key={w.start} className="text-right">
                <span className="block">{w.label}</span>
                <span className="block font-normal text-muted-foreground">第 {i + 1} 周</span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.categoryId}>
              <TableCell className="sticky left-0 z-1 max-w-48 min-w-28 bg-card pl-0 whitespace-normal">
                <Clip text={r.categoryNames[row.categoryId] ?? "已删除的类别"} className="font-medium" />
              </TableCell>
              {r.weeks.map((w, i) => {
                const v = row.weekly[i] ?? null;
                const st = row.states[i] ?? null;
                return (
                  <TableCell key={w.start} className={cn("text-right last:pr-0", v === null && "text-muted-foreground", st === "observe" && "font-medium text-(--console-text-warning)", st === "confirm" && "font-semibold text-destructive")}>
                    {v === null ? "—" : permille(v)}
                    {st && <span className="sr-only">{st === "confirm" ? "，确认突增" : "，观察中"}</span>}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/** 这周比上周：最后一周对前一周变化达到 VOC_MOVE_MIN 的几类 */
function MovesBlock({ r }: { r: VocTopicReport }) {
  const moves = r.moves ?? [];
  return (
    <section className="min-w-0" aria-label="这周比上周">
      <h3 className="mb-2 text-sm font-semibold">这周比上周</h3>
      {moves.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {moves.map((m) => (
            <li key={m.categoryId} className="flex flex-wrap gap-x-2">
              <span className="[overflow-wrap:anywhere]">
                {m.name}
                {m.change > 0 ? "升" : "降"}了 {Math.round(Math.abs(m.change) * 100)}%
              </span>
              <span className="text-muted-foreground tabular-nums">{m.unit === "rate" ? `${permille(m.prev)}‰ → ${permille(m.now)}‰` : `${num(m.prev)} 段 → ${num(m.now)} 段`}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">各类问题和上周差不到 {Math.round(VOC_MOVE_MIN * 100)}%。</p>
      )}
    </section>
  );
}

function ScenesBlock({ r }: { r: VocTopicReport }) {
  const rows = (r.scenes ?? []).slice(0, 5);
  return (
    <section className="min-w-0" aria-label="买家拿它做什么">
      <h3 className="mb-2 text-sm font-semibold">买家拿它做什么</h3>
      {rows.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((x) => (
            <li key={x.name} className="flex flex-wrap gap-x-2">
              <span className="[overflow-wrap:anywhere]">{x.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {percent(x.share)}（{num(x.count)} 段）
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">买家没说用在哪。</p>
      )}
    </section>
  );
}

function FeaturesBlock({ r }: { r: VocTopicReport }) {
  const groups = r.features ?? [];
  const many = groups.length > 1;
  return (
    <section className="min-w-0" aria-label="功能口碑">
      <h3 className="mb-2 text-sm font-semibold">功能口碑</h3>
      {groups.length ? (
        <div className="flex flex-col gap-3">
          {groups.map((g) => (
            <div key={g.product} className="min-w-0">
              {many && <p className="mb-1 text-xs font-medium text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">{g.product}</p>}
              <ul className="flex flex-col gap-1 text-sm">
                {g.rows.map((x) => (
                  <li key={x.name} className="flex flex-wrap gap-x-2">
                    <span className="[overflow-wrap:anywhere]">{x.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      问 {num(x.ask)} · 夸 {num(x.praise)} · 抱怨 {num(x.complain)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">买家没提到具体功能。</p>
      )}
    </section>
  );
}

function WantsBlock({ r }: { r: VocTopicReport }) {
  const rows = r.wants ?? [];
  return (
    <section className="min-w-0" aria-label="买家想要的">
      <h3 className="mb-2 text-sm font-semibold">买家想要的</h3>
      {rows.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((x) => (
            <li key={x.name} className="flex flex-wrap items-center gap-x-2">
              <span className="[overflow-wrap:anywhere]">{x.name}</span>
              <span className="text-muted-foreground tabular-nums">{num(x.now)} 段</span>
              {x.cannot && <Badge variant="destructive">做不到</Badge>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">买家没提产品缺的功能。</p>
      )}
    </section>
  );
}

function RivalsBlock({ r }: { r: VocTopicReport }) {
  const rows = r.rivals ?? [];
  return (
    <section className="min-w-0" aria-label="买家拿来比的竞品">
      <h3 className="mb-2 text-sm font-semibold">买家拿来比的竞品</h3>
      {rows.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((x) => (
            <li key={x.name} className="flex flex-wrap gap-x-2">
              <span className="[overflow-wrap:anywhere]">{x.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {num(x.now)} 段{x.aspects.length > 0 && `，比${x.aspects.join("、")}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">买家没说出竞品名。</p>
      )}
    </section>
  );
}

function ConcernsBlock({ r }: { r: VocTopicReport }) {
  const rows = (r.concerns ?? []).slice(0, 5);
  return (
    <section className="min-w-0" aria-label="售前在问">
      <h3 className="mb-2 text-sm font-semibold">售前在问</h3>
      {rows.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((x) => (
            <li key={x.name} className="flex flex-wrap gap-x-2">
              <span className="[overflow-wrap:anywhere]">{x.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {num(x.count)} 段{x.rate !== null && `，问完 ${VOC_PRESALE_ORDER_DAYS} 天内下单 ${percent(x.rate)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">这段时间没有售前咨询。</p>
      )}
    </section>
  );
}
