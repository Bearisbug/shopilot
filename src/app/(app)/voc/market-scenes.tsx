"use client";

// 市场页签的「哪类产品在什么场景用」（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：按产品类目并排，每个场景一条本期占比条，竖线是上一期。
// 场景和需求摘要共用一次点击打开的原文列表。
import { ChevronRightIcon, MapPinnedIcon, QuoteIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { dateText, compareRange, weekEnd } from "./voc-range";
import { VOC_SCENES, VOC_SCENE_MIN, VOC_SCENE_RISE_PP, type VocInsightEvidence, type VocInsights, type VocSceneGroup, type VocSceneRow } from "@/contracts/voc-insights";
import { VOC_NO_PRODUCT, type VocWeek } from "@/contracts/voc";
import { num } from "../dashboard/dashboard-lib";
import { PanelHead, VocEmpty, VocPanel } from "./voc-parts";


/** 百分比取整；不为 0 的小比例写「<1%」，不满 100% 的写「>99%」，和旁边的段数对得上 */
export const pct = (x: number) => {
  const r = Math.round(x * 100);
  return x > 0 && r === 0 ? "<1%" : x < 1 && r === 100 ? ">99%" : `${r}%`;
};
/** 本期没有样本时占比写「—」 */
const share = (x: number | null) => (x === null ? "—" : pct(x));

/** 类目组的名称 */
export function groupName(g: Pick<VocSceneGroup, "kind" | "category">): string {
  return g.kind === "unmatched" ? "未识别产品" : g.kind === "uncategorized" ? "未填类目的产品" : (g.category ?? "");
}

/** 进原文列表用的限定：未识别产品按产品「none」筛，其余按类目名（未填类目是空字符串） */
export function groupEvidence(g: VocSceneGroup): { productId?: string } & VocInsightEvidence {
  return g.kind === "unmatched" ? { productId: VOC_NO_PRODUCT } : { productCategory: g.category ?? "" };
}

function prevNote(g: VocSceneGroup) {
  if (!g.total) return "本期没有明确用途，仅展示上期。";
  if (g.kind !== "category") return "类目待确认，暂不判断涨幅。";
  if (g.prevState === "none") return "上期没有可比样本。";
  if (g.prevState === "small") return `上期不足 ${VOC_SCENE_MIN} 段，暂不判断涨幅。`;
  return null;
}

/** 所有类目都用 0 至 100% 的同一刻度。读屏从对应文字获取数值。 */
export function CompareBar({ value, base }: { value: number; base: number | null }) {
  return (
    <span aria-hidden="true" className="relative block h-1.5 min-w-12 rounded-full bg-muted">
      <span className="block h-full rounded-full bg-(--semantic-color-dashboard-pink-solid)" style={{ width: `${value * 100}%` }} />
      {base !== null && <span className="absolute -top-0.5 -bottom-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/75" style={{ left: `${base * 100}%` }} />}
    </span>
  );
}

type OpenEvidence = (e: { productId?: string } & VocInsightEvidence) => void;
type InsightProps = { insights: VocInsights; onEvidence: OpenEvidence };

function dates(weeks: VocWeek[]) {
  const current = { from: weeks[0].start, to: weekEnd(weeks[weeks.length - 1]) };
  return { current: dateText(current), prior: dateText(compareRange(current)) };
}

export function ScenePanel({ insights, weeks, onEvidence }: InsightProps & { weeks: VocWeek[] }) {
  const groups = insights.groups;
  const range = weeks.length > 0 ? dates(weeks) : null;
  return (
    <VocPanel className="@container">
      <PanelHead icon={MapPinnedIcon} title="哪类产品在什么场景用" description="按同类目中明确提到用途的会话段计算占比。点场景查看买家原话。">
        {range && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-1.5 w-3 rounded-full bg-(--semantic-color-dashboard-pink-solid)" />本期 {range.current}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="mx-1 h-3 w-0.5 bg-foreground/75" />上期 {range.prior}</span>
          </div>
        )}
      </PanelHead>
      {groups.length === 0 ? (
        <VocEmpty icon={QuoteIcon} title="没有明确的使用场景" description={insights.totals.segments ? `这 ${num(insights.totals.segments)} 段买家发言未匹配到明确用途。客服推荐和商品标题不计入。` : "换个时间范围或清除筛选再看。"} />
      ) : (
        <>
          <div className={cn("grid grid-cols-1 gap-x-8 gap-y-5", groups.length > 1 && "@2xl:grid-cols-2", groups.length > 2 && groups.length !== 4 && "@5xl:grid-cols-3")}>
            {groups.map((g) => (
              <SceneGroup key={`${g.kind}:${g.category ?? ""}`} g={g} onPick={(r) => onEvidence({ ...groupEvidence(g), scene: r.scene })} />
            ))}
          </div>
          <p className="mt-3 border-t border-border pt-3 text-xs leading-5 text-pretty text-muted-foreground">
            「涨得快」表示占比上升至少 {VOC_SCENE_RISE_PP} 个百分点。本期该场景、上期该类目均需至少 {VOC_SCENE_MIN} 段。
          </p>
        </>
      )}
    </VocPanel>
  );
}

function SceneGroup({ g, onPick }: { g: VocSceneGroup; onPick: (r: VocSceneRow) => void }) {
  const note = prevNote(g);
  const title = groupName(g);
  return (
    <section aria-label={title} className="grid min-w-0 content-start gap-1.5">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm font-semibold">
        <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
        <span className="flex shrink-0 gap-2 text-xs font-normal text-muted-foreground tabular-nums">
          本期 {num(g.total)} 段{g.prevTotal !== null && ` · 上期 ${num(g.prevTotal)} 段`}
        </span>
      </h3>
      <ul className="-mx-2 grid gap-0.5">
        {g.rows.map((r) => (
          <li key={r.scene}>
            <button type="button" disabled={!r.count} aria-label={`${title} · ${VOC_SCENES[r.scene]}，本期 ${num(r.count)} 段，占 ${share(r.share)}，上期 ${share(r.prevShare)}${r.rising ? "，涨得快" : r.small ? "，样本少" : ""}${r.count ? "，查看买家原话" : ""}`}
              onClick={() => onPick(r)} className="state-layer focus-ring grid w-full gap-2 rounded-md px-2 py-2 text-left">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="min-w-0 [overflow-wrap:anywhere]">{VOC_SCENES[r.scene]}</span>
                {r.rising && <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">涨得快</Badge>}
                {r.small && r.count > 0 && <Badge variant="outline">样本少</Badge>}
                <span className="ml-auto shrink-0 tabular-nums">
                  <span className="mr-1.5 text-xs text-muted-foreground">{num(r.count)} 段</span>
                  <span className="font-medium">{share(r.share)}</span>
                </span>
              </span>
              {r.share !== null && <CompareBar value={r.share} base={r.prevShare} />}
              {r.prevShare !== null ? (
                <span className="text-xs text-muted-foreground tabular-nums">上期 {pct(r.prevShare)} · {num(r.prevCount ?? 0)} 段</span>
              ) : g.rows.length > 1 && r !== g.rows.at(-1) ? (
                <span aria-hidden className="hidden h-4 @2xl:block" />
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      {note && <p className="text-xs text-pretty text-muted-foreground">{note}</p>}
    </section>
  );
}

/** 优先让不同场景各有一条代表性需求，避免同一场景挤占整个面板。 */
export function NeedsPanel({ insights, onEvidence }: InsightProps) {
  const needs = insights.groups
    .flatMap((g) => g.rows.flatMap((r) => r.needs.map((need, index) => ({ g, r, need, index }))))
    .sort((a, b) => a.index - b.index || b.need.count - a.need.count || b.r.count - a.r.count)
    .slice(0, 4);
  if (!insights.totals.sceneSegments) return null;
  return (
    <VocPanel>
      <PanelHead icon={QuoteIcon} title="买家想解决什么问题" description="同一场景下，相同的需求摘要合并计数。点开查看该场景的全部原话。" />
      {needs.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有提取出需求摘要。点上方场景可查原话。</p>
      ) : (
        <ul className="-mx-2 -my-2 divide-y divide-border">
          {needs.map(({ g, r, need, index }) => (
            <li key={`${g.kind}:${g.category}:${r.scene}:${index}`}>
              <button type="button" onClick={() => onEvidence({ ...groupEvidence(g), scene: r.scene })}
                className="state-layer focus-ring grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-2.5 text-left">
                <span className="text-sm leading-5 font-medium text-pretty [overflow-wrap:anywhere]">{need.summary}</span>
                <ChevronRightIcon aria-hidden className="row-span-2 size-4 text-muted-foreground" />
                <span className="text-xs leading-5 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                  {groupName(g)} · {VOC_SCENES[r.scene]} · {num(need.count)} 段
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </VocPanel>
  );
}
