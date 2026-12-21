"use client";

// 指标名（voc2 方案 §6.1）：带虚下划线，点开一个弹层，固定四行：一句话定义、带入实际数字的算式、样本、可靠程度；底部「全部口径」打开口径面板。
// 文案只取 contracts/voc-metrics.ts 那一份。
import { createContext, use } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { VOC_COMPARE_TEXT, VOC_METRICS, type VocMetricKey } from "@/contracts/voc-metrics";
import type { VocMeasure } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { RELIABILITY_TEXT, formulaText, sampleText } from "./voc-fmt";

/** 打开口径面板；分享网页这类没有面板的地方不提供，弹层里就没有「全部口径」 */
export const MetricsPanelContext = createContext<(() => void) | null>(null);

export type MetricDetail = { formula?: string; sample?: string; reliability?: string };

/** 口径的四行：measure 给了就带入它的数，detail 里写了的以 detail 为准 */
export function metricRows(metric: VocMetricKey, measure?: VocMeasure | null, weeks = 1, detail: MetricDetail = {}): Array<{ label: string; text: string }> {
  const def = VOC_METRICS[metric];
  const generic = def.denominator ? `${def.numerator} ÷ ${def.denominator}` : (def.numerator ?? "不是算出来的数，按定义取");
  const withMeasure = measure && (metric === "rate" || metric === "segments" || metric === "ratio" || metric === "base");
  const formula =
    detail.formula ??
    (withMeasure && metric === "ratio" && measure.ratio !== null && measure.value !== null && measure.base !== null
      ? `${measure.value} ÷ ${measure.base} = ${measure.ratio.toFixed(1)} 倍`
      : withMeasure && metric !== "ratio" && metric !== "base"
        ? formulaText(measure, weeks)
        : generic);
  return [
    { label: "定义", text: def.definition },
    { label: "算式", text: formula },
    { label: "样本", text: detail.sample ?? (measure ? sampleText(measure) : [def.numerator && `分子：${def.numerator}`, def.denominator && `分母：${def.denominator}`].filter(Boolean).join("；") || "计数，没有分母") },
    { label: "可靠程度", text: detail.reliability ?? (measure ? `${RELIABILITY_TEXT[measure.reliability]}${measure.note ? `（${measure.note}）` : ""}。${def.reliability}` : def.reliability) },
  ];
}

export function MetricLabel({ metric, measure, weeks, detail, children, className }: { metric: VocMetricKey; measure?: VocMeasure | null; /** 本期几周，算式里用 */ weeks?: number; detail?: MetricDetail; children?: React.ReactNode; className?: string }) {
  const openAll = use(MetricsPanelContext);
  const def = VOC_METRICS[metric];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${def.name}的口径`} className={cn("focus-ring -mx-0.5 cursor-help rounded-sm px-0.5 text-left underline decoration-(--aui-border-strong) decoration-dashed decoration-1 underline-offset-4 hover:decoration-foreground", className)}>
          {children ?? def.name}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-0 p-0">
        <p className="border-b border-line px-3 py-2 text-sm font-semibold">{def.name}</p>
        <dl className="flex flex-col gap-2 px-3 py-2.5">
          {metricRows(metric, measure, weeks, detail).map((r) => (
            <div key={r.label} className="grid grid-cols-[4.5em_minmax(0,1fr)] gap-x-2 text-[13px] leading-5">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="text-pretty tabular-nums [overflow-wrap:anywhere]">{r.text}</dd>
            </div>
          ))}
        </dl>
        <p className="flex items-center justify-between gap-3 border-t border-line px-3 py-2 text-xs text-muted-foreground">
          <span className="min-w-0">{def.compare ? VOC_COMPARE_TEXT[def.compare].split("：")[0] : "这个数不做对比"}</span>
          {openAll && (
            <button type="button" className="focus-ring shrink-0 rounded-sm font-medium text-(--semantic-color-text-link)" onClick={openAll}>
              全部口径
            </button>
          )}
        </p>
      </PopoverContent>
    </Popover>
  );
}
