"use client";

// 今日看板「买家之声这周的变化」（周期复盘的 VOC 变化）：最后一个完整周的突增、问题结构变化最大的两类、「其他」占比。只接 API-DASH-008 的 voc 字段渲染。
import { MessageSquareQuoteIcon } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { TodayVoc } from "@/contracts/today";
import { Block } from "../dashboard/board-parts";

const pctText = (x: number) => `${Math.round(x * 100)}%`;

function SpikeState({ state }: { state: "observe" | "confirm" }) {
  return state === "confirm" ? <Badge variant="destructive">确认</Badge> : <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">观察</Badge>;
}

/** 问题率能算时写倍数，按段数判的写段数 */
function figure(s: TodayVoc["spikes"][number]) {
  if (s.rate !== null && s.baseRate !== null) return `${s.rate}‰，前 4 周 ${s.baseRate}‰${s.ratio !== null ? `，×${s.ratio}` : ""}`;
  return `${s.count} 段，前 4 周平均 ${s.base} 段`;
}

export function VocChangePanel({ voc }: { voc: TodayVoc }) {
  const moves = [...voc.structure].sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from)).slice(0, 2);
  return (
    <Block
      icon={MessageSquareQuoteIcon}
      hue="pink"
      title="买家之声这周的变化"
      description={`${voc.week.start} 至 ${voc.week.end} 这周，每周一判定上一周`}
      className="@container"
      actions={
        <Button asChild variant="outline" size="sm">
          <Link href={voc.href}>去买家之声</Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <h3 className="text-sm leading-6 font-semibold">突增</h3>
          {voc.spikes.length === 0 ? (
            <p className="mt-1 text-sm leading-6 text-muted-foreground">这周没有突增。</p>
          ) : (
            <ul className="mt-1">
              {voc.spikes.map((s) => (
                <li key={s.key} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-border py-2 text-sm leading-6 last:border-b-0">
                  <SpikeState state={s.state} />
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{s.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    交给{s.team} · {figure(s)}
                  </span>
                  <Link href={s.href} aria-label={`去看 ${s.name}`} className="focus-ring ml-auto rounded-sm font-medium text-(--semantic-color-text-link)">
                    去看
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0">
          <h3 className="text-sm leading-6 font-semibold">问题结构变化最大的两类</h3>
          {moves.length === 0 ? (
            <p className="mt-1 text-sm leading-6 text-muted-foreground">各类占比和前 4 周平均差不到 3 个百分点。</p>
          ) : (
            <ul className="mt-1">
              {moves.map((m) => (
                <li key={m.name} className="flex items-baseline justify-between gap-3 border-b border-border py-2 text-sm leading-6 last:border-b-0">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {pctText(m.from)} → {pctText(m.to)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0">
          <h3 className="text-sm leading-6 font-semibold">「其他」占比</h3>
          {voc.other ? (
            <p className="mt-1 text-sm leading-6">
              <span className="text-2xl font-semibold tabular-nums">{pctText(voc.other.share)}</span>
              {voc.other.baseShare !== null && <span className="block text-xs text-muted-foreground tabular-nums">前 4 周平均 {pctText(voc.other.baseShare)}</span>}
            </p>
          ) : (
            <p className="mt-1 text-sm leading-6 text-muted-foreground">这周没有归到「其他」的问题。</p>
          )}
        </div>
      </div>
    </Block>
  );
}
