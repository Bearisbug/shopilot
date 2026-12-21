"use client";

// 提问的回答卡（voc2 方案 §7.4，API-VOC-038、039）：一句回答、一张图或表、最多三句原话、「我是这样理解的」、脚注。
// 数、图、表、原话都是程序按查询意图算出来的；改「我是这样理解的」里任何一个标签直接重算，不再调模型。
import { ArrowUpRightIcon, ChevronDownIcon, QuoteIcon, RotateCwIcon, ThumbsDownIcon, ThumbsUpIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { BrandChart, useBrandColors } from "@/components/charts/chart";
import { ErrorState, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PLATFORM_LABEL } from "@/components/voc/spike-report-content";
import { VOC_WEEK_OPTIONS, type VocOverview } from "@/contracts/voc";
import { VOC_ASK_GROUPS, VOC_ASK_METRICS, VOC_ASK_SHAPES, type VocAskAnswer, type VocAskIntent } from "@/contracts/voc-ai";
import { VOC_METRICS, type VocMetricKey } from "@/contracts/voc-metrics";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { askErrorText, useAskQuestion } from "./ask-box";
import { MetricLabel } from "./metric-label";
import type { VocCtx } from "./voc-ctx";
import { useAskAnswer, useAskFeedback, useAskHistory, useAskRerun } from "./voc-data";
import { DASH, rateText } from "./voc-fmt";
import { evidencePatch, patchParams, type VocNames } from "./voc-lib";
import { weeksName } from "./voc-range";
import { LowTag } from "./voc-tags";

type AskMetric = (typeof VOC_ASK_METRICS)[number];
type AskGroup = (typeof VOC_ASK_GROUPS)[number];
type AskTable = NonNullable<VocAskAnswer["table"]>;
type AskRow = AskTable["rows"][number];
type ChipField = VocAskAnswer["chips"][number]["field"];

/** 口径表里有的指标用口径表的名字，其余几个在这里起名 */
const METRIC_EXTRA: Partial<Record<AskMetric, string>> = { appeal: "诉求", rival: "竞品", scene: "使用场景", spike: "突增", quotes: "原话", concern: "售前顾虑" };
export const askMetricName = (m: AskMetric) => (VOC_METRICS as Partial<Record<string, { name: string }>>)[m]?.name ?? METRIC_EXTRA[m] ?? m;
export const ASK_GROUP_NAME: Record<AskGroup, string> = {
  none: "不分组",
  week: "按周",
  category: "按类别",
  subcategory: "按二级",
  product: "按产品",
  sku: "按 SKU",
  market: "按市场",
  shop: "按店铺",
  appeal: "按诉求",
  feature: "按功能",
  need: "按需求",
  rival: "按竞品",
  concern: "按顾虑",
  scene: "按场景",
  productCategory: "按类目",
};
const FALLBACK_QUESTIONS = ["上周退款最多的是哪个产品", "近 4 周买家抱怨最多的功能", "近 8 周的问题率"];
const UUID = /^[0-9a-f-]{36}$/i;

/** 站内换地址：只换查询串，页面状态跟着地址变，后退回到原来那一屏 */
const go = (href: string) => window.history.pushState(null, "", href);
const withParams = (href: string, patch: Record<string, string | null>) => {
  const [path, qs = ""] = href.split("?");
  return `${path}?${patchParams(new URLSearchParams(qs), patch)}`;
};

/** 回答对应的原话列表地址：接口给了就用它；没给时落到「在分析里打开」的那一屏，再按意图里的限定打开原话列表 */
export function askEvidenceHref(a: VocAskAnswer, current: string, segmentId?: string): string {
  const f = a.intent?.filters;
  const limits =
    a.links.evidence || !f
      ? { ev: "1" }
      : evidencePatch({ categoryId: f.categoryIds[0], subcategoryId: f.subcategoryIds[0], productId: f.productIds[0], market: f.markets[0], shopId: f.shopIds[0], appeal: f.appeal ?? undefined, attitude: f.attitude ?? undefined });
  return withParams(a.links.evidence ?? a.links.explore ?? current, { ...limits, d: null, item: null, seg: segmentId ?? null, ask: a.id });
}

/** 按单位写一个值：‰ 留一位小数，元写 ¥，其余是「数 单位」；文字原样，空值写「—」 */
export function askValueText(v: string | number | null | undefined, unit: string | null): string {
  if (v === null || v === undefined) return DASH;
  if (typeof v === "string") return v;
  if (unit === "‰") return rateText(v);
  if (unit === "%") return `${v}%`;
  if (unit === "元") return `¥${num(v)}`;
  return unit ? `${num(v)} ${unit}` : num(v);
}

type Choice = { key: string; label: string; next: VocAskIntent };
type Chip = { field: ChipField; label: string; value: string; current: string; choices: Choice[] };

/** 「我是这样理解的」六个标签：接口给了文字就用接口的，没给的按意图补上；每个标签带可选项和选了以后的意图 */
export function askChips(a: VocAskAnswer, d: VocOverview, names: VocNames): Chip[] {
  const intent = a.intent;
  if (!intent || !intent.supported || !intent.metric) return [];
  const given = new Map(a.chips.map((c) => [c.field, c]));
  const f = intent.filters;
  const set = (patch: Partial<VocAskIntent["filters"]>): VocAskIntent => ({ ...intent, filters: { ...f, ...patch } });
  const metric = intent.metric;
  const group = intent.group ?? "none";
  const period = intent.period;
  const shop = d.filters.shops?.find((s) => s.id === f.shopIds[0]);
  // 标签名固定（时间、范围……）；接口给的 label 是这一项的显示文字，value 是代码，不显示
  const chip = (field: ChipField, label: string, value: string, current: string, choices: Choice[]): Chip => ({ field, label, value: given.get(field)?.label ?? value, current, choices });
  return [
    chip(
      "period",
      "时间",
      !period ? "默认时段" : "weeks" in period ? weeksName(period.weeks) : "month" in period ? period.month : `${period.from} 至 ${period.to}`,
      period && "weeks" in period ? `w${period.weeks}` : "",
      VOC_WEEK_OPTIONS.map((n) => ({ key: `w${n}`, label: weeksName(n), next: { ...intent, period: { weeks: n } } })),
    ),
    chip("scope", "范围", shop ? shop.name : f.markets[0] ? names.market(f.markets[0]) : "全部店铺", shop ? "" : (f.markets[0] ?? "all"), [
      { key: "all", label: "全部店铺", next: set({ markets: [], shopIds: [] }) },
      ...d.filters.markets.map((m) => ({ key: m.code, label: m.label, next: set({ markets: [m.code], shopIds: [] }) })),
    ]),
    chip("product", "产品", f.productIds[0] ? names.product(f.productIds[0]) : "全部产品", f.productIds[0] ?? "all", [
      { key: "all", label: "全部产品", next: set({ productIds: [] }) },
      ...d.filters.products.map((p) => ({ key: p.id, label: p.name, next: set({ productIds: [p.id] }) })),
    ]),
    chip("category", "类别", f.categoryIds[0] ? names.category(f.categoryIds[0]) : "全部类别", f.categoryIds[0] ?? "all", [
      { key: "all", label: "全部类别", next: set({ categoryIds: [], subcategoryIds: [] }) },
      ...d.filters.categories.map((c) => ({ key: c.id, label: c.name, next: set({ categoryIds: [c.id], subcategoryIds: [] }) })),
    ]),
    chip(
      "metric",
      "指标",
      askMetricName(metric),
      metric,
      VOC_ASK_METRICS.map((m) => ({
        key: m,
        label: askMetricName(m),
        next: {
          ...intent,
          metric: m,
          group: VOC_ASK_SHAPES[m].includes(group) ? group : VOC_ASK_SHAPES[m][0],
          // 突增、原话不能两段对比
          compare: m === "spike" || m === "quotes" ? null : intent.compare,
          // 诉求、态度的限定只对原来的指标有意义
          filters: { ...f, appeal: m === "intent" || m === "appeal" ? f.appeal : null, attitude: m === "feature" ? f.attitude : null },
        },
      })),
    ),
    chip(
      "group",
      "分组",
      ASK_GROUP_NAME[group],
      group,
      VOC_ASK_SHAPES[metric].map((g) => ({ key: g, label: ASK_GROUP_NAME[g], next: { ...intent, group: g, compare: g === "week" ? null : intent.compare } })),
    ),
    // 接口给的 label 是要显示的文字（阶段、场景、对比的那段等），value 是代码
    ...a.chips.filter((c) => c.field === "other").map((c) => ({ field: c.field, label: "另外", value: c.label, current: "", choices: [] })),
  ];
}

/** 拿不准的那一项选定以后的意图：按编号落到产品、类别、市场、店铺或二级上 */
export function resolveAmbiguous(intent: VocAskIntent, index: number, id: string, d: VocOverview): VocAskIntent {
  const f = intent.filters;
  const filters = d.filters.products.some((p) => p.id === id)
    ? { ...f, productIds: [id] }
    : d.filters.categories.some((c) => c.id === id)
      ? { ...f, categoryIds: [id] }
      : d.filters.markets.some((m) => m.code === id)
        ? { ...f, markets: [id] }
        : d.filters.shops?.some((s) => s.id === id)
          ? { ...f, shopIds: [id] }
          : UUID.test(id)
            ? { ...f, subcategoryIds: [id] }
            : f;
  return { ...intent, filters, ambiguous: intent.ambiguous.filter((_, i) => i !== index) };
}

const BAR_ROWS = 10;
const textColumn = (t: AskTable) => t.columns.find((c) => !c.numeric);
const valueColumn = (t: AskTable) => t.columns.find((c) => c.numeric);

/** 同一基线的横向排行条：最多 10 行，名称在左、数值写在条的右边 */
function BarList({ table, unit, onOpen }: { table: AskTable; unit: string; onOpen: (href: string) => void }) {
  const name = textColumn(table);
  const value = valueColumn(table);
  if (!name || !value) return null;
  const rows = table.rows.slice(0, BAR_ROWS);
  const max = Math.max(0, ...rows.map((r) => (typeof r[value.key] === "number" ? (r[value.key] as number) : 0)));
  return (
    <ol className="grid max-w-3xl grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-x-3 gap-y-2 text-sm">
      {rows.map((r, i) => {
        const v = r[value.key];
        const label = String(r[name.key] ?? DASH);
        return (
          <li key={i} className="col-span-full grid grid-cols-subgrid items-center">
            {r.href ? (
              <button type="button" title={label} className="focus-ring truncate rounded-sm text-left underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 hover:decoration-foreground" onClick={() => onOpen(r.href as string)}>
                {label}
              </button>
            ) : (
              <span title={label} className="truncate">
                {label}
              </span>
            )}
            <span aria-hidden className="block h-2.5">
              {typeof v === "number" && v > 0 && <span className="block h-full min-w-0.5 rounded-r-sm bg-(--semantic-color-data-viz-series-1)" style={{ width: `${(v / (max || 1)) * 100}%` }} />}
            </span>
            <span className="text-right tabular-nums">{askValueText(v, value.unit ?? unit)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** 按周的折线：一根纵轴；系列不超过 4 条，按固定顺序取色，名称在图例里 */
function LineView({ series, unit, question }: { series: NonNullable<NonNullable<VocAskAnswer["view"]>["series"]>; unit: string; question: string }) {
  const colors = useBrandColors();
  const shown = series.slice(0, 4);
  const height = 200;
  if (!shown.length) return null;
  if (!colors) return <div style={{ height }} className="max-w-3xl rounded-md bg-muted motion-safe:animate-pulse" aria-hidden />;
  const labels = shown[0].points.map((p) => p.x);
  const inline = unit === "‰" || unit === "%" ? unit : "";
  const tick = { color: colors.muted, font: { size: 12 } };
  const label = `${question}：${shown.map((s) => `${s.name} ${s.points.map((p) => `${p.x} ${askValueText(p.y, unit)}`).join("，")}`).join("；")}`;
  return (
    <div className="grid max-w-3xl min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      {shown.length > 1 && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {shown.map((s, i) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ backgroundColor: colors.series[i] }} />
              {s.name}
            </span>
          ))}
        </p>
      )}
      <BrandChart
        type="line"
        height={height}
        label={label}
        data={{
          labels,
          datasets: shown.map((s, i) => ({ label: s.name, data: s.points.map((p) => p.y), borderColor: colors.series[i], backgroundColor: colors.series[i], borderWidth: 2, pointRadius: 4, pointHoverRadius: 5, tension: 0.25 })),
        }}
        options={{
          interaction: { mode: "index", intersect: false },
          scales: {
            x: { grid: { display: false }, border: { display: false }, ticks: tick },
            y: { grid: { color: colors.border }, border: { display: false }, beginAtZero: true, ticks: { ...tick, callback: (v) => `${v}${inline}` } },
          },
          plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}：${c.parsed.y === null ? "算不了" : askValueText(c.parsed.y, unit)}` } } },
        }}
      />
    </div>
  );
}

/** 两段对比：每行两根条，上面是本期（主色）、下面是对比的那段（灰），同一基线；右边写数，名称旁写变化 */
function CompareView({ view, table, onOpen }: { view: NonNullable<VocAskAnswer["view"]>; table: AskTable | null; onOpen: (href: string) => void }) {
  const [cur, other] = view.series ?? [];
  if (!cur || !other) return null;
  const max = Math.max(0, ...[...cur.points, ...other.points].map((p) => p.y ?? 0));
  const bar = (y: number | null, color: string) => <span aria-hidden className="block h-2.5">{y !== null && y > 0 && <span className={cn("block h-full min-w-0.5 rounded-r-sm", color)} style={{ width: `${(y / (max || 1)) * 100}%` }} />}</span>;
  const swatch = (name: string, color: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("size-2.5 rounded-xs", color)} />
      {name}
    </span>
  );
  const A = "bg-(--semantic-color-data-viz-series-1)";
  const B = "bg-muted-foreground/35";
  return (
    <div className="grid max-w-3xl min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {swatch(cur.name, A)}
        {swatch(other.name, B)}
      </p>
      <ol className="grid gap-3">
        {cur.points.map((p, i) => {
          const row = table?.rows[i];
          const change = row?.change;
          return (
            <li key={i} className="grid min-w-0 gap-1">
              <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
                {row?.href ? (
                  <button type="button" title={p.x} className="focus-ring truncate rounded-sm text-left underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 hover:decoration-foreground" onClick={() => onOpen(row.href as string)}>
                    {p.x}
                  </button>
                ) : (
                  <span title={p.x} className="truncate">
                    {p.x}
                  </span>
                )}
                {change && <span className="shrink-0 font-medium tabular-nums">{change}</span>}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                {bar(p.y, A)}
                <span className="text-right" aria-label={`${cur.name}：${askValueText(p.y, view.unit)}`}>
                  {askValueText(p.y, view.unit)}
                </span>
                {bar(other.points[i]?.y ?? null, B)}
                <span className="text-right text-muted-foreground" aria-label={`${other.name}：${askValueText(other.points[i]?.y, view.unit)}`}>
                  {askValueText(other.points[i]?.y, view.unit)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** 一个数（或几个并列的数）：一行一个数的表，每行一块；只有一行时每个数字列一块 */
function StatBlocks({ table }: { table: AskTable }) {
  const name = textColumn(table);
  const value = valueColumn(table);
  const numeric = table.columns.filter((c) => c.numeric);
  const blocks =
    name && value && table.rows.length > 1
      ? table.rows.slice(0, 4).map((r) => ({ label: String(r[name.key] ?? ""), text: askValueText(r[value.key], value.unit) }))
      : table.rows[0]
        ? numeric.slice(0, 4).map((c) => ({ label: c.label, text: askValueText(table.rows[0][c.key], c.unit) }))
        : [];
  if (!blocks.length) return null;
  return (
    <dl className="grid max-w-3xl grid-cols-2 gap-x-group gap-y-item sm:grid-cols-4">
      {blocks.map((b) => (
        <div key={b.label} className="grid min-w-0 content-start gap-0.5">
          <dt className="type-note [overflow-wrap:anywhere]">{b.label}</dt>
          <dd className="text-2xl leading-8 font-semibold tabular-nums [overflow-wrap:anywhere]">{b.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** ‰、% 跟着数字写；「段」「次」「单」「元」这类单位写在表头，格子里只有数 */
const inCell = (unit: string | null) => unit === "‰" || unit === "%";

function AnswerTable({ table, onOpen }: { table: AskTable; onOpen: (href: string) => void }) {
  const first = table.columns[0]?.key;
  return (
    <div className="max-w-3xl min-w-0 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {table.columns.map((c) => {
              const title = c.unit && !inCell(c.unit) ? `${c.label}（${c.unit}）` : c.label;
              return (
                <TableHead key={c.key} numeric={c.numeric}>
                  {c.metric && c.metric in VOC_METRICS ? <MetricLabel metric={c.metric as VocMetricKey}>{title}</MetricLabel> : title}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.rows.map((r: AskRow, i) => (
            <TableRow key={i}>
              {table.columns.map((c) => {
                const text = askValueText(r[c.key], inCell(c.unit) ? c.unit : null);
                return (
                  <TableCell key={c.key} numeric={c.numeric} className={cn(!c.numeric && "max-w-64 whitespace-normal [overflow-wrap:anywhere]")}>
                    {c.key === first && r.href ? (
                      <button type="button" className="focus-ring rounded-sm text-left underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 hover:decoration-foreground" onClick={() => onOpen(r.href as string)}>
                        {text}
                      </button>
                    ) : (
                      text
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** 图或表：一个数是数字块，按周是折线，排行是横条，其余是表；图下面都能展开等价的表 */
function AnswerView({ a, onOpen }: { a: VocAskAnswer; onOpen: (href: string) => void }) {
  const [tableOpen, setTableOpen] = useState(false);
  const { view, table } = a;
  if (!view) return table ? <AnswerTable table={table} onOpen={onOpen} /> : null;
  if (view.type === "table") return table ? <AnswerTable table={table} onOpen={onOpen} /> : null;
  if (view.type === "stat") return table ? <StatBlocks table={table} /> : null;
  const chart =
    view.type === "compare" ? (
      <CompareView view={view} table={table} onOpen={onOpen} />
    ) : view.type === "line" ? (
      view.series?.length ? <LineView series={view.series} unit={view.unit} question={a.question} /> : null
    ) : table ? (
      <BarList table={table} unit={view.unit} onOpen={onOpen} />
    ) : null;
  // 排行条只有名称和一个数、又没超过 10 行时，条本身就是全部数据
  const more = table && (view.type === "line" || table.columns.length > 2 || table.rows.length > BAR_ROWS);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-item">
      {chart}
      {more && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-item">
          <Button variant="ghost" size="xs" aria-expanded={tableOpen} className="justify-self-start text-muted-foreground" onClick={() => setTableOpen((v) => !v)}>
            <ChevronDownIcon className={cn("transition-transform motion-reduce:transition-none", tableOpen && "rotate-180")} />
            {tableOpen ? "收起表格" : `看表格（${num(table.rows.length)} 行）`}
          </Button>
          {(tableOpen || !chart) && <AnswerTable table={table} onOpen={onOpen} />}
        </div>
      )}
    </div>
  );
}

function Quotes({ a, names, onOpen }: { a: VocAskAnswer; names: VocNames; onOpen: (segmentId?: string) => void }) {
  if (!a.quotes.length) return null;
  return (
    <section aria-label="买家原话" className="grid gap-item">
      <ul className="grid gap-x-group gap-y-item @3xl:grid-cols-3">
        {a.quotes.slice(0, 3).map((q) => (
          <li key={`${q.segmentId}:${q.messageId ?? ""}`} className="min-w-0">
            <blockquote className="border-l-2 border-(--semantic-color-text-link) pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
              <p dir="auto" className="line-clamp-4 whitespace-pre-line">
                {q.text}
              </p>
              {q.translation && q.translation !== q.text && <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-muted-foreground">{q.translation}</p>}
              <footer className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span>{PLATFORM_LABEL[q.platform]}</span>
                <span>{names.market(q.market)}</span>
                <span>{q.shopName}</span>
                <span>{q.day.slice(5)}</span>
                <button type="button" className="focus-ring rounded-sm font-medium text-(--semantic-color-text-link)" onClick={() => onOpen(q.segmentId)}>
                  看整段对话
                </button>
              </footer>
            </blockquote>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="xs" className="justify-self-start text-muted-foreground" onClick={() => onOpen()}>
        <QuoteIcon />
        看这组的全部原话
      </Button>
    </section>
  );
}

/** 「我是这样理解的」：每个标签点开换一个值，换了就重算 */
function Understanding({ chips, busy, onChange }: { chips: Chip[]; busy: boolean; onChange: (next: VocAskIntent) => void }) {
  if (!chips.length) return null;
  return (
    <section aria-label="我是这样理解的" className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <h3 className="type-note me-1">我是这样理解的</h3>
      {chips.map((c) =>
        c.choices.length === 0 ? (
          <span key={`${c.field}:${c.label}`} className="inline-flex h-7 items-center gap-1 rounded-sm bg-well px-2 text-xs">
            <span className="text-muted-foreground">{c.label}</span>
            {c.value}
          </span>
        ) : (
          <DropdownMenu key={c.field}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="xs" disabled={busy} aria-label={`${c.label}：${c.value}，点开改`} className="max-w-full font-normal">
                <span className="text-muted-foreground">{c.label}</span>
                <span className="truncate">{c.value}</span>
                <ChevronDownIcon className="opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
              <DropdownMenuRadioGroup value={c.current} onValueChange={(key) => key !== c.current && onChange((c.choices.find((x) => x.key === key) as Choice).next)}>
                {c.choices.map((x) => (
                  <DropdownMenuRadioItem key={x.key} value={x.key} className="max-w-72 [overflow-wrap:anywhere]">
                    {x.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      )}
      {busy && <Spinner aria-label="正在重算" className="text-muted-foreground" />}
    </section>
  );
}

function Suggestions({ items, busy, onAsk }: { items: string[]; busy: boolean; onAsk: (q: string) => void }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((s) => (
        <li key={s} className="min-w-0">
          <Button variant="outline" size="sm" disabled={busy} className="h-auto min-h-8 max-w-full py-1 text-left font-normal whitespace-normal [overflow-wrap:anywhere]" onClick={() => onAsk(s)}>
            {s}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function AnswerCard({ ctx, a }: { ctx: VocCtx; a: VocAskAnswer }) {
  const { params, d, names } = ctx;
  const history = useAskHistory();
  const rerun = useAskRerun();
  const feedback = useAskFeedback();
  const { submit, ask } = useAskQuestion(ctx);
  const [voted, setVoted] = useState<"up" | "down" | null>(null);
  const here = () => `${window.location.pathname}${window.location.search}`;
  const open = (href: string) => go(withParams(href, { ask: a.id }));
  const change = (intent: VocAskIntent) => rerun.mutate({ id: a.id, intent });
  const vote = (v: "up" | "down") => {
    setVoted(v);
    feedback.mutate({ id: a.id, feedback: v });
  };
  const suggestions = (a.suggestions.length ? a.suggestions : history.data?.suggested?.length ? history.data.suggested : FALLBACK_QUESTIONS).slice(0, 3);
  const reason = a.intent?.reason?.replace(/[。.]$/, "");
  const sentence = a.status === "unsupported" ? (reason ? `这个问题查不了：${reason}。可以这样问：` : `${a.sentence}可以这样问：`) : a.status === "empty" ? a.sentence || "这段时间没有符合的会话。" : a.sentence;
  const metrics = a.metrics.filter((m): m is VocMetricKey => m in VOC_METRICS);
  const busy = rerun.isPending;
  const failed = rerun.isError ? errorText(rerun.error) : ask.isError ? askErrorText(ask.error) : null;

  return (
    <Panel aria-label="提问的回答" aria-busy={busy || undefined} className="@container grid grid-cols-[minmax(0,1fr)] gap-group">
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <p className="type-note [overflow-wrap:anywhere]">{a.question}</p>
          <p aria-live="polite" className={cn("text-lg leading-7 font-semibold text-pretty [overflow-wrap:anywhere]", a.status !== "ok" && "text-base font-medium")}>
            {sentence}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="关掉这个回答" className="-me-1.5 -mt-1 shrink-0" onClick={params.closeAsk}>
          <XIcon />
        </Button>
      </div>

      {a.status === "ok" && (
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-group transition-opacity motion-reduce:transition-none", busy && "opacity-60")}>
          <AnswerView a={a} onOpen={open} />
          <Quotes a={a} names={names} onOpen={(segmentId) => go(askEvidenceHref(a, here(), segmentId))} />
        </div>
      )}
      {(a.status === "unsupported" || a.status === "empty") && <Suggestions items={suggestions} busy={ask.isPending} onAsk={(q) => submit(q)} />}
      {a.status === "failed" && (
        <div>
          <Button variant="outline" size="sm" disabled={ask.isPending} onClick={() => submit(a.question)}>
            <RotateCwIcon />
            再问一次
          </Button>
        </div>
      )}

      {a.intent?.supported &&
        a.intent.ambiguous.map((amb, i) => (
          <section key={amb.text} aria-label={`「${amb.text}」指的是哪个`} className="flex flex-wrap items-center gap-2 text-sm">
            <span>「{amb.text}」指的是哪个？</span>
            {amb.options.map((o) => (
              <Button key={o.id} variant="outline" size="sm" disabled={busy} className="font-normal" onClick={() => change(resolveAmbiguous(a.intent as VocAskIntent, i, o.id, d))}>
                {o.name}
              </Button>
            ))}
          </section>
        ))}
      {a.status !== "failed" && <Understanding chips={askChips(a, d, names)} busy={busy} onChange={change} />}
      {a.dropped.length > 0 && <p className="type-note [overflow-wrap:anywhere]">没认出：{a.dropped.join("、")}</p>}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      )}

      {a.status === "ok" && (
        <div className="flex flex-wrap items-center justify-between gap-x-group gap-y-item border-t border-line pt-3 text-xs text-muted-foreground">
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span>样本 {num(a.sample.segments)} 段</span>
            {a.sample.reliability === "low" && <LowTag why={a.sample.note} />}
            {a.sample.reliability === "none" && <span>{a.sample.note ?? "算不了"}</span>}
            {metrics.length > 0 && (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                口径
                {metrics.map((m) => (
                  <MetricLabel key={m} metric={m} />
                ))}
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1">
            {a.links.explore && (
              <Button variant="ghost" size="xs" onClick={() => go(withParams(a.links.explore as string, { ask: null }))}>
                <ArrowUpRightIcon />
                在分析里打开
              </Button>
            )}
            {voted ? (
              <span role="status" className="px-2">
                谢谢，已记下
              </span>
            ) : (
              <>
                <Button variant="ghost" size="xs" onClick={() => vote("up")}>
                  <ThumbsUpIcon />
                  有用
                </Button>
                <Button variant="ghost" size="xs" onClick={() => vote("down")}>
                  <ThumbsDownIcon />
                  没用
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

export function AskAnswer({ ctx, id }: { ctx: VocCtx; id: string }) {
  const answer = useAskAnswer(id);
  if (answer.data) return <AnswerCard key={id} ctx={ctx} a={answer.data} />;
  if (answer.isError)
    return (
      <Panel aria-label="提问的回答">
        <ErrorState
          error={answer.error}
          onRetry={() => answer.refetch()}
          action={
            <Button variant="outline" size="sm" onClick={ctx.params.closeAsk}>
              关掉
            </Button>
          }
        />
      </Panel>
    );
  return (
    <Panel aria-label="提问的回答" aria-busy className="grid gap-group">
      <div className="grid gap-2">
        <Skeleton className="h-4 w-56 max-w-full" />
        <Skeleton className="h-6 w-2/3" />
      </div>
      <div className="grid max-w-3xl gap-2">
        {[92, 70, 48, 30].map((w) => (
          <Skeleton key={w} className="h-4" style={{ width: `${w}%` }} />
        ))}
      </div>
      <Skeleton className="h-7 w-80 max-w-full" />
    </Panel>
  );
}
