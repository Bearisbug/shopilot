"use client";

// 分析·问题的「矩阵」拆法（voc2 方案 §5.2）：行是产品、列是全部问题类别，格子里是问题率（‰）。
// 热力格用一个色相由浅到深的四档，按这张表里够样本的最高问题率分档；数字始终是文字色。确认突增描实线边，观察中描虚线边；
// 样本少的格子不上色、数字变灰；发货不够算不了问题率的格子写段数。点格子打开这一格的详情抽屉。
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VOC_NO_PRODUCT } from "@/contracts/voc";
import type { VocIssueList, VocIssueRow } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { MetricLabel } from "./metric-label";
import type { VocCtx } from "./voc-ctx";
import { baseText, ratioText, rateText } from "./voc-fmt";
import { STATE_LABEL } from "./voc-tags";
import { VocPanel } from "./voc-parts";

/** 色阶四档：系列色和卡片底色按 12%、26%、40%、54% 混（相邻两档的明度差不小于 0.06，最深一档上文字对比度亮色 7.5、暗色 5.1） */
const STEPS = [
  "bg-[color-mix(in_oklab,var(--semantic-color-data-viz-series-1)_12%,var(--card))]",
  "bg-[color-mix(in_oklab,var(--semantic-color-data-viz-series-1)_26%,var(--card))]",
  "bg-[color-mix(in_oklab,var(--semantic-color-data-viz-series-1)_40%,var(--card))]",
  "bg-[color-mix(in_oklab,var(--semantic-color-data-viz-series-1)_54%,var(--card))]",
] as const;

/** 问题率落在第几档（0 起）；0 不上色 */
export const heatStep = (value: number, max: number) => (value <= 0 || max <= 0 ? -1 : Math.min(STEPS.length - 1, Math.floor((value / max) * STEPS.length)));

const productKey = (r: VocIssueRow) => r.key.split(":")[2] ?? VOC_NO_PRODUCT;
const shaded = (r: VocIssueRow) => r.measure.basis === "rate" && r.measure.reliability === "ok" && r.measure.value !== null;

export function IssueMatrix({ ctx, list }: { ctx: VocCtx; list: VocIssueList }) {
  const { params, names } = ctx;
  const columns = list.columns ?? [...new Set(list.rows.map((r) => r.categoryId).filter((x): x is string => x !== null))];
  const products = [...new Set(list.rows.map(productKey))];
  const cell = new Map(list.rows.map((r) => [`${productKey(r)}:${r.categoryId}`, r]));
  const max = Math.max(0, ...list.rows.filter(shaded).map((r) => r.measure.value as number));
  const bounds = STEPS.map((_, i) => (max * (i + 1)) / STEPS.length);
  return (
    <VocPanel>
      <p className="mb-3 text-sm text-(--semantic-color-text-secondary)">
        格子里是
        <MetricLabel metric="rate" weeks={list.period.weeks} />
        （‰），点格子看这个产品这类问题的详情。
      </p>
      <Table className="border-separate border-spacing-0.5">
        <TableHeader className="[&_tr]:border-0">
          <TableRow className="border-0">
            <TableHead className="sticky left-0 z-10 bg-card pl-0">产品</TableHead>
            {columns.map((c) => (
              <TableHead key={c} className="max-w-28 min-w-20 px-1 text-center align-bottom whitespace-normal">
                <button type="button" aria-label={`看「${names.category(c)}」的详情`} onClick={() => params.openDetail(`cat:${c}`)} className="focus-ring line-clamp-2 w-full rounded-sm [overflow-wrap:anywhere] hover:text-foreground">
                  {names.category(c)}
                </button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((p) => (
            <TableRow key={p} className="border-0">
              <TableHead scope="row" className="sticky left-0 z-10 max-w-44 min-w-28 bg-card pl-0 text-foreground whitespace-normal">
                <button type="button" aria-label={`看${names.product(p)}的详情`} onClick={() => params.openDetail(`product:${p}`)} className="focus-ring line-clamp-2 rounded-sm text-left underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-foreground">
                  {names.product(p)}
                </button>
              </TableHead>
              {columns.map((c) => {
                const r = cell.get(`${p}:${c}`);
                return (
                  <TableCell key={c} className="p-0">
                    {r ? <Cell r={r} max={max} onOpen={() => params.openDetail(r.key)} /> : <span className="flex h-9 items-center justify-center text-muted-foreground">—</span>}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ul aria-label="图例" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground tabular-nums">
        {max > 0 && (
          <li className="flex items-center gap-1.5">
            <span>问题率</span>
            {STEPS.map((cls, i) => (
              <span key={cls} className="inline-flex items-center gap-1">
                <span aria-hidden className={cn("size-3 rounded-sm", cls)} />
                {i === STEPS.length - 1 ? `${bounds[i - 1].toFixed(1)}‰ 以上` : `${i === 0 ? "0" : bounds[i - 1].toFixed(1)}–${bounds[i].toFixed(1)}‰`}
              </span>
            ))}
          </li>
        )}
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border-2 border-destructive" />
          实线边：确认突增
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border-2 border-dashed border-(--console-text-warning)" />
          虚线边：观察中
        </li>
        <li>灰字不上色：样本少</li>
        <li>写「N 段」：发货不够，算不了问题率</li>
      </ul>
    </VocPanel>
  );
}

function Cell({ r, max, onOpen }: { r: VocIssueRow; max: number; onOpen: () => void }) {
  const m = r.measure;
  const byRate = m.basis === "rate" && m.value !== null;
  const step = shaded(r) ? heatStep(m.value as number, max) : -1;
  const text = byRate ? (m.value as number).toFixed(1) : `${num(m.count)} 段`;
  const state = r.state === "confirm" || r.state === "observe" ? r.state : null;
  const facts = [
    byRate ? `问题率 ${rateText(m.value as number)}` : `${num(m.count)} 段（${m.note ?? "算不了问题率"}）`,
    m.base !== null ? `平时 ${baseText(m)}` : null,
    m.ratio !== null ? ratioText(m.ratio) : null,
    byRate ? `${num(m.count)} 段` : null,
    m.reliability === "low" ? `样本少${m.note ? `（${m.note}）` : ""}` : null,
    state ? STATE_LABEL[state] : null,
  ].filter(Boolean);
  if (m.count === 0) return <span className="flex h-9 items-center justify-center rounded-sm text-muted-foreground tabular-nums">0</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${r.name}：${facts.join("，")}`}
          onClick={onOpen}
          className={cn(
            "focus-ring flex h-9 w-full items-center justify-center rounded-sm border-2 border-transparent px-1.5 text-sm tabular-nums transition-[filter] hover:brightness-95 motion-reduce:transition-none",
            step >= 0 ? STEPS[step] : "hover:bg-muted",
            (m.reliability !== "ok" || !byRate) && "text-muted-foreground",
            state === "confirm" && "border-destructive",
            state === "observe" && "border-dashed border-(--console-text-warning)",
          )}
        >
          {text}
        </button>
      </TooltipTrigger>
      <TooltipContent className="tabular-nums">
        <p className="font-medium">{r.name}</p>
        <p>{facts.join(" · ")}</p>
      </TooltipContent>
    </Tooltip>
  );
}
