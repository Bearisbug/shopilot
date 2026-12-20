"use client";

// 场景抽屉（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：市场页签点一个类目 × 场景打开，标题「X 用在 Y」，写本期段数、占比与前期占比，
// 列出买家在这个场景想解决的问题；可切到「全部类目的这个场景」（同一摘要的段数相加），底部进原文抽屉看这个场景的原话。
import { QuoteIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VOC_SCENES, type VocInsightEvidence, type VocInsights, type VocNeed, type VocSceneCode } from "@/contracts/voc-insights";
import { num } from "../dashboard/dashboard-lib";
import { NeedList, mergeNeeds } from "./market-needs";
import { groupEvidence, groupKey, groupName, pct } from "./market-scenes";
import type { VocNames } from "./voc-lib";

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
  const needs: VocNeed[] = all ? mergeNeeds(sameScene.map((y) => y.needs)) : [...r.needs].sort((a, b) => b.count - a.count || (b.prevCount ?? 0) - (a.prevCount ?? 0));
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
            : `本期 ${num(r.count)} 段，占 ${r.share === null ? "—" : pct(r.share)}${r.prevShare !== null ? `（前期 ${pct(r.prevShare)}）` : ""}`}
        </SheetDescription>
      </SheetHeader>
      <div className="scroll-y @container flex min-h-0 flex-1 flex-col gap-3 p-4">
        <h3 className="text-sm font-semibold">买家在这个场景想解决什么问题</h3>
        {needs.length === 0 ? (
          <p className="text-sm text-muted-foreground">这个场景还没有提取出需求摘要，点下方看原文。</p>
        ) : (
          <NeedList stack names={names} items={needs.map((need, i) => ({ key: `${need.summary}:${i}`, need }))} />
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 border-t border-border p-4">
        <Button variant="outline" size="sm" onClick={open}>
          <QuoteIcon />
          看这个场景的原文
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
