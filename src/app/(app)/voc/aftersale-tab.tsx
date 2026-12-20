"use client";

// 售后页签（PAGE-VOC，FLOW-VOC）：先看总数与环比，再看问题类别的逐周分布，再看最近整周的突增，再看产品 × 类别，最后是客户诉求；
// 点类别打开二级抽屉（aftersale-facets.tsx，从那里再看原文），点突增、格子打开原文抽屉（只读 API-VOC 概览的数据，不另算口径）。被起止日截掉的残周不判断突增。
import { LayoutGridIcon, ListChecksIcon, MessageSquareTextIcon, PencilLineIcon, TimerIcon, TrendingUpIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_NO_PRODUCT, VOC_SPIKE, type VocOverview, type VocQuery, type VocSpike } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CellLabel, Change, Clip, FigureStrip, NameButton, PanelHead, STACK, Spark, SpikeTag, VocPanel } from "./voc-parts";
import { weekEnd, type Evidence, type VocNames } from "./voc-lib";
import { isFullWeek, lastFullWeek, spanText } from "./voc-range";
import { AppealsPanel, SubcategorySheet } from "./aftersale-facets";

/** 产品 × 类别矩阵最多列几类（按时段内段数取前几） */
const MATRIX_CATEGORIES = 6;
/** 矩阵横向滚动时产品名一列钉在左边；左侧补一条同底色的边，盖住格子间距里露出的内容 */
const STICKY = "sticky left-0 z-1 bg-card pl-0 shadow-[-0.25rem_0_0_var(--card)]";
/** 矩阵格子的底色：段数越多模块色越深，最深一格 52% */
const heat = (v: number, max: number) => `color-mix(in oklab, var(--semantic-color-dashboard-pink-solid) ${Math.round(8 + (v / max) * 44)}%, transparent)`;

type Props = { d: VocOverview; names: VocNames; onEvidence: (e: Evidence) => void };

export function AftersaleTab({ d, names, onEvidence, query }: Props & { query: VocQuery }) {
  const t = d.totals;
  const [sub, setSub] = useState<string | null>(null);
  const confirmed = d.spikes.filter((s) => s.state === "confirm").length;
  return (
    <div className="@container flex flex-col gap-4">
      <FigureStrip
        label="售后概览"
        items={[
          {
            label: "问题会话段",
            value: num(t.segments),
            note:
              t.prevSegments === null ? (
                "前一段时间数据不够，不比"
              ) : (
                <>
                  前 {spanText(d.weeks)} {num(t.prevSegments)} 段，<Change total={t.segments} prev={t.prevSegments} />
                </>
              ),
            icon: MessageSquareTextIcon,
            hue: "pink",
          },
          { label: "最近整周确认的突增", value: confirmed, note: `另有 ${d.spikes.length - confirmed} 项观察中`, icon: TrendingUpIcon, hue: "orange", tone: confirmed ? "error" : undefined },
          { label: "已纠错", value: num(t.corrected), note: `其中 ${num(t.excluded)} 段不是买家的问题，已从统计里剔除`, icon: PencilLineIcon, hue: "teal" },
          { label: "还没提取问题", value: num(t.unextracted), note: "买家停止发言 30 分钟后由 AI 提取，提取后计入统计", icon: TimerIcon, hue: "purple" },
        ]}
      />
      {/* 页面够宽时类别表和突增清单并排；类别表那一栏留够表格模式的宽度（不到 48rem 会改成堆叠） */}
      <div className="grid grid-cols-1 items-start gap-4 @7xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <CategoryPanel d={d} names={names} onEvidence={onEvidence} onCategory={setSub} />
        <SpikePanel d={d} names={names} onEvidence={onEvidence} />
      </div>
      <MatrixPanel d={d} names={names} onEvidence={onEvidence} />
      <AppealsPanel query={query} />
      <SubcategorySheet
        query={query}
        categoryId={sub}
        names={names}
        onClose={() => setSub(null)}
        onEvidence={(categoryId) => {
          setSub(null);
          onEvidence({ categoryId });
        }}
      />
    </div>
  );
}

function CategoryPanel({ d, names, onCategory }: Props & { onCategory: (id: string) => void }) {
  const rows = d.categories.filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const total = rows.reduce((s, r) => s + r.total, 0);
  return (
    <VocPanel className="@container">
      <PanelHead icon={ListChecksIcon} title="问题类别" description={`统计时段里每类问题的段数；环比和紧挨着的前 ${spanText(d.weeks)}比。点类别名看二级拆分和原文。`} />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
      ) : (
        <Table className={STACK.table}>
          <TableHeader className={STACK.head}>
            <TableRow>
              <TableHead className="w-[38%] pl-0">类别</TableHead>
              <TableHead>各周</TableHead>
              <TableHead className="text-right">合计</TableHead>
              <TableHead className="text-right">占比</TableHead>
              <TableHead className="pr-0 text-right">环比</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className={STACK.body}>
            {rows.map((r) => (
              <TableRow key={r.categoryId} className={cn(STACK.row, "@max-3xl:grid-cols-4")}>
                <TableCell className="col-span-full pl-0 whitespace-normal @3xl:min-w-32">
                  <NameButton text={names.category(r.categoryId)} label={`查看「${names.category(r.categoryId)}」的二级拆分`} onClick={() => onCategory(r.categoryId)} />
                </TableCell>
                <TableCell>
                  <CellLabel>各周</CellLabel>
                  <Spark weeks={d.weeks} values={r.weekly} />
                </TableCell>
                <TableCell className="text-right font-medium tabular-nums">
                  <CellLabel>合计</CellLabel>
                  {num(r.total)}
                </TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">
                  <CellLabel>占比</CellLabel>
                  {Math.round((r.total / total) * 100)}%
                </TableCell>
                <TableCell className="pr-0 text-right">
                  <CellLabel>环比</CellLabel>
                  <Change total={r.total} prev={r.prevTotal} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </VocPanel>
  );
}

function spikeName(s: VocSpike, names: VocNames) {
  return `${names.category(s.categoryId)} · ${s.productId ? names.product(s.productId) : "全部产品"}`;
}

function SpikePanel({ d, names, onEvidence }: Props) {
  const lastIndex = d.spikeWeekIndex ?? lastFullWeek(d.weeks);
  const last = lastIndex >= 0 ? d.weeks[lastIndex] : null;
  const list = [...d.spikes].sort((a, b) => (a.state === b.state ? b.count - a.count : a.state === "confirm" ? -1 : 1));
  return (
    <VocPanel className="@container">
      <PanelHead
        icon={TrendingUpIcon}
        title="突增"
        description={
          last
            ? `最近整周（${last.start} 至 ${weekEnd(last)}）段数 ≥ ${VOC_SPIKE.minCount} 且 ≥ 前 ${VOC_SPIKE.baseline} 周平均的 ${VOC_SPIKE.multiple} 倍算突增；连续 ${VOC_SPIKE.confirm} 周都算标「确认」，只有最近整周标「观察」。${d.weeks.every(isFullWeek) ? "" : "被所选日期截掉、不满 7 天的周不判断突增。"}`
            : `突增按满 7 天的整周判断，所选日期里没有完整的一周，不判断突增。`
        }
      />
      {!last ? null : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">最近整周没有突增。</p>
      ) : (
        <ul className="-my-3 grid grid-cols-1 gap-x-8 @4xl:grid-cols-2" aria-label="突增">
          {list.map((s) => (
            <li key={`${s.categoryId}:${s.productId ?? "*"}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-3 first:border-t-0 @4xl:[&:nth-child(2)]:border-t-0">
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <SpikeTag state={s.state} />
                  <Clip text={spikeName(s, names)} />
                </span>
                <span className="text-xs text-pretty text-muted-foreground tabular-nums">
                  最近整周 <span className="font-medium text-foreground">{num(s.count)}</span> 段，前 {VOC_SPIKE.baseline} 周平均 {s.base} 段
                </span>
              </div>
              <Button variant="outline" size="sm" aria-label={`看「${spikeName(s, names)}」最近整周的原文`} onClick={() => onEvidence({ categoryId: s.categoryId, productId: s.productId ?? undefined, week: lastIndex })}>
                看原文
              </Button>
            </li>
          ))}
        </ul>
      )}
    </VocPanel>
  );
}

function MatrixPanel({ d, names, onEvidence }: Props) {
  const cats = d.categories
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, MATRIX_CATEGORIES)
    .map((r) => r.categoryId);
  // 认出的产品按段数从多到少，未识别产品放最后一行
  const products = d.products.filter((p) => p.total > 0).sort((a, b) => (a.productId === null ? 1 : b.productId === null ? -1 : b.total - a.total));
  const max = Math.max(1, ...products.flatMap((p) => cats.map((c) => p.byCategory[c] ?? 0)));
  const spikeOf = (productId: string | null, categoryId: string) => (productId ? d.spikes.find((s) => s.productId === productId && s.categoryId === categoryId) : undefined);
  const hidden = d.categories.filter((r) => r.total > 0).length - cats.length;

  return (
    <VocPanel className="@container">
      <PanelHead
        icon={LayoutGridIcon}
        title="产品 × 问题类别"
        description={`每格是这个产品这类问题的段数，颜色越深段数越多；某个产品的格子单独深是单品问题，整列都深是共性问题。点格子看原文。${hidden > 0 ? `只列段数最多的 ${MATRIX_CATEGORIES} 类，另有 ${hidden} 类在「问题类别」里看。` : ""}`}
      />
      {products.length === 0 || cats.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
      ) : (
        <>
          <Table className="border-separate border-spacing-1">
            <TableHeader>
              <TableRow className="border-0">
                <TableHead className={cn(STICKY, "min-w-24 @3xl:min-w-32")}>产品</TableHead>
                {cats.map((c) => (
                  <TableHead key={c} className="max-w-32 min-w-20 text-center whitespace-normal @3xl:min-w-24">
                    <Clip text={names.category(c)} className="text-xs" />
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((p) => (
                <TableRow key={p.productId ?? VOC_NO_PRODUCT} className="border-0 hover:bg-transparent">
                  <TableHead scope="row" className={cn(STICKY, "max-w-28 font-normal whitespace-normal @3xl:max-w-48")}>
                    <Clip text={names.product(p.productId)} className={cn("text-sm", p.productId === null ? "text-muted-foreground" : "text-foreground")} />
                  </TableHead>
                  {cats.map((c) => {
                    const v = p.byCategory[c] ?? 0;
                    const s = spikeOf(p.productId, c);
                    const label = `${names.product(p.productId)} · ${names.category(c)}：${v} 段${s ? `，突增${s.state === "confirm" ? "确认" : "观察"}` : ""}`;
                    return (
                      <TableCell key={c} className="p-0">
                        {v === 0 ? (
                          <span className="flex h-11 items-center justify-center rounded-md bg-muted text-sm text-muted-foreground tabular-nums">0</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`${label}，查看原文`}
                            onClick={() => onEvidence({ categoryId: c, productId: p.productId ?? VOC_NO_PRODUCT })}
                            className={cn(
                              "focus-ring flex h-11 w-full items-center justify-center rounded-md text-sm tabular-nums transition-opacity duration-(--semantic-motion-duration-fast) hover:opacity-80",
                              s && (s.state === "confirm" ? "ring-2 ring-destructive" : "ring-2 ring-(--semantic-color-feedback-warning)"),
                            )}
                            style={{ backgroundColor: heat(v, max) }}
                          >
                            {num(v)}
                          </button>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-3 rounded-sm ring-2 ring-destructive" aria-hidden />
              确认的突增
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-3 rounded-sm ring-2 ring-(--semantic-color-feedback-warning)" aria-hidden />
              观察中的突增
            </span>
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <span className="size-3 rounded-sm" style={{ backgroundColor: heat(max, max) }} aria-hidden />
              最深一格 {num(max)} 段
            </span>
          </p>
        </>
      )}
    </VocPanel>
  );
}
