"use client";

// 分析·问题（voc2 方案 §5.2，API-VOC-026）：按类别（可展开二级）、矩阵、按诉求、按市场、按店铺五种拆法，共用一行摘要句。
// 默认按「比平时」的倍数从大到小排，样本少的排在够样本的后面；点类别行打开详情抽屉，点诉求的段数看原话，点市场或店铺把全局筛选设成它。
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { IssueAppeal } from "@/contracts/issues";
import type { VocIssueList, VocIssueRow } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { IssueMatrix } from "./issue-matrix";
import { AfterSalesText, AmountText, BaseBar, BaseBarLegend, LensEmpty, LensSummary, NumButton, ROW_LINK, RateText, RatioText, SortHead, WidenAction, lensPending, periodWord, rowClick, sortIssueRows, useSort, type IssueSortKey, type Sort } from "./lens-parts";
import { MetricLabel } from "./metric-label";
import { Sparkline } from "./sparkline";
import { TeamSelect } from "./team-select";
import type { VocCtx } from "./voc-ctx";
import { useIssues } from "./voc-data";
import { DASH, basisText, deltaText, pctText, ppText, rateText, valueText } from "./voc-fmt";
import { NameButton, PanelSkeleton, TopTags, VocPanel } from "./voc-parts";
import { ExtraTag, StateTag, StatusTag } from "./voc-tags";

export function LensIssue({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const q = useIssues(params.query, params.dim);
  const pending = lensPending(q, 6);
  if (pending) return pending;
  const list = q.data as VocIssueList;
  // 换拆法时先留着上一种拆法的数据，等新的到了再画
  if (list.dim !== params.dim) return <PanelSkeleton rows={6} />;
  const total = list.totals.segments;
  const delta = deltaText(total);
  return (
    <>
      <LensSummary>
        <span>
          {periodWord(params)} <NumButton value={total.count} label={`看这段时间全部 ${num(total.count)} 段问题会话的原话`} onClick={() => params.openEvidence({})} /> 段
          <MetricLabel metric="segments" measure={total} weeks={list.period.weeks}>
            问题会话
          </MetricLabel>
          ，
          <MetricLabel metric="rate" measure={total} weeks={list.period.weeks}>
            问题率
          </MetricLabel>{" "}
          {total.basis === "rate" ? valueText(total) : `${DASH}（发货不够）`}，{delta ?? total.note ?? "没有可比的平时"}
        </span>
        {list.dim === "category" && list.totals.changed > 0 && (
          <span>
            {num(list.totals.changed)} 类<MetricLabel metric="share">占比</MetricLabel>变了
          </span>
        )}
        {list.totals.openItems > 0 && (
          <button type="button" className="focus-ring rounded-sm underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 hover:text-foreground" onClick={() => params.setView("follow")}>
            {num(list.totals.openItems)} 件事在跟进
          </button>
        )}
      </LensSummary>
      {list.rows.every((r) => r.measure.count === 0) ? (
        <LensEmpty action={<WidenAction params={params} />}>这段时间没有已提取问题的会话</LensEmpty>
      ) : list.dim === "cell" ? (
        <IssueMatrix ctx={ctx} list={list} />
      ) : list.dim === "category" ? (
        <CategoryTable ctx={ctx} list={list} />
      ) : list.dim === "appeal" ? (
        <AppealTable ctx={ctx} list={list} />
      ) : (
        <PlaceTable ctx={ctx} list={list} />
      )}
    </>
  );
}

const sparkPoints = (r: VocIssueRow) => r.trend.map((t) => ({ label: t.label, value: r.measure.basis === "rate" ? t.rate : t.count }));
const sparkFormat = (r: VocIssueRow) => (v: number) => (r.measure.basis === "rate" ? rateText(v) : `${num(v)} 段`);

/** 表头里的四个可排序指标：会话、问题率、比平时、涉及金额 */
function measureHeads({ sort, weeks }: { sort: Sort<IssueSortKey>; weeks: number }) {
  return {
    count: (
      <SortHead sort={sort} by="count">
        <MetricLabel metric="segments" weeks={weeks}>
          会话
        </MetricLabel>
      </SortHead>
    ),
    rate: (
      <SortHead sort={sort} by="rate">
        <MetricLabel metric="rate" weeks={weeks} />
      </SortHead>
    ),
    ratio: (
      <SortHead sort={sort} by="ratio">
        <MetricLabel metric="ratio">比平时</MetricLabel>
      </SortHead>
    ),
    amount: (
      <SortHead sort={sort} by="amount">
        <MetricLabel metric="amount" />
      </SortHead>
    ),
  };
}

function CategoryTable({ ctx, list }: { ctx: VocCtx; list: VocIssueList }) {
  const { params, d } = ctx;
  const sort = useSort<IssueSortKey>("ratio");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const rows = sortIssueRows(list.rows, sort.key);
  const maxShare = Math.max(0.0001, ...rows.flatMap((r) => [r.share?.now ?? 0, r.share?.base ?? 0]));
  const heads = measureHeads({ sort, weeks: list.period.weeks });
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const line = (r: VocIssueRow, parent?: VocIssueRow) => {
    const kids = r.children ?? [];
    const expanded = open.has(r.key);
    const category = r.categoryId && !parent ? d.filters.categories.find((c) => c.id === r.categoryId) : undefined;
    const low = r.measure.reliability !== "ok";
    return (
      <TableRow key={r.key} className={ROW_LINK} onClick={rowClick(() => params.openDetail(r.key))}>
        <TableCell className={cn("sticky left-0 z-10 max-w-64 min-w-40 bg-card pl-0 whitespace-normal", parent && "pl-7")}>
          <span className="flex items-start gap-1">
            {!parent &&
              (kids.length > 0 ? (
                <button type="button" aria-expanded={expanded} aria-label={`${expanded ? "收起" : "展开"}「${r.name}」的 ${kids.length} 个二级`} onClick={() => toggle(r.key)} className="focus-ring mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground">
                  <ChevronRightIcon aria-hidden className={cn("size-4 transition-transform duration-(--motion-duration-pop) motion-reduce:transition-none", expanded && "rotate-90")} />
                </button>
              ) : (
                <span aria-hidden className="size-6 shrink-0" />
              ))}
            <span className="grid min-w-0 justify-items-start gap-1">
              <NameButton text={r.name} label={`看「${r.name}」的详情`} onClick={() => params.openDetail(r.key)} />
              {(r.state || r.spread?.column) && (
                <span className="flex flex-wrap gap-1">
                  {r.state && <StateTag state={r.state} />}
                  {r.spread?.column && <ExtraTag kind="column" />}
                </span>
              )}
              {!r.state && r.inner?.map((x) => (
                <button key={x.key} type="button" onClick={() => params.openDetail(x.key)} className="focus-ring rounded-sm text-left text-xs text-muted-foreground underline decoration-(--aui-border-strong) underline-offset-4 hover:text-foreground">
                  下面有格子在突增：{x.name}（{x.state === "confirm" ? "确认突增" : "观察中"}）
                </button>
              ))}
            </span>
          </span>
        </TableCell>
        <TableCell>{category && r.team ? <TeamSelect category={category} team={r.team} canManage={ctx.isAdmin} className="w-24" /> : parent ? null : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
        <TableCell numeric className={low ? "text-muted-foreground" : undefined}>
          {num(r.measure.count)}
        </TableCell>
        <TableCell>
          {r.share && (
            <span className="flex items-center gap-2">
              <BaseBar value={r.share.now} base={r.share.base} max={maxShare} className="w-24 shrink-0" />
              <span className={cn("w-9 shrink-0 text-right tabular-nums", low && "text-muted-foreground")}>{pctText(r.share.now)}</span>
              {r.share.changed && !low && r.share.deltaPp !== null && (
                <Badge variant="secondary" className="tabular-nums">
                  变了 {ppText(r.share.deltaPp)}
                </Badge>
              )}
            </span>
          )}
        </TableCell>
        <TableCell numeric>
          <RateText m={r.measure} />
        </TableCell>
        <TableCell numeric>
          <RatioText m={r.measure} />
        </TableCell>
        <TableCell>
          <Sparkline points={sparkPoints(r)} line={r.state === "confirm" || r.state === "observe" ? r.trend.at(-1)?.line : null} format={sparkFormat(r)} name={`${r.name}近 ${r.trend.length} 周`} />
        </TableCell>
        <TableCell numeric>
          <AmountText impact={r.impact} />
        </TableCell>
        <TableCell numeric>
          <AfterSalesText impact={r.impact} />
        </TableCell>
        <TableCell className="pr-0">
          {r.item ? (
            <button type="button" aria-label={`打开跟进里的「${r.name}」`} className="focus-ring rounded-sm" onClick={() => params.openItem(r.item!.id)}>
              <StatusTag status={r.item.status} />
            </button>
          ) : (
            <span className="text-muted-foreground">{DASH}</span>
          )}
        </TableCell>
      </TableRow>
    );
  };
  return (
    <VocPanel>
      <Table className="min-w-[68rem]">
        <TableHeader>
          <TableRow>
            <TableHead className="sticky left-0 z-10 bg-card pl-0">问题类别</TableHead>
            <TableHead>交给</TableHead>
            {heads.count}
            <TableHead>
              <MetricLabel metric="share" />
              <span className="ms-1 text-xs font-normal">（竖线是平时）</span>
            </TableHead>
            {heads.rate}
            {heads.ratio}
            <TableHead>近 8 周</TableHead>
            {heads.amount}
            <TableHead numeric>
              <MetricLabel metric="afterSales" />
            </TableHead>
            <TableHead className="pr-0">跟进</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{rows.flatMap((r) => [line(r), ...(open.has(r.key) ? (r.children ?? []).map((c) => line(c, r)) : [])])}</TableBody>
      </Table>
    </VocPanel>
  );
}

/** 按诉求：买家想要店铺做什么。段数可点，打开按这个诉求筛的原话 */
function AppealTable({ ctx, list }: { ctx: VocCtx; list: VocIssueList }) {
  const { params } = ctx;
  const weeks = list.period.weeks;
  const rows = [...list.rows].sort((a, b) => b.measure.count - a.measure.count);
  const perWeek = (r: VocIssueRow) => r.measure.count / weeks;
  const max = Math.max(0.0001, ...rows.flatMap((r) => [perWeek(r), r.measure.base ?? 0]));
  return (
    <VocPanel>
      <Table className="min-w-[40rem]">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-0">买家想要什么</TableHead>
            <TableHead numeric>
              <MetricLabel metric="segments" weeks={weeks}>
                段数
              </MetricLabel>
            </TableHead>
            <TableHead numeric>
              <MetricLabel metric="share" />
            </TableHead>
            <TableHead className="w-1/4">
              <BaseBarLegend now={weeks > 1 ? "平均每周" : "本周"} />
            </TableHead>
            <TableHead numeric>
              <MetricLabel metric="base">平时每周</MetricLabel>
            </TableHead>
            <TableHead numeric className="pr-0">
              <MetricLabel metric="ratio">比平时</MetricLabel>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const code = r.key.slice("appeal:".length) as IssueAppeal;
            const delta = r.measure.reliability === "ok" ? deltaText(r.measure) : null;
            return (
              <TableRow key={r.key}>
                <TableCell className="pl-0 whitespace-normal">{r.name}</TableCell>
                <TableCell numeric>
                  <NumButton value={r.measure.count} label={`看诉求是「${r.name}」的 ${num(r.measure.count)} 段原话`} onClick={() => params.openEvidence({ appeal: code })} className={r.measure.reliability === "ok" ? undefined : "text-muted-foreground"} />
                </TableCell>
                <TableCell numeric className={r.measure.reliability === "ok" ? undefined : "text-muted-foreground"}>
                  {r.share ? pctText(r.share.now) : DASH}
                </TableCell>
                <TableCell>
                  <BaseBar value={perWeek(r)} base={r.measure.base} max={max} />
                </TableCell>
                <TableCell numeric className="text-muted-foreground">
                  {basisText(r.measure.base, "count")}
                </TableCell>
                <TableCell numeric className="pr-0">
                  {delta?.replace("比平时 ", "") ?? (
                    <span className="text-muted-foreground">
                      {DASH}
                      {r.measure.note && <span className="block text-xs">{r.measure.note}</span>}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </VocPanel>
  );
}

/** 按市场、按店铺：点一行把全局筛选设成这个市场或这家店 */
function PlaceTable({ ctx, list }: { ctx: VocCtx; list: VocIssueList }) {
  const { params, names } = ctx;
  const sort = useSort<IssueSortKey>("ratio");
  const rows = sortIssueRows(list.rows, sort.key);
  const heads = measureHeads({ sort, weeks: list.period.weeks });
  const byMarket = list.dim === "market";
  const max = Math.max(1, ...rows.map((r) => r.measure.count));
  const pick = (r: VocIssueRow) => {
    const id = r.key.slice(r.key.indexOf(":") + 1);
    params.setFilter(byMarket ? { market: id } : { shopId: id });
  };
  return (
    <VocPanel>
      <Table className="min-w-[52rem]">
        <TableHeader>
          <TableRow>
            <TableHead className="sticky left-0 z-10 bg-card pl-0">{byMarket ? "市场" : "店铺"}</TableHead>
            {heads.count}
            <TableHead className="w-32">
              <span className="sr-only">会话数的横条</span>
            </TableHead>
            {heads.rate}
            {heads.ratio}
            <TableHead>最多的三类问题</TableHead>
            {heads.amount}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} className={ROW_LINK} onClick={rowClick(() => pick(r))}>
              <TableCell className="sticky left-0 z-10 max-w-56 min-w-32 bg-card pl-0 whitespace-normal">
                <NameButton text={r.name} label={`只看${r.name}`} onClick={() => pick(r)} />
              </TableCell>
              <TableCell numeric className={r.measure.reliability === "ok" ? undefined : "text-muted-foreground"}>
                {num(r.measure.count)}
              </TableCell>
              <TableCell>
                <BaseBar value={r.measure.count} max={max} />
              </TableCell>
              <TableCell numeric>
                <RateText m={r.measure} />
              </TableCell>
              <TableCell numeric>
                <RatioText m={r.measure} />
              </TableCell>
              <TableCell className="whitespace-normal">
                <TopTags items={(r.top ?? []).map((t) => ({ name: names.category(t.categoryId), count: t.count }))} />
              </TableCell>
              <TableCell numeric className="pr-0">
                <AmountText impact={r.impact} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </VocPanel>
  );
}
