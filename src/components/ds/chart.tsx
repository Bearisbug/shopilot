"use client";

import { BubbleController, Chart, RadarController, RadialLinearScale, type ActiveElement, type ChartData, type ChartOptions, type ChartType, type Plugin, type ScriptableScaleContext } from "chart.js";
import { animate } from "motion/react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BrandChart } from "@/components/charts/chart";
import { chartPick, chartRamp, inkOn, mix } from "@/lib/chart-ramp";
import { isDark, subscribeTheme, useDark } from "@/lib/ds-theme";
import { layoutGraph } from "@/lib/graph-layout";
import { squarify } from "@/lib/treemap";
import { cn } from "@/lib/utils";
import { PETAL } from "./chart-petal";
import { TILE, type Tile } from "./chart-tile";
import { IconButton, TextLink } from "./controls";
import { BarList, BlockTitle, LACKING } from "./data";
import { useChartTip } from "./tip";

Chart.register(RadarController, BubbleController, RadialLinearScale);

/* 设计系统的图表：都用 Chart.js 画（components/charts/chart.tsx 负责注册和自适应），这里只管配色和样式。
   canvas 读不到 CSS 变量，所以从 .ds 上取值再传进去；取值改 theme.css，图跟着变 */
type Look = { dark: boolean; text: string; muted: string; line: string; font: string; mono: string };
let look: Look | null = null;

function read(): Look | null {
  const el = document.querySelector(".ds");
  if (!el) return null;
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return { dark: isDark(), text: v("--foreground"), muted: v("--muted-foreground"), line: v(isDark() ? "--border" : "--ui-track"), font: cs.fontFamily, mono: v("--aui-font-mono") };
}
const snapshot = () => (look && look.dark === isDark() ? look : (look = read()));
/** 明暗切换、字体下载完都再画一遍：canvas 里的颜色和字不会自己换 */
function subscribe(notify: () => void) {
  let on = true;
  const off = subscribeTheme(notify);
  document.fonts.ready.then(() => {
    if (!on) return;
    look = read();
    notify();
  });
  return () => {
    on = false;
    off();
  };
}
const useLook = () => useSyncExternalStore(subscribe, snapshot, () => null);

/** 图表颜色：所在模块指定了 --ui-chart 就从里面取；没有就按主色算出 count 个深浅，浅色页从深到浅，暗色页从亮到暗。ref 挂在图表外框上，用来取那里的变量。
 *  line 是画成细线的图：暗色下纯黑的线看不清，换成 --ui-solid */
function useRamp(count: number, line = false) {
  const dark = useDark();
  const [el, setEl] = useState<HTMLElement | null>(null);
  // 变量有明暗两个值，切换后重新取
  const colors = useMemo(() => {
    if (!el) return [];
    const css = getComputedStyle(el);
    const chart = css.getPropertyValue("--ui-chart").trim();
    if (!chart) return chartRamp(css.getPropertyValue("--primary").trim(), count, dark);
    const palette = chart.split(/\s+/);
    if (line && dark) palette[0] = css.getPropertyValue("--ui-solid").trim();
    return chartPick(palette, count);
  }, [el, count, dark, line]);
  return [colors, setEl] as const;
}

/** 提示框由 tip.tsx 画，和下拉菜单同一套样式；这里只关掉 Chart.js 自带的 */
const tooltip = (external: ReturnType<typeof useChartTip>[0]) => ({ enabled: false, external });

/** 提示框里的色块 */
const swatch = (color = "") => ({ backgroundColor: color, borderColor: color });

/** Chart.js 的 Element 类型漏了 draw */
type Shape = { draw(ctx: CanvasRenderingContext2D): void };

/** 指到一个时，其他图形的不透明度 */
const DIM = 0.5;

/** 每张图此刻的不透明度，按组排；换目标时由 Motion 从现在的值过渡过去，快速划过会留下一串渐隐 */
type Levels = number[][];
const fades = new WeakMap<object, { now: Levels; goal: Levels; stop: () => void }>();
const sameShape = (a: Levels, b: Levels) => a.length === b.length && a.every((row, i) => row.length === b[i].length);

/** 此刻的不透明度；还没指过，或数据换了，就是静止时的值 */
function levels(chart: object, goal: Levels) {
  const now = fades.get(chart)?.now;
  return now && sameShape(now, goal) ? now : goal;
}

function fadeTo(chart: Pick<Chart, "draw">, rest: Levels, goal: Levels) {
  const last = fades.get(chart);
  if (String(last?.goal ?? rest) === String(goal)) return;
  last?.stop();
  const from = levels(chart, rest);
  const state = { now: from, goal, stop: () => {} };
  fades.set(chart, state);
  const run = animate(0, 1, {
    duration: 0.25,
    ease: "easeOut",
    onUpdate: (p) => {
      state.now = goal.map((row, g) => row.map((v, i) => from[g][i] + (v - from[g][i]) * p));
      chart.draw();
    },
  });
  state.stop = () => run.stop();
}

/** 通用规则：指到一根柱子、一块扇区、一片花瓣、一个圆，其他的降到 DIM。goal 给出每个图形该有多不透明，不写就是「没指到的都变淡」；折线和雷达一次读全部系列，不用 */
const dim = <T extends ChartType>(goal: (at: ActiveElement[], sizes: number[]) => Levels = (at, sizes) => sizes.map((n, set) => Array.from({ length: n }, (_, i) => (!at.length || at.some((a) => a.datasetIndex === set && a.index === i) ? 1 : DIM)))): Plugin<T> => {
  const sizes = (chart: Pick<Chart, "data">) => chart.data.datasets.map((d) => d.data.length);
  return {
    id: "dim",
    afterEvent(chart) {
      const c = chart as unknown as Chart;
      fadeTo(c, goal([], sizes(c)), goal(c.getActiveElements(), sizes(c)));
    },
    afterDestroy(chart) {
      fades.get(chart)?.stop();
      fades.delete(chart);
    },
    beforeDatasetsDraw(chart) {
      const now = levels(chart, goal([], sizes(chart as unknown as Chart)));
      // 先把变淡的图形底下擦干净，背后的横线不会透出来
      const { ctx } = chart;
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      for (const meta of chart.getSortedVisibleDatasetMetas()) meta.data.forEach((e, i) => now[meta.index][i] < 1 && (e as unknown as Shape).draw(ctx));
      ctx.restore();
    },
    beforeDatasetDraw(chart, { index, meta }) {
      const now = levels(chart, goal([], sizes(chart as unknown as Chart)))[index];
      if (now.every((v) => v === 1)) return;
      const { ctx } = chart;
      meta.data.forEach((e, i) => {
        ctx.save();
        ctx.globalAlpha = now[i];
        (e as unknown as Shape).draw(ctx);
        ctx.restore();
      });
      return false;
    },
  };
};
const DIM_DONUT = [dim<"doughnut">()];

type Series = { label: string; values: number[] };

/** 横轴的字超过这么多个就竖排，用等宽字 */
const CROWDED = 14;

const INSET = 12;

/** 横条图的名字和条之间隔 16，上下不留白，第一行顶到图的上沿 */
const flush = (scale: { width: number; paddingTop: number; paddingBottom: number }) => {
  scale.width += 16;
  scale.paddingTop = 0;
  scale.paddingBottom = 0;
};

/** 天数少时一根柱子最宽多少，不会占满半个屏幕 */
const BAR_MAX = 120;

/** 柱状图背后的细线：竖柱是横线，从画布左边画到右边；横条是竖线，从上画到下 */
const rules = (color: string, flat: boolean): Plugin<"bar" | "line"> => ({
  id: "rules",
  beforeDatasetsDraw({ ctx, scales, width, height }) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (flat)
      scales.x.ticks.forEach((_, i) => {
        const x = Math.min(width - 0.5, Math.round(scales.x.getPixelForTick(i)) + 0.5);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      });
    else
      scales.y.ticks.forEach((_, i) => {
        const y = Math.max(0.5, Math.round(scales.y.getPixelForTick(i)) - 0.5);
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      });
    ctx.stroke();
    ctx.restore();
  },
});

/** 柱状图、折线图：系列颜色跟所在模块走，横轴不画网格，纵轴只留细横线；柱状图的横线顶到两边，柱子左右各收进 12。两组以上才出图例。
 *  柱状图是堆叠柱：直角，柱宽占格子的 85%，段与段紧贴，第一组垫底；纵轴不写数，指到再看。不能相加的数用折线图。
 *  flat 把堆叠柱放平，一行一类，名字写在左边，用来比几类各自的构成 */
export function SeriesChart({ type, flat = false, labels, series, unit = "", label, legend = true, height = type === "line" ? 240 : flat ? labels.length * 48 : 320 }: { type: "bar" | "line"; flat?: boolean; labels: string[]; series: Series[]; unit?: string; label: string; /** 旁边已经写清各段是什么时关掉，提示框里仍有名字 */ legend?: boolean; height?: number }) {
  const c = useLook();
  const [colors, ref] = useRamp(series.length, type === "line");
  const [external, tip, follow] = useChartTip();
  const { data, options, plugins } = useMemo(() => {
    const bar = type === "bar";
    const color = (i: number) => colors[i];
    const data: ChartData<"bar" | "line"> = {
      labels,
      datasets: series.map((s, i) => ({
        label: s.label,
        data: s.values,
        backgroundColor: color(i),
        hoverBackgroundColor: color(i),
        borderColor: color(i),
        ...(bar ? { borderRadius: 0, maxBarThickness: BAR_MAX, categoryPercentage: 1, barPercentage: 0.85 } : { borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHitRadius: 16, tension: 0.3 }),
      })),
    };
    if (!c) return { data };
    const ticks = { color: c.muted, font: { family: c.font, size: 11 } };
    const upright = bar && !flat && labels.length > CROWDED;
    const options: ChartOptions<"bar" | "line"> = {
      indexAxis: flat ? "y" : "x",
      layout: bar ? { autoPadding: false, padding: flat ? 0 : { left: INSET, right: INSET } } : {},
      interaction: { mode: "index", intersect: false, axis: flat ? "y" : "x" },
      plugins: {
        legend: { display: false },
        tooltip: { ...tooltip(external), ...(bar && !flat && { itemSort: (a, b) => b.datasetIndex - a.datasetIndex }), callbacks: { labelColor: (t) => swatch(colors[t.datasetIndex]), label: (t) => `${t.dataset.label} ${t.formattedValue}${unit}` } },
      },
      scales: flat
        ? {
            x: { stacked: true, grid: { display: false }, border: { display: false }, ticks: { display: false, count: 13 }, beginAtZero: true },
            y: { stacked: true, grid: { display: false }, border: { display: false }, ticks: { color: c.text, font: { family: c.font, size: 13, weight: 500 }, padding: 0, crossAlign: "far" }, afterFit: flush },
          }
        : {
            x: { stacked: bar, grid: { display: false }, border: { display: !bar, color: c.line }, ticks: upright ? { ...ticks, font: { family: c.mono, size: 10 }, minRotation: 90, maxRotation: 90, autoSkipPadding: 2 } : { ...ticks, maxRotation: 0, padding: bar ? 8 : 3 } },
            y: { stacked: bar, grid: { display: !bar, color: c.line }, border: { display: false }, ticks: { ...ticks, ...(bar ? { display: false, count: 13 } : { precision: 0, maxTicksLimit: 5 }) }, beginAtZero: true },
          },
    };
    return { data, options, plugins: bar ? [rules(c.line, flat), dim<"bar" | "line">(), follow] : [follow] };
  }, [c, external, follow, colors, labels, series, type, flat, unit]);

  return (
    <div ref={ref} className="flex w-full min-w-0 flex-col gap-3">
      {tip}
      {legend && series.length > 1 && <Legend items={series.map((s) => s.label)} colors={colors} />}
      {c ? <BrandChart type={type} data={data} options={options} plugins={plugins} label={label} height={height} /> : <div style={{ height }} />}
    </div>
  );
}

/** 每条线的标记形状，按顺序取；r 是画出来差不多大的半径，d 是图例里同一个形状 */
const POINTS = [
  { style: "circle", r: 5, d: "M5 6a5 5 0 1 0 10 0a5 5 0 1 0-10 0Z" },
  { style: "rect", r: 5.7, d: "M6 2h8v8H6Z" },
  { style: "triangle", r: 6, d: "M10 0L15.2 9H4.8Z" },
  { style: "rectRot", r: 5.7, d: "M10 .3L15.7 6L10 11.7L4.3 6Z" },
] as const;

type Trend = { label: string; /** 和横轴一一对应，那一期数据不足写 null，线在那里断开 */ values: readonly (number | null)[]; /** 最近一期的数，不写就是数据不足 */ latest?: string; /** 最近一期是哪几天、多少样本 */ note: string };

/** 指标走势图：上面每条线一格，写标记、名字、最近一期的数；下面是折线，每期一个标记，形状各不相同，不靠颜色也分得清。
 *  最多 4 条。颜色跟所在模块走，要换就传 colors，按线的顺序写 */
export function TrendChart({ labels, series, colors: own, unit = "%", max = 100, label, height = 220 }: { labels: readonly string[]; series: readonly Trend[]; colors?: readonly string[]; unit?: string; max?: number; label: string; height?: number }) {
  const c = useLook();
  const [ramp, ref] = useRamp(series.length, true);
  const [external, tip, follow] = useChartTip();
  const colors = own ?? ramp;
  const { data, options, plugins } = useMemo(() => {
    const data: ChartData<"line", (number | null)[], string | string[]> = {
      // 哪条线都没有数的那一期，日期下面写明
      labels: labels.map((l, i) => (series.some((s) => s.values[i] !== null) ? l : [l, LACKING])),
      datasets: series.map((s, i) => {
        const { style, r } = POINTS[i % POINTS.length];
        // clip 关掉，顶到最大值的标记不会被切掉一半
        return { label: s.label, data: [...s.values], clip: false, borderColor: colors[i], backgroundColor: colors[i], hoverBackgroundColor: colors[i], hoverBorderColor: colors[i], borderWidth: 2, pointBorderWidth: 0, pointHoverBorderWidth: 0, pointStyle: style, pointRadius: r, pointHoverRadius: r + 1.5, pointHitRadius: 16, tension: 0 };
      }),
    };
    if (!c) return { data };
    const ticks = { color: c.muted, font: { family: c.font, size: 12 } };
    const options: ChartOptions<"line"> = {
      layout: { padding: { top: 8 } },
      interaction: { mode: "index", intersect: false },
      plugins: { legend: { display: false }, tooltip: { ...tooltip(external), callbacks: { labelColor: (t) => swatch(colors[t.datasetIndex]), label: (t) => `${t.dataset.label} ${t.formattedValue}${unit}` } } },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { ...ticks, maxRotation: 0, padding: 6 } },
        y: { min: 0, max, grid: { color: c.line, drawTicks: false }, border: { display: false }, ticks: { ...ticks, count: 5, padding: 8, callback: (v) => `${v}${unit}` } },
      },
    };
    return { data: data as ChartData<"line">, options, plugins: [follow] };
  }, [c, external, follow, colors, labels, series, unit, max]);

  return (
    <div ref={ref} className="flex w-full min-w-0 flex-col gap-6">
      {tip}
      <ul className="grid sm:auto-cols-fr sm:grid-flow-col">
        {series.map((s, i) => (
          <li key={s.label} className="border-border not-first:border-t not-first:pt-4 not-last:pb-4 sm:px-4 sm:py-0! sm:not-first:border-t-0 sm:not-first:border-l sm:first:pl-0 sm:last:pr-0">
            <p className="t-body flex items-center gap-2 font-medium">
              <svg aria-hidden="true" viewBox="0 0 20 12" className="h-3 w-5 shrink-0" style={{ color: colors[i] }}>
                <path d="M0 6H20" stroke="currentColor" strokeWidth="2" />
                <path d={POINTS[i % POINTS.length].d} fill="currentColor" />
              </svg>
              {s.label}
            </p>
            <p className="mt-1.5 text-4xl whitespace-nowrap tabular-nums">{s.latest ?? LACKING}</p>
            <p className="mt-1 text-xs/4.5 tabular-nums">{s.note}</p>
          </li>
        ))}
      </ul>
      {c ? <BrandChart type="line" data={data as ChartData<"line">} options={options} plugins={plugins} label={label} height={height} /> : <div style={{ height }} />}
    </div>
  );
}

const MARK = { square: "size-4", round: "size-4 rounded-[5px]", dot: "size-4 rounded-full" } as const;

/** 图例的色块跟图形走：直角的柱和环用方块，花瓣和关系图用圆角方块，雷达的线用圆点 */
function LegendItem({ color, mark = "square", children }: { color?: string; mark?: keyof typeof MARK; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5 text-[0.8125rem]/4 font-medium tabular-nums">
      <span aria-hidden="true" className={cn("shrink-0", MARK[mark])} style={{ background: color }} />
      {children}
    </li>
  );
}

function Legend({ items, colors, mark, className }: { items: readonly string[]; colors: string[]; mark?: keyof typeof MARK; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1", className)}>
      {items.map((s, i) => (
        <LegendItem key={s} color={colors[i]} mark={mark}>
          {s}
        </LegendItem>
      ))}
    </ul>
  );
}

/** 圆形坐标的刻度数字：竖轴左边右对齐。花瓣图的数字压在圈线上，外圈在每格交界处伸出一小截；雷达图的数字写在线的上方 */
const radialAxis = (c: Look, petal: boolean): Plugin<"radar" | "petal"> => ({
  id: "radialAxis",
  afterDatasetsDraw({ ctx, scales, data }) {
    const r = scales.r as RadialLinearScale;
    ctx.save();
    if (petal) {
      ctx.strokeStyle = `${c.muted}80`;
      ctx.beginPath();
      const count = data.labels?.length ?? 0;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 - Math.PI / 2;
        const [x, y] = [Math.cos(a), Math.sin(a)];
        const from = i ? r.drawingArea : 0;
        ctx.moveTo(r.xCenter + x * from, r.yCenter + y * from);
        ctx.lineTo(r.xCenter + x * (r.drawingArea + 8), r.yCenter + y * (r.drawingArea + 8));
      }
      ctx.stroke();
    }
    ctx.fillStyle = c.muted;
    ctx.font = `12px ${c.font}`;
    ctx.textAlign = "right";
    ctx.textBaseline = petal ? "middle" : "bottom";
    r.ticks.forEach((t) => ctx.fillText(String(t.label), r.xCenter - (petal ? 14 : 6), r.yCenter - r.getDistanceFromCenterForValue(t.value)));
    ctx.restore();
  },
});

/** 花瓣图和雷达图：分类绕一圈，从 12 点钟方向顺时针排，图例在下面居中。
 *  petal 每个数一片圆头花瓣，圈线是虚线，最外一圈实线；radar 只画折线不填色，网格是多边形 */
export function RadialChart({ type, labels, series, unit = "", label, max, height = 360 }: { type: "petal" | "radar"; labels: string[]; series: Series[]; unit?: string; label: string; /** 最外一圈的数，不写按数据取整 */ max?: number; height?: number }) {
  const c = useLook();
  const [colors, ref] = useRamp(series.length, type === "radar");
  const [external, tip, follow] = useChartTip();
  const petal = type === PETAL;
  const { data, options, plugins } = useMemo(() => {
    const data: ChartData<"radar" | "petal"> = {
      labels,
      datasets: series.map((s, i) => ({ label: s.label, data: s.values, backgroundColor: colors[i], hoverBackgroundColor: colors[i], borderColor: colors[i], ...(!petal && { fill: false, borderWidth: 2.5, borderJoinStyle: "round" as const, pointRadius: 0, pointHoverRadius: 4, pointHitRadius: 16 }) })),
    };
    if (!c) return { data };
    const outer = (t: ScriptableScaleContext) => t.index === t.scale.ticks.length - 1;
    const options: ChartOptions<"radar" | "petal"> = {
      layout: { padding: petal ? 10 : 0 },
      interaction: petal ? { mode: "nearest", intersect: true } : { mode: "index", intersect: false, axis: "xy" },
      plugins: { legend: { display: false }, tooltip: { ...tooltip(external), callbacks: { title: (t) => labels[t[0].dataIndex], labelColor: (t) => swatch(colors[t.datasetIndex]), label: (t) => `${t.dataset.label} ${t.formattedValue}${unit}` } } },
      scales: {
        r: {
          beginAtZero: true,
          max,
          // 花瓣图一个分类占一格，字写在格子中间
          startAngle: petal ? 180 / labels.length : 0,
          angleLines: { display: !petal, color: c.line },
          grid: petal ? { circular: true, color: (t) => (outer(t) ? `${c.muted}80` : c.line) } : { color: c.line },
          // 圈线的虚线写在 border 里，Chart.js 的类型漏了这一项
          ...(petal && { border: { dash: (t: ScriptableScaleContext) => (outer(t) ? [] : [6, 4]) } }),
          ticks: { display: false, maxTicksLimit: 6 },
          pointLabels: { color: c.text, font: { family: c.font, size: 13 }, padding: petal ? 14 : 16 },
        },
      },
    };
    return { data, options, plugins: [radialAxis(c, petal), ...(petal ? [dim<"radar" | "petal">()] : [follow])] };
  }, [c, external, follow, colors, labels, series, petal, unit, max]);

  return (
    <div ref={ref} className="flex w-full min-w-0 flex-col gap-5">
      {tip}
      {c ? <BrandChart type={type as "radar"} data={data as ChartData<"radar">} options={options as ChartOptions<"radar">} plugins={plugins as Plugin<"radar">[]} label={label} height={height} /> : <div style={{ height }} />}
      <Legend items={series.map((s) => s.label)} colors={colors} mark={petal ? "round" : "dot"} className="justify-center" />
    </div>
  );
}

/** 量出外框此刻的宽高，自己排位置的图用 */
function useSize() {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [[width, height], setSize] = useState([0, 0]);
  useEffect(() => {
    if (!box) return;
    const watch = new ResizeObserver(([e]) => setSize([Math.round(e.contentRect.width), Math.round(e.contentRect.height)]));
    watch.observe(box);
    return () => watch.disconnect();
  }, [box]);
  return [width, height, setBox] as const;
}

/** 太长的字截到放得下，末尾加省略号；一个字都放不下时不写 */
function fit(pen: CanvasRenderingContext2D, text: string, width: number) {
  if (pen.measureText(text).width <= width) return text;
  for (let n = text.length - 1; n > 0; n--) if (pen.measureText(`${text.slice(0, n)}…`).width <= width) return `${text.slice(0, n)}…`;
  return "";
}

/** 折成最多 max 行，每行不超过 width；中文随处能断，英文和数字整个词不拆，各行长短匀开，不留孤字。最后一行还放不下就省略 */
function wrap(pen: CanvasRenderingContext2D, text: string, width: number, max: number) {
  const words = text.match(/[\w.]+|./gu) ?? [];
  const split = (room: number) => {
    const lines = [""];
    for (const word of words) {
      const next = lines[lines.length - 1] + word;
      if (lines.length >= max || pen.measureText(next.trimEnd()).width <= room || next === word) lines[lines.length - 1] = next;
      else lines.push(word.trimStart());
    }
    return lines;
  };
  const longest = (lines: string[]) => Math.max(...lines.map((l) => pen.measureText(l.trim()).width));
  let lines = split(width);
  // 行数不变的前提下，把最长的一行收到最短
  for (let room = width - 4; room > 0; room -= 4) {
    const next = split(room);
    if (next.length > lines.length || longest(next) > longest(lines)) break;
    lines = next;
  }
  return lines.map((l) => fit(pen, l.trim(), width)).filter(Boolean);
}

/** 组名占的高、组与组的间隙、块与块的间隙 */
const TREE = { head: 26, group: 8, tile: 2 };

/** 矩形树图：看构成，一层或两层。只有一层时不写组名，一块一个颜色，块里名字下面多一行数和占比；写了 action 的块，再下面放一个字链，颜色和块里的字一样。两层时先按大类切成几片，片里再按小类切块，面积就是数的大小，都从大到小排；大类的名字在片的左上方，小类的名字在块中间，放不下先换行，再放不下就省略。
 *  一个大类一个颜色，片里越小的块越浅；颜色跟所在模块走，要换就传 colors，按 groups 的顺序写，一层时按块的顺序写。height 写 "fill" 就填满外框剩下的高 */
export function TreemapChart({ groups, colors: own, unit = "", label, height: tall = 400 }: { groups: readonly { /** 只有一层时不写 */ label?: string; items: readonly { label: string; count: number; /** 能马上做的下一步，只有一层时用 */ action?: string }[] }[]; colors?: readonly string[]; unit?: string; label: string; height?: number | "fill" }) {
  const c = useLook();
  const flat = groups.length === 1 && !groups[0].label;
  const [ramp, ref] = useRamp(flat ? groups[0].items.length : groups.length);
  const [external, tip] = useChartTip();
  const [width, height, setBox] = useSize();
  const colors = own ?? ramp;

  const chart = useMemo(() => {
    if (!c || !width || !height || !colors.length) return null;
    const pen = document.createElement("canvas").getContext("2d");
    if (!pen) return null;
    const sum = (list: readonly { count: number }[]) => list.reduce((n, d) => n + d.count, 0);
    const total = sum(groups.flatMap((g) => g.items));
    const sorted = groups.map((g, i) => ({ ...g, color: colors[i], total: sum(g.items), items: g.items.toSorted((a, b) => b.count - a.count) })).toSorted((a, b) => b.total - a.total);
    // 外框多算一条间隙，最右、最下的一片才能贴到边
    const head = flat ? 0 : TREE.head;
    const areas = squarify(sorted.map((g) => g.total), { x: 0, y: 0, w: width + TREE.group, h: height + TREE.group });
    const tiles = sorted.flatMap((g, k) => {
      const a = areas[k];
      const inner = { x: a.x, y: a.y + head, w: a.w - TREE.group + TREE.tile, h: Math.max(0, a.h - head - TREE.group + TREE.tile) };
      return squarify(g.items.map((d) => d.count), inner).map((b, i) => {
        const [w, h] = [Math.max(0, b.w - TREE.tile), Math.max(0, b.h - TREE.tile)];
        const paint = flat ? colors[i] : mix(g.color, c.dark ? "#000000" : "#ffffff", g.items.length > 1 ? (i / (g.items.length - 1)) * 0.24 : 0);
        return { ...g.items[i], group: g.label ?? "", paint, at: { x: b.x + w / 2, y: b.y + h / 2, r: 0, w, h, tipY: flat && g.items[i].action ? b.y + Math.min(24, h / 2) : undefined } satisfies Tile };
      });
    });
    const amount = (t: { count: number }) => `${t.count}${unit} · ${Math.round((t.count / total) * 100)}%`;
    const paint = tiles.map((t) => t.paint);
    const data: ChartData<"tile"> = { datasets: [{ data: tiles.map((t) => t.at), backgroundColor: paint, hoverBackgroundColor: paint }] };
    const options: ChartOptions<"tile"> = {
      layout: { autoPadding: false, padding: 0 },
      scales: { x: { display: false, min: 0, max: width }, y: { display: false, min: 0, max: height, reverse: true } },
      plugins: {
        legend: { display: false },
        tooltip: { ...tooltip(external), callbacks: { title: (t) => tiles[t[0].dataIndex].group, labelColor: (t) => swatch(paint[t.dataIndex]), label: (t) => `${tiles[t.dataIndex].label} ${amount(tiles[t.dataIndex])}` } },
      },
    };
    const font = `500 13px ${c.font}`;
    pen.font = font;
    const heads = sorted.map((g, k) => ({ text: fit(pen, g.label ?? "", areas[k].w - TREE.group), x: areas[k].x, y: areas[k].y + 9 }));
    // 块里的字行高 18，四边至少留 4
    const names = tiles.map((t) => {
      const [w, rows] = [t.at.w - 8, Math.floor((t.at.h - 8) / 18)];
      const link = flat && t.action && rows > 1 ? wrap(pen, `${t.action} ›`, w, Math.min(2, rows - 1)) : [];
      const more = flat && rows - link.length > 1 && pen.measureText(amount(t)).width <= w ? [amount(t)] : [];
      const lines = rows > 0 ? [...wrap(pen, t.label, w, rows - link.length - more.length), ...more] : [];
      return { ink: inkOn(t.paint), lines, link, top: t.at.y - ((lines.length + link.length) * 18) / 2 };
    });
    const words: Plugin<"tile"> = {
      id: "words",
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const [now] = levels(chart, [tiles.map(() => 1)]);
        ctx.save();
        ctx.font = font;
        ctx.textBaseline = "middle";
        ctx.fillStyle = c.text;
        heads.forEach((h) => ctx.fillText(h.text, h.x, h.y));
        ctx.textAlign = "center";
        tiles.forEach(({ at }, i) => {
          ctx.globalAlpha = now[i];
          ctx.fillStyle = names[i].ink;
          names[i].lines.forEach((line, k) => ctx.fillText(line, at.x, names[i].top + k * 18 + 9));
        });
        ctx.restore();
        // 字链是真的按钮，盖在画布上，跟着所在的块一起变淡
        for (const el of chart.canvas.closest("[data-treemap]")?.querySelectorAll<HTMLElement>("[data-tile]") ?? []) el.style.opacity = String(now[Number(el.dataset.tile)]);
      },
    };
    const links = tiles.flatMap(({ at }, i) => (names[i].link.length ? [{ tile: i, text: names[i].link.join("\n"), ink: names[i].ink, x: at.x, y: names[i].top + names[i].lines.length * 18 }] : []));
    return { links, props: { data, options, plugins: [dim<"tile">(), words] } };
  }, [c, external, colors, flat, groups, height, unit, width]);

  return (
    <div ref={ref} className="flex w-full min-w-0 flex-col">
      {tip}
      {/* 图不撑开外框，外框变矮时才跟得上 */}
      <div ref={setBox} data-treemap="" className={cn("relative *:absolute *:inset-0", tall === "fill" && "min-h-56 flex-1")} style={tall === "fill" ? undefined : { height: tall }}>
        {chart && <BrandChart type={TILE} {...chart.props} label={label} height={height} />}
        <div className="pointer-events-none">
          {chart?.links.map((l) => (
            <div key={l.tile} data-tile={l.tile} className="absolute -translate-x-1/2" style={{ left: l.x, top: l.y, "--semantic-color-text-link": l.ink } as React.CSSProperties}>
              <TextLink size="s" className="pointer-events-auto mx-0 py-0! text-center whitespace-pre">
                {l.text}
              </TextLink>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

type GraphItem = { label: string; /** 属于第几组，从 0 数 */ group: number; /** 圆的半径，24 到 42；窄屏一起缩小 */ size: number };

/** 关系图：圆越大越重要，颜色分组，名字写在圆右边；连线是半透明的弧线，跟起点同色。位置自动排，圆和名字互不遮挡；指到一个圆，它和直接相连的圆保持原样，其他的圆、名字和线变淡 */
export function GraphChart({ groups, nodes, links, label, height = 400 }: { groups: readonly string[]; nodes: readonly GraphItem[]; links: readonly (readonly [number, number])[]; label: string; height?: number }) {
  const c = useLook();
  const [colors, ref] = useRamp(groups.length);
  const [external, tip] = useChartTip();
  const [width, , setBox] = useSize();

  const chart = useMemo(() => {
    if (!c || !width) return null;
    const pen = document.createElement("canvas").getContext("2d");
    if (!pen) return null;
    const font = `13px ${c.font}`;
    pen.font = font;
    const scale = Math.min(1, width / 560);
    const sized = nodes.map((n) => ({ r: n.size * scale, label: pen.measureText(n.label).width + 10 }));
    const at = layoutGraph(sized, links, width, height);
    const paint = nodes.map((n) => colors[n.group]);
    const data: ChartData<"bubble"> = { datasets: [{ data: at.map((p, i) => ({ ...p, r: sized[i].r })), backgroundColor: paint, hoverBackgroundColor: paint, borderWidth: 0, hoverBorderWidth: 0, hoverRadius: 0 }] };
    const options: ChartOptions<"bubble"> = {
      // 坐标直接用像素，不留 Chart.js 自动加的边距
      layout: { autoPadding: false, padding: 0 },
      scales: { x: { display: false, min: 0, max: width }, y: { display: false, min: 0, max: height, reverse: true } },
      clip: false,
      plugins: {
        legend: { display: false },
        tooltip: { ...tooltip(external), callbacks: { labelColor: (t) => swatch(paint[t.dataIndex]), label: (t) => `${nodes[t.dataIndex].label} · ${groups[nodes[t.dataIndex].group]} · 关联 ${links.filter((l) => l.includes(t.dataIndex)).length} 个` } },
      },
    };
    const near = (on: number, i: number) => on === i || links.some((l) => l.includes(on) && l.includes(i));
    /** 第一组是圆和名字，第二组是连线 */
    const goal = ([a]: ActiveElement[]): Levels => [nodes.map((_, i) => (!a || near(a.index, i) ? 1 : DIM)), links.map((l) => (!a ? 0.55 : l.includes(a.index) ? 0.9 : 0.12))];
    const edges: Plugin<"bubble"> = {
      id: "edges",
      beforeDatasetsDraw(chart) {
        const { ctx } = chart;
        const [, lines] = levels(chart, goal([]));
        ctx.save();
        ctx.lineWidth = 2;
        links.forEach(([a, b], k) => {
          const [p, q] = [at[a], at[b]];
          ctx.globalAlpha = lines[k];
          ctx.strokeStyle = paint[a];
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.quadraticCurveTo((p.x + q.x) / 2 + (q.y - p.y) * 0.2, (p.y + q.y) / 2 - (q.x - p.x) * 0.2, q.x, q.y);
          ctx.stroke();
        });
        // 圆的四周擦掉 2px，线不贴着圆
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "destination-out";
        at.forEach((p, i) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, sized[i].r + 2, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();
      },
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const [names] = levels(chart, goal([]));
        ctx.save();
        ctx.fillStyle = c.text;
        ctx.font = font;
        ctx.textBaseline = "middle";
        at.forEach((p, i) => {
          ctx.globalAlpha = names[i];
          ctx.fillText(nodes[i].label, p.x + sized[i].r + 8, p.y);
        });
        ctx.restore();
      },
    };
    return { data, options, plugins: [edges, dim<"bubble">(goal)] };
  }, [c, external, colors, groups, height, links, nodes, width]);

  return (
    <div ref={ref} className="flex w-full min-w-0 flex-col gap-5">
      {tip}
      <div ref={setBox} style={{ height }}>
        {chart && <BrandChart type="bubble" {...chart} label={label} height={height} />}
      </div>
      <Legend items={groups} colors={colors} mark="round" className="justify-center" />
    </div>
  );
}

/** 占比卡片：同一组数两种看法，横条比大小，矩形树图看占比；右上角的描边圆按钮来回切，图标是切过去的样子。最多 6 项，从多到少排。action 是这一项能做的下一步，两种看法里都是字链。
 *  图的外角和卡片同心：卡片圆角 32，内边距 24，所以是 8 */
export function ShareCard({ title, note, info, items, unit, label, className }: { title: string; note?: string; info?: string; items: readonly { label: string; count: number; action?: string }[]; unit: string; label: string; className?: string }) {
  const [tree, setTree] = useState(false);
  const groups = useMemo(() => [{ items }], [items]);
  return (
    <div className={cn("flex flex-col rounded-[2rem] bg-card p-6", className)}>
      <BlockTitle title={title} note={note} info={info} action={<IconButton variant="outline" size="l" icon={tree ? "align_horizontal_left" : "dashboard"} label={tree ? "换成横条" : "换成矩形树图"} onClick={() => setTree(!tree)} />} />
      {/* 换 key 重新挂载，新的图淡入 */}
      <div key={String(tree)} className={cn("mt-6 flex flex-1 transition-opacity duration-200 *:w-full starting:opacity-0", tree && "overflow-hidden rounded-[0.5rem]")}>
        {tree ? <TreemapChart groups={groups} unit={` ${unit}`} label={label} height="fill" /> : <BarList items={items.map((d) => ({ ...d, action: d.action && <TextLink size="s">{d.action}</TextLink> }))} unit={unit} />}
      </div>
    </div>
  );
}

/** 占比条：一条高 40 的色带，按占比分段，直角紧贴；下面一行一项，写色块、名字、数和占比，数字不用指也看得到。最多 6 项，从多到少排，多的合成「其他」 */
export function ShareStrip({ items, className }: { items: readonly { label: string; count: number }[]; className?: string }) {
  const [colors, ref] = useRamp(items.length);
  const total = Math.max(1, items.reduce((n, d) => n + d.count, 0));
  return (
    <div ref={ref} className={className}>
      <div aria-hidden="true" className="flex h-10">
        {items.map((d, i) => (
          <span key={d.label} style={{ width: `${(d.count / total) * 100}%`, background: colors[i] }} />
        ))}
      </div>
      <ul className="t-body mt-4 grid gap-2.5 font-medium tabular-nums">
        {items.map((d, i) => (
          <li key={d.label} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-4 shrink-0" style={{ background: colors[i] }} />
            <span className="min-w-0 flex-1 truncate">{d.label}</span>
            <span>{d.count.toLocaleString("en-US")}</span>
            <span className="w-10 text-right">{Math.round((d.count / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 半环：一个百分比占整体多少，走过的用模块主色，底槽和进度条同色；数写在圆心，note 是下面一行。value 是 0 到 100 */
export function HalfRing({ value, note, className }: { value: number; note: string; className?: string }) {
  const arc = "M20 100A80 80 0 0 1 180 100";
  return (
    <div className={cn("relative mx-auto w-full max-w-60", className)}>
      <svg viewBox="0 0 200 100" fill="none" strokeWidth="40" aria-hidden="true" className="block w-full">
        <path d={arc} className="stroke-(--ui-track)" />
        <path d={arc} pathLength={100} strokeDasharray={`${value} 100`} className="stroke-primary" />
      </svg>
      <p className="absolute inset-x-0 bottom-0 text-center text-2xl/7 font-medium tabular-nums">{value}%</p>
      <p className="absolute inset-x-0 top-full mt-2 text-center text-xs/4.5">{note}</p>
    </div>
  );
}

/** 一条色带，设计系统用来展示几类时用哪几个颜色 */
export function RampStrip({ count }: { count: number }) {
  const [colors, ref] = useRamp(count);
  return (
    <ul ref={ref} className="flex min-h-14">
      {colors.map((c) => (
        <li key={c} className="t-micro min-w-0 flex-1 text-muted-foreground">
          <span aria-hidden="true" className="mb-1.5 block h-10" style={{ background: c }} />
          {c}
        </li>
      ))}
    </ul>
  );
}

/** 环形图：内径是外径的四成，从 3 点钟方向顺时针排，颜色跟所在模块走；图例写全数字，指到扇区出提示。图例默认在左边一列；legend="top" 时在图上方横排，窄卡片里用 */
export function Donut({ items, unit = "", label, legend = "left", className }: { legend?: "left" | "top"; items: readonly { label: string; count: number }[]; unit?: string; label: string; className?: string }) {
  const c = useLook();
  const [colors, ref] = useRamp(items.length);
  const [external, tip] = useChartTip();
  const top = legend === "top";
  const total = items.reduce((n, d) => n + d.count, 0);
  const { data, options } = useMemo(() => {
    const share = (n: number) => `${Math.round((n / total) * 100)}%`;
    const data: ChartData<"doughnut"> = { labels: items.map((d) => d.label), datasets: [{ data: items.map((d) => d.count), backgroundColor: colors, hoverBackgroundColor: colors, borderWidth: 0 }] };
    const options: ChartOptions<"doughnut"> | undefined = c
      ? { cutout: "40%", rotation: 90, plugins: { legend: { display: false }, tooltip: { ...tooltip(external), callbacks: { title: () => "", labelColor: (t) => swatch(colors[t.dataIndex]), label: (t) => `${t.label} ${t.parsed}${unit} · ${share(t.parsed)}` } } } }
      : undefined;
    return { data, options };
  }, [c, external, colors, items, total, unit]);

  return (
    <div ref={ref} className={cn("flex", top ? "flex-col gap-5" : "flex-wrap items-center justify-between gap-8", className)}>
      {tip}
      <ul className={cn("flex", top ? "flex-wrap gap-x-5.5 gap-y-3" : "flex-col gap-2.5")}>
        {items.map((d, i) => (
          <LegendItem key={d.label} color={colors[i]}>
            {d.label}
            {!top && ` ${Math.round((d.count / total) * 100)}%`}（{d.count}）
          </LegendItem>
        ))}
      </ul>
      <div className={cn("size-60 shrink-0", top && "self-center")}>{c && <BrandChart type="doughnut" data={data} options={options} label={label} height={240} plugins={DIM_DONUT} />}</div>
    </div>
  );
}
