"use client";

// 详情抽屉里的趋势图（voc2 方案 §5.3 ③、§7.7 标注）：本项、同类目其他型号平均、突增线，一根纵轴；
// 有标注的那一周画竖虚线和标注名；段数只进悬停提示，不加第二根轴。图下面有同一份数字的表。
import type { Chart, Plugin } from "chart.js";
import { PlusIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BrandChart, useBrandColors } from "@/components/charts/chart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_SPIKE, type VocTrendPoint } from "@/contracts/voc";
import { vocAnnotationBody, type VocAnnotation, type VocMeasure } from "@/contracts/voc-v2";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { useAddAnnotation, useRemoveAnnotation } from "./voc-data";
import { DASH, basisText } from "./voc-fmt";
import { weekRange } from "./voc-lib";

function LegendLine({ color, dashed, children }: { color: string; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("inline-block w-4 border-t-2", dashed && "border-dashed")} style={{ borderColor: color }} />
      {children}
    </span>
  );
}

/** 标注落在哪一周（下标）；不在图上的为 -1 */
export const annotationWeek = (trend: VocTrendPoint[], day: string) => trend.findIndex((p) => day >= p.start && day <= weekRange(p.start).to);

/** 竖虚线加标注名：同一周的几条标注并成一行 */
function annotationPlugin(marks: Array<{ index: number; label: string }>, ink: string, line: string): Plugin<"line"> {
  return {
    id: "vocAnnotations",
    afterDatasetsDraw(chart: Chart) {
      const { ctx, chartArea, scales } = chart;
      ctx.save();
      ctx.font = "12px sans-serif";
      ctx.textBaseline = "top";
      for (const m of marks) {
        const x = scales.x.getPixelForValue(m.index);
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, chartArea.top);
        ctx.lineTo(x, chartArea.bottom);
        ctx.stroke();
        const w = ctx.measureText(m.label).width;
        ctx.fillStyle = ink;
        ctx.fillText(m.label, Math.min(Math.max(chartArea.left, x + 4), chartArea.right - w), chartArea.top + 2);
      }
      ctx.restore();
    },
  };
}

export function DetailTrend({ name, trend, basis, annotations, productId, market }: { name: string; trend: VocTrendPoint[]; basis: VocMeasure["basis"]; annotations: VocAnnotation[]; /** 新标注限定的产品、市场（跟着这一项） */ productId?: string; market?: string }) {
  const colors = useBrandColors();
  const byRate = basis === "rate";
  const own = trend.map((p) => (byRate ? p.rate : p.count));
  const peers = byRate && trend.some((p) => p.peers !== null) ? trend.map((p) => p.peers) : null;
  const line = trend.some((p) => p.line !== null) ? trend.map((p) => p.line) : null;
  const marks = useMemo(() => {
    const by = new Map<number, string[]>();
    for (const a of annotations) {
      const i = annotationWeek(trend, a.day);
      if (i >= 0) by.set(i, [...(by.get(i) ?? []), a.label]);
    }
    return [...by].map(([index, labels]) => ({ index, label: labels.join("、") }));
  }, [annotations, trend]);
  const plugins = useMemo(() => (colors ? [annotationPlugin(marks, colors.text, colors.muted)] : []), [marks, colors]);
  const fmt = (v: number | null) => basisText(v, basis);
  const label = `${name}近 ${trend.length} 周${byRate ? "问题率" : "段数"}：${trend.map((p, i) => `${p.label} 那周 ${fmt(own[i])}`).join("，")}`;
  const height = 220;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      {!colors ? (
        <div style={{ height: height + 24 }} className="rounded-md bg-muted motion-safe:animate-pulse" aria-hidden />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <LegendLine color={colors.series[0]}>
              {name}
              {byRate ? "" : "（段数）"}
            </LegendLine>
            {peers && <LegendLine color={colors.muted}>同类目其他型号平均</LegendLine>}
            {line && (
              <LegendLine color={colors.muted} dashed>
                突增线 = 平时 × {VOC_SPIKE.multiple}
              </LegendLine>
            )}
          </div>
          <BrandChart
            key={marks.map((m) => `${m.index}${m.label}`).join("|")}
            type="line"
            height={height}
            label={label}
            plugins={plugins}
            data={{
              labels: trend.map((p) => p.label),
              datasets: [
                { label: name, data: own, borderColor: colors.series[0], backgroundColor: colors.series[0], borderWidth: 2, pointRadius: 4, pointHoverRadius: 5, pointBorderColor: colors.raised, pointBorderWidth: 2, tension: 0, order: 0 },
                ...(peers ? [{ label: "同类目其他型号平均", data: peers, borderColor: colors.muted, backgroundColor: colors.muted, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0, order: 1 }] : []),
                ...(line ? [{ label: "突增线", data: line, borderColor: colors.muted, backgroundColor: colors.muted, borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 0, tension: 0, order: 2 }] : []),
              ],
            }}
            options={{
              interaction: { mode: "index", intersect: false },
              layout: { padding: { top: 4 } },
              scales: {
                x: { grid: { display: false }, border: { display: false }, ticks: { color: colors.muted, font: { size: 12 } } },
                y: { grid: { color: colors.grid }, border: { display: false }, beginAtZero: true, grace: "12%", ticks: { color: colors.muted, font: { size: 12 }, precision: byRate ? undefined : 0, maxTicksLimit: 5, callback: (v) => `${v}${byRate ? "‰" : ""}` } },
              },
              plugins: {
                tooltip: {
                  callbacks: {
                    title: (items) => `${trend[items[0].dataIndex].start.slice(5)} 那周`,
                    label: (c) => `${c.dataset.label}：${fmt(c.parsed.y)}`,
                    footer: (items) => {
                      const i = items[0].dataIndex;
                      const mark = marks.find((m) => m.index === i);
                      return [`去重会话 ${num(trend[i].count)} 段`, ...(mark ? [`标注：${mark.label}`] : [])];
                    },
                  },
                },
              },
            }}
          />
        </>
      )}
      <details className="group text-sm">
        <summary className="focus-ring w-fit cursor-pointer rounded-sm text-xs text-muted-foreground hover:text-foreground">逐周的数</summary>
        <div className="mt-2 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>周</TableHead>
                <TableHead numeric>{byRate ? "问题率" : "段数"}</TableHead>
                {peers && <TableHead numeric>同类目平均</TableHead>}
                {line && <TableHead numeric>突增线</TableHead>}
                {byRate && <TableHead numeric>去重会话</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {trend.map((p, i) => (
                <TableRow key={p.start}>
                  <TableCell className="tabular-nums">{p.start.slice(5)} 那周</TableCell>
                  <TableCell numeric>{fmt(own[i])}</TableCell>
                  {peers && <TableCell numeric>{p.peers === null ? DASH : fmt(p.peers)}</TableCell>}
                  {line && <TableCell numeric>{p.line === null ? DASH : fmt(p.line)}</TableCell>}
                  {byRate && <TableCell numeric>{num(p.count)} 段</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </details>
      <Annotations annotations={annotations} trend={trend} productId={productId} market={market} />
    </div>
  );
}

/** 标注：某一天发生了什么（推了固件、大促），所有趋势图在那一周画竖虚线；组长和管理员都能加、能删 */
function Annotations({ annotations, trend, productId, market }: { annotations: VocAnnotation[]; trend: VocTrendPoint[]; productId?: string; market?: string }) {
  const add = useAddAnnotation();
  const remove = useRemoveAnnotation();
  const [open, setOpen] = useState(false);
  const last = trend.at(-1);
  const [day, setDay] = useState(last ? weekRange(last.start).to : "");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const shown = annotations.filter((a) => annotationWeek(trend, a.day) >= 0);
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const body = vocAnnotationBody.safeParse({ day, label, productId, market });
    if (!body.success) return setError(label.trim() ? "日期或名称不对：名称最多 30 个字。" : "请写标注名，例如「推了固件 1.2.4」。");
    setError(null);
    add.mutate(body.data, {
      onSuccess: () => {
        toast.success("已标注，趋势图上会画出这一天所在的那一周。");
        setLabel("");
        setOpen(false);
      },
      onError: (e) => setError(errorText(e)),
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label="标注" className="flex flex-wrap items-center gap-1.5">
        {shown.map((a) => (
          <li key={a.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-well py-0.5 ps-2.5 pe-1 text-xs tabular-nums">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {a.day.slice(5)} {a.label}
            </span>
            <button type="button" className="focus-ring state-layer flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground" aria-label={`删除标注「${a.label}」`} disabled={remove.isPending} onClick={() => remove.mutate(a.id, { onError: (e) => toast.error(errorText(e)) })}>
              <XIcon className="size-3" aria-hidden />
            </button>
          </li>
        ))}
        {!open && (
          <li>
            <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
              <PlusIcon aria-hidden />
              标注一天
            </Button>
          </li>
        )}
      </ul>
      {open && (
        <form onSubmit={submit} className="flex flex-wrap items-start gap-2" aria-label="标注一天">
          <Input type="date" aria-label="哪一天" value={day} min={trend[0]?.start} max={last ? weekRange(last.start).to : undefined} onChange={(e) => setDay(e.target.value)} className="w-40" required />
          <Input aria-label="标注名" placeholder="例如：推了固件 1.2.4" value={label} maxLength={30} onChange={(e) => setLabel(e.target.value)} className="min-w-40 flex-1" aria-invalid={error ? true : undefined} aria-describedby={error ? "voc-annotation-error" : undefined} />
          <Button type="submit" size="sm" disabled={add.isPending}>
            {add.isPending && <Spinner />}
            保存
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
            取消
          </Button>
          {error && (
            <p id="voc-annotation-error" role="alert" className="w-full text-xs text-destructive">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
