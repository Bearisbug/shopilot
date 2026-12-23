"use client";

import type { ChartData, ChartOptions } from "chart.js";
import { useMemo, useSyncExternalStore } from "react";
import { BrandChart } from "@/components/charts/chart";
import { cn } from "@/lib/utils";

/* 设计系统的图表：都用 Chart.js 画（components/charts/chart.tsx 负责注册和自适应），这里只管配色和样式。
   canvas 读不到 CSS 变量，所以从 .ds 上取值再传进去；取值改 theme.css，图跟着变 */
type Look = { series: string[]; text: string; muted: string; line: string; dock: string; dockLine: string; font: string };
let look: Look | null = null;

function read(): Look | null {
  const el = document.querySelector(".ds");
  if (!el) return null;
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return { series: [1, 2, 3, 4, 5].map((n) => v(`--ui-chart-${n}`)), text: v("--foreground"), muted: v("--muted-foreground"), line: v("--ui-track"), dock: v("--ui-dock"), dockLine: v("--ui-menu-line"), font: cs.fontFamily };
}
const snapshot = () => (look ??= read());
/** 字体下载完再画一遍：canvas 里的字不会自己换 */
function subscribe(notify: () => void) {
  let on = true;
  document.fonts.ready.then(() => {
    if (!on) return;
    look = read();
    notify();
  });
  return () => void (on = false);
}
const useLook = () => useSyncExternalStore(subscribe, snapshot, () => null);

/** 提示框和下拉菜单同一套：黑底、灰内线、圆角 10、白字 */
const tooltip = (c: Look) => ({
  backgroundColor: c.dock,
  borderColor: c.dockLine,
  borderWidth: 1,
  cornerRadius: 10,
  padding: { x: 10, y: 8 },
  titleColor: "#fff",
  bodyColor: "#fff",
  titleFont: { family: c.font, size: 12, weight: 500 as const },
  bodyFont: { family: c.font, size: 12, weight: 400 as const },
  boxWidth: 8,
  boxHeight: 8,
  boxPadding: 6,
});

/** 提示框里的色块带 1px 白边，黑色系列在黑底上也看得见 */
const swatch = (color = "") => ({ backgroundColor: color, borderColor: "#fff", borderWidth: 1, borderRadius: 2 });

type Series = { label: string; values: number[] };

/** 柱状图、折线图：系列按顺序取图表色，横轴不画网格，纵轴只留细横线。两组以上才出图例 */
export function SeriesChart({ type, labels, series, unit = "", label, height = 240 }: { type: "bar" | "line"; labels: string[]; series: Series[]; unit?: string; label: string; height?: number }) {
  const c = useLook();
  const { data, options } = useMemo(() => {
    const color = (i: number) => c?.series[i];
    const data: ChartData<"bar" | "line"> = {
      labels,
      datasets: series.map((s, i) => ({
        label: s.label,
        data: s.values,
        backgroundColor: color(i),
        hoverBackgroundColor: color(i),
        borderColor: color(i),
        ...(type === "bar" ? { borderRadius: 5, maxBarThickness: 24 } : { borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHitRadius: 16, tension: 0.3 }),
      })),
    };
    if (!c) return { data };
    const ticks = { color: c.muted, font: { family: c.font, size: 11 } };
    const options: ChartOptions<"bar" | "line"> = {
      interaction: { mode: "index", intersect: false },
      plugins: { legend: { display: false }, tooltip: { ...tooltip(c), callbacks: { labelColor: (t) => swatch(c.series[t.datasetIndex]), label: (t) => `${t.dataset.label} ${t.formattedValue}${unit}` } } },
      scales: {
        x: { grid: { display: false }, border: { color: c.line }, ticks },
        y: { grid: { color: c.line }, border: { display: false }, ticks: { ...ticks, precision: 0, maxTicksLimit: 5 }, beginAtZero: true },
      },
    };
    return { data, options };
  }, [c, labels, series, type, unit]);

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      {series.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {series.map((s, i) => (
            <LegendItem key={s.label} index={i}>
              {s.label}
            </LegendItem>
          ))}
        </ul>
      )}
      {c ? <BrandChart type={type} data={data} options={options} label={label} height={height} /> : <div style={{ height }} />}
    </div>
  );
}

function LegendItem({ index, children }: { index: number; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5 text-[0.8125rem]/4 font-medium tabular-nums">
      <span aria-hidden="true" className="size-4 shrink-0" style={{ background: `var(--ui-chart-${index + 1})` }} />
      {children}
    </li>
  );
}

/** 环形图：内径是外径的四成，从 3 点钟方向顺时针排，颜色按顺序取图表色；左边图例写全数字，指到扇区出提示 */
export function Donut({ items, unit = "", label, className }: { items: readonly { label: string; count: number }[]; unit?: string; label: string; className?: string }) {
  const c = useLook();
  const total = items.reduce((n, d) => n + d.count, 0);
  const { data, options } = useMemo(() => {
    const share = (n: number) => `${Math.round((n / total) * 100)}%`;
    const colors = items.map((_, i) => c?.series[i]);
    const data: ChartData<"doughnut"> = { labels: items.map((d) => d.label), datasets: [{ data: items.map((d) => d.count), backgroundColor: colors, hoverBackgroundColor: colors, borderWidth: 0 }] };
    const options: ChartOptions<"doughnut"> | undefined = c
      ? { cutout: "40%", rotation: 90, plugins: { legend: { display: false }, tooltip: { ...tooltip(c), callbacks: { title: () => "", labelColor: (t) => swatch(c.series[t.dataIndex]), label: (t) => `${t.label} ${t.parsed}${unit} · ${share(t.parsed)}` } } } }
      : undefined;
    return { data, options };
  }, [c, items, total, unit]);

  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-8", className)}>
      <ul className="flex flex-col gap-2.5">
        {items.map((d, i) => (
          <LegendItem key={d.label} index={i}>
            {d.label} {Math.round((d.count / total) * 100)}%（{d.count}）
          </LegendItem>
        ))}
      </ul>
      <div className="size-60 shrink-0">{c && <BrandChart type="doughnut" data={data} options={options} label={label} height={240} />}</div>
    </div>
  );
}
