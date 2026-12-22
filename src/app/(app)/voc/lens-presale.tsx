"use client";

// 市场页「为什么问完没买」（API-VOC-001 insights=1）：上半块售前顾虑（段数、占售前、满 7 天下单率、少成交估算、商品页该补什么），
// 下半块类目 × 使用场景。下单率和场景占比都和上一段比。点顾虑的段数看原话，点场景打开场景抽屉。
import { useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_PRESALE_ORDER_DAYS } from "@/contracts/voc";
import { VOC_CONCERNS, VOC_CONCERN_LOW_PP, VOC_SCENES, VOC_SCENE_MIN, type VocConcernRow, type VocInsights } from "@/contracts/voc-insights";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { BaseBar, BaseBarLegend, COL, LensEmpty, LensSummary, NumButton, WidenAction, periodWord } from "./lens-parts";
import { ScenePanel, groupKey, groupName, pct } from "./market-scenes";
import { MetricLabel } from "./metric-label";
import { SceneSheet, type ScenePick } from "./scene-sheet";
import type { VocCtx } from "./voc-ctx";
import { DASH } from "./voc-fmt";
import { PanelSkeleton, TablePanel } from "./voc-parts";
import { LowTag, Money } from "./voc-tags";

/** 少成交（估算）：接口给了用接口的；没给时按「下单率和售前平均一样会多成交几单」在这里算单数，金额不估 */
export function lostOf(r: VocConcernRow, avg: number | null): { orders: number; amount: NonNullable<VocConcernRow["lost"]>["amount"] | null } | null {
  if (r.lost) return r.lost;
  if (r.lost === null || !r.low || avg === null || r.rate === null) return null;
  const orders = Math.round(r.eligible * (avg - r.rate));
  return orders > 0 ? { orders, amount: null } : null;
}

export function LensPresale({ ctx }: { ctx: VocCtx }) {
  const { params, d, names } = ctx;
  const [pick, setPick] = useState<ScenePick | null>(null);
  const insights = d.insights;
  // 概览先到、场景与售前洞察后到
  if (!insights) return <PanelSkeleton rows={6} />;
  const { totals, concerns } = insights;
  if (totals.presale === 0 && insights.groups.length === 0) return <LensEmpty action={<WidenAction params={params} />}>这段时间没有售前咨询，也没有买家说出用途</LensEmpty>;
  const low = concerns.rows.filter((r) => r.low);
  const lostOrders = low.reduce((s, r) => s + (lostOf(r, concerns.avg)?.orders ?? 0), 0);
  const rising = insights.groups.flatMap((g) => g.rows.filter((r) => r.rising).map((r) => `${groupName(g)}用在${VOC_SCENES[r.scene]}`));
  const rateDetail = {
    formula: totals.eligible ? `${num(totals.converted)} ÷ ${num(totals.eligible)} = ${pct(totals.converted / totals.eligible)}` : undefined,
    sample: `满 ${VOC_PRESALE_ORDER_DAYS} 天的售前段 ${num(totals.eligible)} 段，其中下了单 ${num(totals.converted)} 段；另有 ${num(totals.observing)} 段还没满 ${VOC_PRESALE_ORDER_DAYS} 天`,
  };
  return (
    <>
      <LensSummary>
        <span>
          {periodWord(params)} {num(totals.presale)} 段售前咨询{totals.segments > 0 && `（占全部会话 ${pct(totals.presale / totals.segments)}）`}，
          <MetricLabel metric="presaleRate" detail={rateDetail} /> {concerns.avg === null ? `${DASH}（都还没满 ${VOC_PRESALE_ORDER_DAYS} 天）` : pct(concerns.avg)}
          {concerns.avg !== null && concerns.prevAvg !== null && `，上一段 ${pct(concerns.prevAvg)}`}
        </span>
        {low.length > 0 && (
          <span>
            {num(low.length)} 个顾虑下单少{lostOrders > 0 && `，少成交约 ${num(lostOrders)} 单（估算）`}
          </span>
        )}
        {totals.segments > 0 && (
          <span>
            {num(totals.sceneSegments)} 段说出了用途（占 {pct(totals.sceneSegments / totals.segments)}）{rising.length > 0 && `，涨得快的场景：${rising.slice(0, 3).join("、")}${rising.length > 3 ? ` 等 ${num(rising.length)} 个` : ""}`}
          </span>
        )}
        {totals.observing > 0 && concerns.avg !== null && (
          <span>
            {num(totals.observing)} 段还没满 {VOC_PRESALE_ORDER_DAYS} 天，没算进下单率
          </span>
        )}
      </LensSummary>
      <div className="grid min-w-0 gap-section">
        {totals.presale > 0 && <Concerns ctx={ctx} insights={insights} rateDetail={rateDetail} />}
        <ScenePanel insights={insights} weeks={d.weeks} onScene={(g, r) => setPick({ group: groupKey(g), scene: r.scene })} />
      </div>
      <SceneSheet pick={pick} insights={insights} names={names} onClose={() => setPick(null)} onEvidence={(e) => params.openEvidence({ productId: e.productId, scene: e.scene, productCategory: e.productCategory })} />
    </>
  );
}

function Concerns({ ctx, insights, rateDetail }: { ctx: VocCtx; insights: VocInsights; rateDetail: { formula?: string; sample: string } }) {
  const { params } = ctx;
  const { concerns, totals } = insights;
  const max = Math.min(1, Math.max(0.0001, concerns.avg ?? 0, ...concerns.rows.map((r) => r.rate ?? 0)) * 1.1);
  return (
    <TablePanel>
      <h2 className="type-section-title mb-item px-3 pt-2">为什么问完没买</h2>
      {concerns.rows.length === 0 ? (
        <p className="px-3 pb-2 text-sm text-muted-foreground tabular-nums">这 {num(totals.presale)} 段售前咨询没有归到兼容性、价格这些顾虑里。</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>顾虑</TableHead>
                <TableHead numeric>段数</TableHead>
                <TableHead numeric className={COL[3]}>占售前</TableHead>
                <TableHead numeric>
                  <MetricLabel metric="presaleRate" detail={rateDetail} />
                </TableHead>
                <TableHead className={cn("w-36", COL[5])}>
                  <BaseBarLegend now="这个顾虑" base="售前平均" />
                </TableHead>
                <TableHead numeric className={COL[4]}>上一段</TableHead>
                <TableHead numeric className={COL[2]}>
                  <MetricLabel metric="lost" />
                </TableHead>
                <TableHead className={COL[6]}>商品页该补</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {concerns.rows.map((r) => {
                const name = VOC_CONCERNS[r.concern].name;
                const observing = r.count - r.eligible;
                const small = r.eligible < VOC_SCENE_MIN;
                const lost = lostOf(r, concerns.avg);
                return (
                  <TableRow key={r.concern}>
                    <TableCell className="max-w-60 min-w-36 whitespace-normal">
                      <span className="flex flex-wrap items-center gap-1.5 font-medium [overflow-wrap:anywhere]">
                        {name}
                        {r.low && <span className="text-xs font-medium whitespace-nowrap text-(--console-text-warning)">下单少</span>}
                      </span>
                    </TableCell>
                    <TableCell numeric>
                      <NumButton value={r.count} label={`看顾虑是「${name}」的 ${num(r.count)} 段售前原话`} onClick={() => params.openEvidence({ concern: r.concern })} />
                    </TableCell>
                    <TableCell numeric className={COL[3]}>{pct(r.share)}</TableCell>
                    <TableCell numeric>
                      {r.rate === null ? (
                        <span className="text-muted-foreground">{DASH}</span>
                      ) : (
                        <span className={small ? "inline-flex items-center justify-end gap-1.5 text-muted-foreground" : undefined}>
                          {small && <LowTag why={`满 ${VOC_PRESALE_ORDER_DAYS} 天的不到 ${VOC_SCENE_MIN} 段`} />}
                          {pct(r.rate)}
                        </span>
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {r.rate === null ? `${num(observing)} 段还没满 ${VOC_PRESALE_ORDER_DAYS} 天` : `${num(r.converted)} / ${num(r.eligible)} 段`}
                      </span>
                    </TableCell>
                    <TableCell className={COL[5]}>{r.rate !== null && <BaseBar value={r.rate} base={concerns.avg} max={max} />}</TableCell>
                    <TableCell numeric className={cn("text-muted-foreground", COL[4])}>
                      {r.prevRate === null ? DASH : pct(r.prevRate)}
                    </TableCell>
                    <TableCell numeric className={COL[2]}>
                      {lost ? (
                        <>
                          约 {num(lost.orders)} 单{lost.amount && <Money value={lost.amount} className="block text-xs text-muted-foreground" />}
                        </>
                      ) : (
                        <span className="text-muted-foreground">{DASH}</span>
                      )}
                    </TableCell>
                    <TableCell className={cn("max-w-80 min-w-56 text-[13px] leading-5 text-pretty whitespace-normal", COL[6])}>{r.low ? VOC_CONCERNS[r.concern].action : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="type-note mt-3 max-w-[84ch] px-3 pb-2 text-pretty tabular-nums">
            来问客服的多是还在犹豫的买家，顾虑提得多不等于大多数买家都这么想。每段只统计主要顾虑。满 {VOC_PRESALE_ORDER_DAYS} 天的样本至少 {VOC_SCENE_MIN} 段、下单率比售前平均低 {VOC_CONCERN_LOW_PP} 个百分点以上才标「下单少」。
            {concerns.unclassified > 0 && `另有 ${num(concerns.unclassified)} 段售前咨询没能归类。`}
          </p>
        </>
      )}
    </TablePanel>
  );
}
