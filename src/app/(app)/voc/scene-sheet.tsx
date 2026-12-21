"use client";

// 场景抽屉（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：分析·售前与场景里点一个类目 × 场景打开，标题「X 用在 Y」，写本期段数、占比与上一段占比，
// 列出买家在这个场景想解决的问题（需求摘要：本期与上一段的段数、在涨、涉及产品、一句原话）；
// 可切到「全部类目的这个场景」（同一摘要的段数相加），底部进原话列表看这个场景的原话。
import { QuoteIcon } from "lucide-react";
import { useState } from "react";
import { TagList } from "@/components/common/overflow-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VOC_SCENES, type VocInsightEvidence, type VocInsights, type VocNeed, type VocSceneCode } from "@/contracts/voc-insights";
import { num } from "../dashboard/dashboard-lib";
import { groupEvidence, groupKey, groupName, pct } from "./market-scenes";
import type { VocNames } from "./voc-lib";

const byCount = (a: VocNeed, b: VocNeed) => b.count - a.count || (b.prevCount ?? 0) - (a.prevCount ?? 0);

/** 「本期 n 段，上一段 m 段」；上一段没有数据时只写本期 */
const counts = (n: VocNeed) => `本期 ${num(n.count)} 段${n.prevCount != null ? `，上一段 ${num(n.prevCount)} 段` : ""}`;

/**
 * 几个类目同一场景的需求合并：摘要相同（忽略首尾空白与大小写）的段数相加、涉及产品取并集、原话取段数最多那条的。
 * 合并过的条目按合计重判在涨：比上一段多 40% 以上且本期不少于 3 段（和服务端口径一致）；上一段没有数据不判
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
function MiniQuote({ q }: { q: NonNullable<VocNeed["quote"]> }) {
  return (
    <blockquote className="border-l-2 border-(--semantic-color-text-link) pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
      <p dir="auto" className="whitespace-pre-line">{q.text}</p>
      {q.translation && q.translation !== q.text && <p className="mt-0.5 whitespace-pre-line text-muted-foreground">{q.translation}</p>}
      <footer className="mt-1 text-xs text-muted-foreground tabular-nums">{q.date}</footer>
    </blockquote>
  );
}

/** 抽屉里的需求列表：每条写摘要、在涨、本期与上一段的段数、涉及产品和一句原话 */
function NeedList({ items, names }: { items: VocNeed[]; names: VocNames }) {
  return (
    <ol className="grid divide-y divide-border">
      {items.map((need, i) => {
        const products = (need.productIds ?? []).map((id) => names.product(id));
        return (
          <li key={`${need.summary}:${i}`} className="grid gap-2 py-3.5 first:pt-0 last:pb-0">
            <div className="grid min-w-0 content-start gap-1">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-5 font-medium">
                <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">{need.summary}</span>
                {need.rising && <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">在涨</Badge>}
              </p>
              <p className="text-xs leading-5 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{counts(need)}</p>
              {products.length > 0 && <TagList items={products} max={3} />}
            </div>
            {need.quote && <MiniQuote q={need.quote} />}
          </li>
        );
      })}
    </ol>
  );
}

/** 打开的是哪个类目组（groupKey）的哪个场景 */
export type ScenePick = { group: string; scene: VocSceneCode };

type Props = {
  pick: ScenePick | null;
  insights: VocInsights;
  names: VocNames;
  onClose: () => void;
  onEvidence: (e: { productId?: string } & VocInsightEvidence) => void;
};

export function SceneSheet({ pick, onClose, ...rest }: Props) {
  return (
    <Sheet open={pick !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-xl">
        {pick && <SceneBody key={`${pick.group}:${pick.scene}`} pick={pick} onClose={onClose} {...rest} />}
      </SheetContent>
    </Sheet>
  );
}

/** 类目名以字母或数字结尾时和「用在」之间空一格，如「Tiny 2 用在视频会议」 */
const sceneTitle = (name: string, scene: VocSceneCode) => `${name}${/[A-Za-z0-9]$/.test(name) ? " " : ""}用在${VOC_SCENES[scene]}`;

function SceneBody({ pick, insights, names, onClose, onEvidence }: Props & { pick: ScenePick }) {
  const [all, setAll] = useState(false);
  const g = insights.groups.find((x) => groupKey(x) === pick.group);
  const r = g?.rows.find((x) => x.scene === pick.scene);
  if (!g || !r) {
    return (
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle>{VOC_SCENES[pick.scene]}</SheetTitle>
        <SheetDescription>当前筛选下这个类目没有提到这个场景的会话段。</SheetDescription>
      </SheetHeader>
    );
  }
  const sameScene = insights.groups.flatMap((x) => x.rows.filter((y) => y.scene === pick.scene && y.count > 0));
  const allCount = sameScene.reduce((s, y) => s + y.count, 0);
  const needs: VocNeed[] = all ? mergeNeeds(sameScene.map((y) => y.needs)) : [...r.needs].sort(byCount);
  const open = () => {
    onClose();
    onEvidence(all ? { scene: pick.scene } : { ...groupEvidence(g), scene: pick.scene });
  };
  return (
    <>
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle className="[overflow-wrap:anywhere]">{sceneTitle(all ? "全部类目" : groupName(g), pick.scene)}</SheetTitle>
        <SheetDescription className="tabular-nums">
          {all
            ? `本期 ${num(allCount)} 段，来自 ${num(sameScene.length)} 个类目`
            : `本期 ${num(r.count)} 段，占 ${r.share === null ? "—" : pct(r.share)}${r.prevShare !== null ? `（上一段 ${pct(r.prevShare)}）` : ""}`}
        </SheetDescription>
      </SheetHeader>
      <div className="scroll-y @container flex min-h-0 flex-1 flex-col gap-3 p-4">
        <h3 className="text-sm font-semibold">买家在这个场景想解决什么问题</h3>
        {needs.length === 0 ? (
          <p className="text-sm text-muted-foreground">这个场景还没有提取出需求摘要，点下方看原话。</p>
        ) : (
          <NeedList names={names} items={needs} />
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 border-t border-border p-4">
        <Button variant="outline" size="sm" onClick={open}>
          <QuoteIcon />
          看这个场景的原话
        </Button>
        {sameScene.length > 1 && (
          <Button variant="ghost" size="sm" onClick={() => setAll((x) => !x)}>
            {all ? `只看${groupName(g)}` : "看全部类目的这个场景"}
          </Button>
        )}
      </div>
    </>
  );
}
