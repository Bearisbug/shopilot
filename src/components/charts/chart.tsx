"use client";

import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  DoughnutController,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartData,
  type ChartOptions,
  type ChartType,
  type Plugin,
} from "chart.js";
import { useMemo, useSyncExternalStore } from "react";
import { Chart } from "react-chartjs-2";

// 通用 <Chart type> 不会自带控制器，用到的图表类型都要在这里注册；漏注册时直接打开该页会报「is not a registered controller」
ChartJS.register(BarController, DoughnutController, LineController, CategoryScale, LinearScale, BarElement, LineElement, PointElement, ArcElement, Tooltip, Legend, Filler);

/** 图表配色：系列色取应用层的图表色板 --viz-1…6（globals.css），按序取、不循环，单系列用第一色；文字、网格和表面取 brand/ 的 tokens */
export type BrandColors = { link: string; muted: string; text: string; border: string; grid: string; track: string; surface: string; raised: string; series: string[]; success: string; warning: string; error: string; decorative: string };

function read(): BrandColors | null {
  if (typeof document === "undefined") return null;
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    link: v("--semantic-color-text-link"),
    muted: v("--semantic-color-text-secondary"),
    text: v("--semantic-color-text-primary"),
    border: v("--semantic-color-border-subtle"),
    grid: v("--viz-grid"),
    track: v("--viz-track"),
    surface: v("--semantic-color-surface-sunken"),
    raised: v("--semantic-color-surface-raised"),
    decorative: v("--semantic-color-surface-decorative"),
    success: v("--semantic-color-feedback-success"),
    warning: v("--semantic-color-feedback-warning"),
    error: v("--semantic-color-feedback-error"),
    series: [1, 2, 3, 4, 5, 6].map((i) => v(`--viz-${i}`)),
  };
}

/** 全局默认：字体与正文同一套，tooltip 与面板同色。各页传入的 options 覆盖不到这里，不会退回 Chart.js 的默认黑底 */
function applyDefaults(c: BrandColors | null): BrandColors | null {
  if (!c) return c;
  ChartJS.defaults.font.family = getComputedStyle(document.body).fontFamily;
  ChartJS.defaults.font.size = 12;
  ChartJS.defaults.color = c.muted;
  Object.assign(ChartJS.defaults.plugins.tooltip, {
    backgroundColor: c.raised,
    titleColor: c.text,
    bodyColor: c.text,
    footerColor: c.muted,
    borderColor: c.border,
    borderWidth: 1,
    cornerRadius: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--aui-radius")),
    padding: 8,
    titleFont: { size: 12, weight: 600 },
    bodyFont: { size: 12 },
    footerFont: { size: 12 },
  });
  return c;
}

const darkMode = "(prefers-color-scheme: dark)";
let cached: { dark: boolean; colors: BrandColors | null } | undefined;
function snapshot() {
  const dark = window.matchMedia(darkMode).matches;
  if (cached?.dark !== dark) cached = { dark, colors: applyDefaults(read()) };
  return cached.colors;
}
function subscribe(notify: () => void) {
  const query = window.matchMedia(darkMode);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
export function useBrandColors(): BrandColors | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

/** 同一组颜色只生成一次图案：每次渲染拿到同一个对象，图表不会因为图案换了引用而整张重画 */
const patterns = new Map<string, CanvasPattern>();

/** 斜纹是颜色之外的备用线索：系统开了「增强对比度」或强制配色时给第一组数据铺上，平时返回纯色。
    底是系列色本身，纹路是叠在上面的细线（传了 bg 用表面色，三成透明）。 */
export function stripes(color: string, bg?: string): CanvasPattern | string {
  if (typeof document === "undefined" || !window.matchMedia("(prefers-contrast: more), (forced-colors: active)").matches) return color;
  const key = `${color}|${bg ?? ""}`;
  const cached = patterns.get(key);
  if (cached) return cached;
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 8;
  const g = c.getContext("2d");
  if (!g) return color;
  g.fillStyle = color;
  g.fillRect(0, 0, 8, 8);
  g.globalAlpha = 0.3;
  g.strokeStyle = bg ?? "#fff";
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(-2, 10);
  g.lineTo(10, -2);
  g.moveTo(-2, 2);
  g.lineTo(2, -2);
  g.moveTo(6, 10);
  g.lineTo(10, 6);
  g.stroke();
  const pattern = g.createPattern(c, "repeat");
  if (!pattern) return color;
  patterns.set(key, pattern);
  return pattern;
}

export function BrandChart<T extends ChartType>({ type, data, options, label, height = 240, plugins }: { type: T; data: ChartData<T>; options?: ChartOptions<T>; label: string; height?: number; /** 只给这一张图用的插件（如趋势图上的标注线） */ plugins?: Plugin<T>[] }) {
  const colors = useBrandColors();
  const merged = useMemo(() => {
    const horizontal = (options as { indexAxis?: string } | undefined)?.indexAxis === "y";
    const stacked = data.datasets.some((d) => "stack" in d && d.stack !== undefined);
    const base = {
      responsive: true,
      maintainAspectRatio: false,
      // 柱子最粗 24px，多出来的槽位留白；数据端 4px 圆角，基线一端保持直角。堆叠时每段在数据端让出 2px 卡片底色，段与段靠缝分开而不是描边
      datasets: { bar: { maxBarThickness: 24, borderRadius: 4, borderColor: colors?.raised, borderWidth: stacked ? (horizontal ? { right: 2 } : { top: 2 }) : 0 } },
      plugins: {
        legend: { display: false, labels: { color: colors?.muted, boxWidth: 10, boxHeight: 10, font: { size: 12 } } },
      },
      scales:
        type === "doughnut" || type === "pie"
          ? undefined
          : {
              x: { grid: { display: false }, border: { display: false }, ticks: { color: colors?.muted, font: { size: 12 } } },
              y: { grid: { color: colors?.grid }, border: { display: false }, ticks: { color: colors?.muted, font: { size: 12 }, precision: 0 }, beginAtZero: true },
            },
    };
    // 统计图直接画出当前数值（MOTION-043）：首次绘制、数据刷新、容器改宽、明暗切换和悬停都不经过中间帧。
    // Chart.js 不读系统的「减少动态效果」，这里对所有人关闭，放在各页 options 之后，页面传入的配置改不回去。
    return { ...base, ...options, animation: false, plugins: { ...base.plugins, ...(options as { plugins?: object })?.plugins } } as ChartOptions<T>;
  }, [colors, data, options, type]);
  // 颜色在首次提交前读不到（服务端渲染与水合的那一帧）：只留出高度，不画占位块，图表出现时不闪
  if (!colors) return <div style={{ height }} aria-busy="true" />;
  return (
    <div style={{ height }} className="relative">
      <Chart type={type} data={data} options={merged} plugins={plugins} aria-label={label} role="img" />
    </div>
  );
}
