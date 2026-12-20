"use client";

// 售后页签（PAGE-VOC，FLOW-VOC）：给客服组长看。先看变化，再看结构，再看产品：
// 四张统计卡 → ① 哪里变了（突增列表与详情、问题率前几位、分母说明）→ ② 问题结构（占比对前 4 周、「其他」的聚类建议）→ ③ 产品 × 问题类别（按问题率着色）→ 客户诉求。
// 点类别名打开二级抽屉（aftersale-facets.tsx，从那里再看原文），点格子或问题率前几位的名称打开格子抽屉。只读 API-VOC 概览的数据，不另算口径。
import { EyeIcon, LayoutGridIcon, LightbulbIcon, ListChecksIcon, MessageSquareTextIcon, PieChartIcon, TrendingUpIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { VOC_NO_PRODUCT, VOC_RATE_WINDOW, VOC_SHARE_DELTA_PP, VOC_SPIKE, type VocOverview, type VocQuery, type VocStructureRow } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CellSheet, type Cell } from "./cell-sheet";
import { ClusterDialog } from "./cluster-dialog";
import { SpikePanel, TeamSelect, spikeRule } from "./spike-panel";
import { CellLabel, Change, Clip, FigureStrip, NameButton, PanelHead, STACK, VocPanel } from "./voc-parts";
import { approxShare, cellName, fmtRate, pct, structureRows, type Evidence, type VocNames } from "./voc-lib";
import { spanText } from "./voc-range";
import { AppealsPanel, SubcategorySheet } from "./aftersale-facets";

/** 产品 × 类别矩阵最多列几类（按时段内段数取前几） */
const MATRIX_CATEGORIES = 6;
/** 矩阵横向滚动时产品名一列钉在左边；左侧补一条同底色的边，盖住格子间距里露出的内容 */
const STICKY = "sticky left-0 z-1 bg-card pl-0 shadow-[-0.25rem_0_0_var(--card)]";
/** 矩阵格子的底色：问题率越高模块色越深，最浅 6%、最深 52% */
const heat = (v: number, min: number, max: number) => `color-mix(in oklab, var(--semantic-color-dashboard-pink-solid) ${Math.round(6 + ((v - min) / (max - min || 1)) * 46)}%, transparent)`;
/** 占比写成一位小数的百分数；变化写成带正负号的百分点 */
const share = (n: number | null) => (n === null ? "—" : `${(n * 100).toFixed(1)}%`);
const delta = (pp: number | null) => (pp === null ? "—" : `${pp >= 0 ? "+" : "−"}${Math.abs(pp).toFixed(1)}`);

type Props = {
  d: VocOverview;
  names: VocNames;
  query: VocQuery;
  /** 管理员：能改类别交给哪个团队，能把聚类建议新建为问题类别 */
  canManage: boolean;
  onEvidence: (e: Evidence) => void;
};

export function AftersaleTab({ d, names, query, canManage, onEvidence }: Props) {
  const [cell, setCell] = useState<Cell | null>(null);
  const [clusters, setClusters] = useState(false);
  const [sub, setSub] = useState<string | null>(null);
  const t = d.totals;
  const confirmed = d.spikes.filter((s) => s.state === "confirm").length;
  const other = d.structure?.find((r) => d.filters.categories.find((c) => c.id === r.categoryId)?.builtin);
  const otherUp = other?.deltaPp !== null && other?.deltaPp !== undefined && other.deltaPp >= VOC_SHARE_DELTA_PP;
  const one = d.weeks.length === 1;
  return (
    <div className="@container flex flex-col gap-4">
      <FigureStrip
        label="售后概览"
        items={[
          {
            label: "去重后的问题会话",
            value: num(t.segments),
            note: (
              <>
                {t.prevSegments === null ? (
                  "前一段时间数据不够，不比"
                ) : (
                  <>
                    前 {spanText(d.weeks)} {num(t.prevSegments)} 段，<Change total={t.segments} prev={t.prevSegments} />
                  </>
                )}
                ；同一买家同一订单反复问只算一次{t.duplicates ? `，去掉了 ${num(t.duplicates)} 段` : ""}
              </>
            ),
            icon: MessageSquareTextIcon,
            hue: "pink",
          },
          { label: "确认的突增", value: confirmed, note: "推送给负责的团队，抄送组长；进周期复盘和判定当天的日报", icon: TrendingUpIcon, hue: "orange", tone: confirmed ? "error" : undefined },
          { label: "观察中", value: d.spikes.length - confirmed, note: "不推送、不加抽样，下周复看", icon: EyeIcon, hue: "teal" },
          {
            label: "「其他」占比",
            value: other ? share(other.share) : "—",
            note: other ? `前 ${VOC_SPIKE.baseline} 周 ${share(other.baseShare)}；升了说明分类该补` : "这段时间没有归到「其他」的问题",
            icon: PieChartIcon,
            hue: "purple",
            tone: otherUp ? "warn" : undefined,
          },
        ]}
      />
      <SpikePanel
        d={d}
        names={names}
        onEvidence={onEvidence}
        canManage={canManage}
        title={one ? "① 这周哪里变了" : "① 哪里变了"}
        description={`${spikeRule(d)}「确认」的按类别推给负责的团队，抄送组长。${one ? "" : "下面的问题率前几位按整段时间算。"}`}
      >
        <TopRates d={d} names={names} onCell={setCell} />
      </SpikePanel>
      <StructurePanel d={d} names={names} canManage={canManage} onCategory={setSub} onClusters={() => setClusters(true)} />
      <MatrixPanel d={d} names={names} onCell={setCell} />
      <CellSheet cell={cell} d={d} query={query} names={names} onClose={() => setCell(null)} onEvidence={onEvidence} />
      <ClusterDialog open={clusters} onOpenChange={setClusters} query={query} canManage={canManage} />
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

/** 问题率前几位（不含「其他」）与分母说明 */
function TopRates({ d, names, onCell }: { d: VocOverview; names: VocNames; onCell: (c: Cell) => void }) {
  const rows = d.topRates ?? [];
  const one = d.weeks.length === 1;
  const cov = d.coverage;
  return (
    <section className="@container mt-6 grid gap-2 border-t border-border pt-4" aria-label="问题率前几位">
      <h3 className="text-sm font-semibold">问题率前几位（每千单发货{one ? "" : "，取每周平均"}）</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有发货量够算问题率的产品。</p>
      ) : (
        <Table className={STACK.table}>
          <TableHeader className={STACK.head}>
            <TableRow>
              <TableHead className="w-[40%] pl-0">产品和问题类别</TableHead>
              <TableHead className="text-right">{one ? "本周" : "这段时间"}</TableHead>
              <TableHead className="text-right">前 {VOC_SPIKE.baseline} 周</TableHead>
              <TableHead className="text-right">倍数</TableHead>
              <TableHead className="pr-0 text-right">去重会话</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className={STACK.body}>
            {rows.map((x) => {
              const name = cellName(names, x.categoryId, x.productId);
              return (
                <TableRow key={`${x.productId}:${x.categoryId}`} className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
                  <TableCell className="col-span-full pl-0 whitespace-normal">
                    <NameButton text={name} label={`看「${name}」这一格`} onClick={() => onCell({ categoryId: x.categoryId, productId: x.productId })} />
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    <CellLabel>{one ? "本周" : "这段时间"}</CellLabel>
                    {fmtRate(x.rate)}‰
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">
                    <CellLabel>前 {VOC_SPIKE.baseline} 周</CellLabel>
                    {x.base === null ? "—" : `${fmtRate(x.base)}‰`}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <CellLabel>倍数</CellLabel>
                    {x.ratio === null ? "—" : fmtRate(x.ratio)}
                  </TableCell>
                  <TableCell className="pr-0 text-right tabular-nums">
                    <CellLabel>去重会话</CellLabel>
                    {num(x.count)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <p className="max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground tabular-nums">
        分母是该产品近 {VOC_RATE_WINDOW} 周平均每周发货订单。
        {cov && cov.shipped > 0 && `近 ${VOC_RATE_WINDOW} 周发货约 ${num(cov.shipped)} 单，对得上产品清单的 ${num(cov.mapped)} 单（${pct(cov.mapped / cov.shipped)}）；`}
        对不上的订单不进分母，它们的会话算「没认出产品」，只进问题结构。
        {cov && cov.approx > 0 && `${approxShare(cov.approx, cov.shipped)} 的发货订单（${num(cov.approx)} 单）缺发货时间，按下单日计。`}
      </p>
    </section>
  );
}

/** 占比条：本期一段模块色，竖线是前 4 周均值 */
function ShareBar({ value, base, max }: { value: number; base: number | null; max: number }) {
  const at = (v: number) => `${Math.min(100, (v / (max || 1)) * 100)}%`;
  return (
    <span className="relative block h-2 w-full min-w-16 rounded-full bg-muted" aria-hidden>
      <span className="absolute inset-y-0 left-0 rounded-full bg-(--semantic-color-dashboard-pink-solid)" style={{ width: at(value) }} />
      {base !== null && <span className="absolute -inset-y-1 w-0.5 rounded-full bg-(--semantic-color-text-primary)" style={{ left: at(base) }} />}
    </span>
  );
}

function StructurePanel({ d, names, canManage, onCategory, onClusters }: { d: VocOverview; names: VocNames; canManage: boolean; onCategory: (categoryId: string) => void; onClusters: () => void }) {
  const { rows, rest } = structureRows(d.structure ?? [], d.filters.categories);
  const one = d.weeks.length === 1;
  const max = Math.max(...rows.map((r) => Math.max(r.share, r.baseShare ?? 0)), rest?.share ?? 0, rest?.baseShare ?? 0);
  const category = (id: string) => d.filters.categories.find((c) => c.id === id);
  const other = rows.find((r) => category(r.categoryId)?.builtin);
  const t = d.totals;
  const cells = (r: Pick<VocStructureRow, "share" | "baseShare" | "deltaPp">, changed: boolean) => (
    <>
      <TableCell className="@max-3xl:hidden">
        <ShareBar value={r.share} base={r.baseShare} max={max} />
      </TableCell>
      <TableCell className="text-right font-medium tabular-nums">
        <CellLabel>{one ? "本周" : "这段时间"}</CellLabel>
        {share(r.share)}
      </TableCell>
      <TableCell className="text-right text-muted-foreground tabular-nums">
        <CellLabel>前 {VOC_SPIKE.baseline} 周</CellLabel>
        {share(r.baseShare)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <CellLabel>变化（百分点）</CellLabel>
        <span className="inline-flex items-center justify-end gap-2">
          {delta(r.deltaPp)}
          {changed && <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">变了</Badge>}
        </span>
      </TableCell>
    </>
  );
  return (
    <VocPanel className="@container">
      <PanelHead
        icon={ListChecksIcon}
        title="② 问题结构"
        description={`问题类别的占比，${one ? `本周对前 ${VOC_SPIKE.baseline} 周均值` : `这段时间对开始前 ${VOC_SPIKE.baseline} 周的均值`}；变化达到 ${VOC_SHARE_DELTA_PP} 个百分点标「变了」。占比只说明结构变了：某类占比升，可能是它真变多，也可能是别的类变少，要回到问题率核对。点类别名看二级拆分和原文。`}
      />
      {rows.length === 0 && !rest ? (
        <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
      ) : (
        <>
          <Table className={STACK.table}>
            <TableHeader className={STACK.head}>
              <TableRow>
                <TableHead className="w-[30%] pl-0">问题类别</TableHead>
                <TableHead className="w-1/5">
                  <span className="sr-only">占比条，竖线是前 {VOC_SPIKE.baseline} 周均值</span>
                </TableHead>
                <TableHead className="text-right">{one ? "本周" : "这段时间"}</TableHead>
                <TableHead className="text-right">前 {VOC_SPIKE.baseline} 周</TableHead>
                <TableHead className="text-right">变化</TableHead>
                <TableHead className="pr-0 text-right">交给</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className={STACK.body}>
              {rows.map((r) => {
                const c = category(r.categoryId);
                return (
                  <TableRow key={r.categoryId} className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
                    <TableCell className="col-span-full pl-0 whitespace-normal @3xl:min-w-32">
                      <NameButton text={names.category(r.categoryId)} label={`查看「${names.category(r.categoryId)}」的二级拆分`} onClick={() => onCategory(r.categoryId)} />
                    </TableCell>
                    {cells(r, r.changed)}
                    <TableCell className="pr-0 text-right">
                      <CellLabel>交给</CellLabel>
                      {c && <TeamSelect category={c} team={c.team} canManage={canManage} className="@3xl:ms-auto" />}
                    </TableCell>
                  </TableRow>
                );
              })}
              {rest && (
                <TableRow className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
                  <TableCell className="col-span-full pl-0 whitespace-normal text-(--semantic-color-text-secondary)">
                    其余 {rest.categoryIds.length} 类合计
                    <Clip text={rest.categoryIds.map((id) => names.category(id)).join("、")} className="block text-xs text-muted-foreground" />
                  </TableCell>
                  {cells(rest, false)}
                  <TableCell className="pr-0 text-right text-muted-foreground @max-3xl:hidden">—</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <p className="mt-2 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground">
            变化的单位是百分点。投诉与纠纷要单独处理，「其他」升了说明分类该补，所以这两类始终单独成行；变了的类也单独成行，其余合成一行。
          </p>
          {other && other.deltaPp !== null && other.deltaPp > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <LightbulbIcon className="size-4 text-muted-foreground" aria-hidden />
              <span>「其他」比前几周多了，可以按问题总结聚类，看看该补哪些问题类别。</span>
              <Button size="sm" variant="ghost" onClick={onClusters}>
                看聚类建议
              </Button>
            </div>
          )}
        </>
      )}
      <p className="mt-3 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground tabular-nums">
        已纠错 {num(t.corrected)} 段，其中 {num(t.excluded)} 段不是买家的问题，已从统计里剔除；还没提取问题 {num(t.unextracted)} 段，买家停止发言 30 分钟后由 AI 提取，提取后计入统计。
      </p>
    </VocPanel>
  );
}

function MatrixPanel({ d, names, onCell }: { d: VocOverview; names: VocNames; onCell: (c: Cell) => void }) {
  const cats = d.categories
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, MATRIX_CATEGORIES)
    .map((r) => r.categoryId);
  // 认出的产品按段数从多到少，未识别产品放最后一行
  const products = d.products.filter((p) => p.total > 0).sort((a, b) => (a.productId === null ? 1 : b.productId === null ? -1 : b.total - a.total));
  const rateOf = (p: (typeof products)[number], c: string) => p.rates?.[c] ?? null;
  const rates = products.flatMap((p) => cats.map((c) => rateOf(p, c))).filter((v): v is number => v !== null);
  const min = rates.length ? Math.min(...rates) : 0;
  const max = rates.length ? Math.max(...rates) : 0;
  const counted = products.some((p) => cats.some((c) => (p.byCategory[c] ?? 0) > 0 && rateOf(p, c) === null));
  // 格子描边：这一格的突增，或这一类整列偏高
  const spikeOf = (productId: string | null, categoryId: string) =>
    (productId ? d.spikes.find((s) => s.productId === productId && s.categoryId === categoryId) : undefined) ?? d.spikes.find((s) => s.productId === null && s.categoryId === categoryId && s.spread?.column);
  const hidden = d.categories.filter((r) => r.total > 0).length - cats.length;
  const one = d.weeks.length === 1;

  return (
    <VocPanel className="@container">
      <PanelHead
        icon={LayoutGridIcon}
        title="③ 按产品看"
        description={`每格是这个产品这类问题的问题率（每千单发货${one ? "" : "，取每周平均"}），颜色越深越高；某个产品的格子单独深是单品问题，整列都深是共性问题（物流商、政策、活动）。点格子看这一格的指标和原文。${hidden > 0 ? `只列段数最多的 ${MATRIX_CATEGORIES} 类，另有 ${hidden} 类在「问题结构」里看。` : ""}`}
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
                    const r = rateOf(p, c);
                    const s = spikeOf(p.productId, c);
                    const value = r === null ? `${num(v)} 段，发货不足算不了问题率` : `${fmtRate(r)}‰，${num(v)} 段`;
                    const label = `${names.product(p.productId)} · ${names.category(c)}：${value}${s ? `，突增${s.state === "confirm" ? "确认" : "观察"}` : ""}`;
                    return (
                      <TableCell key={c} className="p-0">
                        {v === 0 && r === null ? (
                          <span className="flex h-11 items-center justify-center rounded-md bg-muted text-sm text-muted-foreground tabular-nums">0</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`${label}，查看这一格`}
                            onClick={() => onCell({ categoryId: c, productId: p.productId })}
                            className={cn(
                              "focus-ring flex h-11 w-full items-center justify-center rounded-md text-sm tabular-nums transition-opacity duration-(--semantic-motion-duration-fast) hover:opacity-80",
                              r === null && "bg-muted text-muted-foreground",
                              s && (s.state === "confirm" ? "ring-2 ring-destructive" : "ring-2 ring-(--semantic-color-feedback-warning)"),
                            )}
                            style={r === null ? undefined : { backgroundColor: heat(r, min, max) }}
                          >
                            {r === null ? (
                              <>
                                {num(v)}
                                <span className="ms-0.5 text-xs">段</span>
                              </>
                            ) : (
                              fmtRate(r)
                            )}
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
            {rates.length > 0 && (
              <span className="tabular-nums">
                最浅 {fmtRate(min)}‰，最深 {fmtRate(max)}‰
              </span>
            )}
            {counted && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-sm bg-muted" aria-hidden />
                写「段」的灰格是发货不足、算不了问题率，只给段数
              </span>
            )}
          </p>
        </>
      )}
    </VocPanel>
  );
}
