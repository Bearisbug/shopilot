"use client";

// 这页数字有多可靠（voc2 方案 §5.1 W9）：平时折成一行摘要；未识别产品、「其他」、缺发货时间任一项超线时默认展开，并把超线的那项标出来。
import { ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { VocBriefFacts } from "@/contracts/voc-ai";
import { VOC_QUALITY_WARN } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { ClusterDialog } from "./cluster-dialog";
import type { VocCtx } from "./voc-ctx";
import { pctText } from "./voc-fmt";
import { weekRange } from "./voc-lib";

const REASONS = [
  ["unlinked", "商品未关联"],
  ["noOrder", "未查到订单"],
  ["insufficient", "线索不足"],
  ["manual", "人工指定"],
] as const;

export function WeekQuality({ quality: q, ctx }: { quality: VocBriefFacts["quality"]; ctx: VocCtx }) {
  const [clusters, setClusters] = useState(false);
  const warn = { unmatched: q.unmatchedShare > VOC_QUALITY_WARN.unmatched, other: q.otherShare > VOC_QUALITY_WARN.other, approx: q.approxShippedShare > VOC_QUALITY_WARN.approxShipped };
  const anyWarn = warn.unmatched || warn.other || warn.approx;
  const reasons = REASONS.filter(([k]) => q.unmatchedReasons[k] > 0)
    .map(([k, label]) => `${label} ${num(q.unmatchedReasons[k])} 段`)
    .join("、");
  const rows: Array<{ key: string; label: string; value: string; note: string; warn?: boolean; action?: React.ReactNode }> = [
    { key: "unextracted", label: "还没提取的会话", value: `${num(q.unextracted)} 段`, note: "这周开始、AI 还没提取出问题的会话，不在任何数字里；提取完会补进来。" },
    {
      key: "unmatched",
      label: "未识别产品",
      value: pctText(q.unmatchedShare),
      note: `这些会话没认出问的是哪个产品，只算进合计，不算进任何产品的问题率${reasons ? `。原因：${reasons}` : ""}。`,
      warn: warn.unmatched,
      action: (
        <Button size="sm" variant="outline" onClick={() => ctx.params.goExplore({ lens: "product", range: weekRange(ctx.params.week) })}>
          看原因
        </Button>
      ),
    },
    {
      key: "other",
      label: "「其他」占比",
      value: pctText(q.otherShare),
      note: `归不进任何类别的会话${q.otherBaseShare === null ? "" : `，平时 ${pctText(q.otherBaseShare)}`}。占比高说明有新的问题类型还没建类别。`,
      warn: warn.other,
      action: (
        <Button size="sm" variant="outline" onClick={() => setClusters(true)}>
          看聚类建议
        </Button>
      ),
    },
    { key: "approx", label: "缺发货时间", value: pctText(q.approxShippedShare), note: "这些订单平台没给发货时间，按下单日计入发货量，问题率的分母会略有出入。", warn: warn.approx },
    { key: "legacy", label: "旧版提取", value: `${num(q.legacy)} 段`, note: "旧版提取没有二级、诉求、功能、需求和竞品，这些会话只算进问题类别。" },
    { key: "duplicates", label: "去重少算的", value: `${num(q.duplicates)} 段`, note: "同一买家同一订单同一类问题一周内反复问，只算一次。" },
    { key: "corrected", label: "已纠错", value: `${num(q.corrected)} 段`, note: "组长改过类别或产品的会话，数字按改后的算。" },
  ];
  const summary = rows.filter((r) => ["unextracted", "unmatched", "other", "approx"].includes(r.key));
  return (
    <details open={anyWarn} className="group rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
      <summary className="focus-ring flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-(--semantic-radius-lg) px-4 py-3 text-sm md:px-5 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        <span className="font-medium">这页数字有多可靠</span>
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground tabular-nums group-open:hidden">
          {summary.map((r) => (
            <span key={r.key}>
              {r.label} {r.value}
            </span>
          ))}
        </span>
      </summary>
      <dl className="grid gap-x-group gap-y-3 border-t border-line px-4 py-4 md:grid-cols-2 md:px-5">
        {rows.map((r) => (
          <div key={r.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5">
            <dt className={cn("flex items-center gap-1.5 text-sm font-medium", r.warn && "text-(--console-text-warning)")}>
              {r.warn && <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />}
              {r.label}
              {r.warn && <span className="sr-only">（偏高）</span>}
            </dt>
            <dd className="text-end text-sm font-medium tabular-nums">{r.value}</dd>
            <dd className="type-note col-span-2 text-pretty">{r.note}</dd>
            {r.action && <dd className="col-span-2 mt-1">{r.action}</dd>}
          </div>
        ))}
      </dl>
      <ClusterDialog open={clusters} onOpenChange={setClusters} query={ctx.params.weekQuery} canManage={ctx.isAdmin} />
    </details>
  );
}
