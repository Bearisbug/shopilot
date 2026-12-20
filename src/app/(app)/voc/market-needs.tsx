"use client";

// 市场页签的「买家想解决什么问题」（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：按本期段数排的全部需求，每条带场景、本期与前期段数、在涨、涉及产品、一句原话。
// 列表在面板和场景抽屉里共用；面板里点一条打开它所在的场景抽屉。
import { ChevronRightIcon, QuoteIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VOC_SCENES, type VocInsights, type VocNeed, type VocSceneGroup, type VocSceneRow } from "@/contracts/voc-insights";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { groupName } from "./market-scenes";
import { PanelHead, VocPanel } from "./voc-parts";
import type { VocNames } from "./voc-lib";

/** 面板里超过这么多条时先折叠 */
const NEEDS_FOLD = 8;

const byCount = (a: VocNeed, b: VocNeed) => b.count - a.count || (b.prevCount ?? 0) - (a.prevCount ?? 0);

/** 「本期 n 段，前期 m 段」；前期没有数据时只写本期 */
const counts = (n: VocNeed) => `本期 ${num(n.count)} 段${n.prevCount != null ? `，前期 ${num(n.prevCount)} 段` : ""}`;

/**
 * 几个类目同一场景的需求合并：摘要相同（忽略首尾空白与大小写）的段数相加、涉及产品取并集、原话取段数最多那条的。
 * 合并过的条目按合计重判在涨：比前期多 40% 以上且本期不少于 3 段（和服务端口径一致）；前期没有数据不判
 */
export function mergeNeeds(lists: VocNeed[][]): VocNeed[] {
  const by = new Map<string, { need: VocNeed; parts: VocNeed[] }>();
  for (const n of lists.flat()) {
    const k = n.summary.trim().toLowerCase();
    const hit = by.get(k);
    if (hit) hit.parts.push(n);
    else by.set(k, { need: n, parts: [n] });
  }
  return [...by.values()]
    .map(({ need, parts }) => {
      if (parts.length === 1) return need;
      const count = parts.reduce((s, p) => s + p.count, 0);
      const prevCount = parts.every((p) => p.prevCount == null) ? null : parts.reduce((s, p) => s + (p.prevCount ?? 0), 0);
      return {
        summary: need.summary,
        count,
        prevCount,
        rising: prevCount !== null && count >= 3 && count * 10 >= prevCount * 14,
        productIds: [...new Set(parts.flatMap((p) => p.productIds ?? []))],
        quote: [...parts].sort(byCount).find((p) => p.quote)?.quote ?? null,
      };
    })
    .sort(byCount);
}

/** 一句买家原话：原文、译文（和原文不同才写）、日期；店内看，不遮 */
export function MiniQuote({ q }: { q: NonNullable<VocNeed["quote"]> }) {
  return (
    <blockquote className="border-l-2 border-(--semantic-color-text-link) pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
      <p dir="auto" className="whitespace-pre-line">{q.text}</p>
      {q.translation && q.translation !== q.text && <p className="mt-0.5 whitespace-pre-line text-muted-foreground">{q.translation}</p>}
      <footer className="mt-1 text-xs text-muted-foreground tabular-nums">{q.date}</footer>
    </blockquote>
  );
}

export type NeedItem = { key: string; need: VocNeed; /** 所在类目与场景，面板里写，抽屉里不写 */ where?: string; onOpen?: () => void };

/** stack：抽屉里窄，需求和原话上下排；面板够宽时左右排 */
export function NeedList({ items, names, stack }: { items: NeedItem[]; names: VocNames; stack?: boolean }) {
  return (
    <ol className="grid divide-y divide-border">
      {items.map(({ key, need, where, onOpen }) => {
        const products = (need.productIds ?? []).map((id) => names.product(id));
        return (
          <li key={key} className={cn("grid gap-2 py-3.5 first:pt-0 last:pb-0", !stack && "@2xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @2xl:gap-6")}>
            <div className="grid min-w-0 content-start gap-1">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-5 font-medium">
                {onOpen ? (
                  <button type="button" onClick={onOpen} aria-label={`${need.summary}，${where ? `${where}，` : ""}查看这个场景`}
                    className="focus-ring group inline-flex min-w-0 items-start gap-1 rounded-sm text-left">
                    <span className="min-w-0 text-pretty underline decoration-(--aui-border-strong) decoration-1 underline-offset-4 [overflow-wrap:anywhere] group-hover:decoration-current">{need.summary}</span>
                    <ChevronRightIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  </button>
                ) : (
                  <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">{need.summary}</span>
                )}
                {need.rising && <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">在涨</Badge>}
              </p>
              <p className="text-xs leading-5 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                {where && `${where} · `}
                {counts(need)}
              </p>
              {products.length > 0 && <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">涉及 {products.join("、")}</p>}
            </div>
            {need.quote && <MiniQuote q={need.quote} />}
          </li>
        );
      })}
    </ol>
  );
}

type Props = { insights: VocInsights; names: VocNames; onScene: (g: VocSceneGroup, r: VocSceneRow) => void };

/** 全部类目、全部场景的需求按本期段数排；同一摘要在不同类目或场景里各算一条 */
export function NeedsPanel({ insights, names, onScene }: Props) {
  const [expanded, setExpanded] = useState(false);
  if (!insights.totals.sceneSegments) return null;
  const items = insights.groups
    .flatMap((g) => g.rows.flatMap((r) => r.needs.map((need, i) => ({ g, r, need, i }))))
    .sort((a, b) => byCount(a.need, b.need))
    .map(({ g, r, need, i }): NeedItem => ({
      key: `${g.kind}:${g.category ?? ""}:${r.scene}:${i}`,
      need,
      where: `${groupName(g)} · ${VOC_SCENES[r.scene]}`,
      onOpen: () => onScene(g, r),
    }));
  const shown = expanded ? items : items.slice(0, NEEDS_FOLD);
  return (
    <VocPanel className="@container">
      <PanelHead icon={QuoteIcon} title="买家想解决什么问题" description="买家买这个产品是为了干什么，按本期段数排。一条问题可能对应几个产品。点一条看它所在的场景。" />
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有提取出需求摘要。点上方场景可查原话。</p>
      ) : (
        <>
          <NeedList items={shown} names={names} />
          {items.length > NEEDS_FOLD && (
            <Button variant="ghost" size="sm" className="mt-3 -ml-2" aria-expanded={expanded} onClick={() => setExpanded((x) => !x)}>
              {expanded ? "收起" : `展开全部 ${num(items.length)} 条`}
            </Button>
          )}
        </>
      )}
    </VocPanel>
  );
}
