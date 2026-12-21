"use client";

// 变化最大的（voc2 方案 §5.1 W5）：本周比平时升得最多、降得最多的各几行。
// 哑铃图按「平时的几倍」画：浅点是平时（1 倍），深点是本周，问题率和段数两种口径的行才能放在一起比；具体的数写在右边。
import { ArrowDownRightIcon, ArrowUpRightIcon } from "lucide-react";
import type { VocMover } from "@/contracts/voc-ai";
import { Dumbbell } from "./dumbbell";
import { MetricLabel } from "./metric-label";
import type { VocCtx } from "./voc-ctx";
import { basisText, ratioText } from "./voc-fmt";
import { VocPanel } from "./voc-parts";
import { cn } from "@/lib/utils";

function Rows({ rows, up, max, ctx }: { rows: VocMover[]; up: boolean; max: number; ctx: VocCtx }) {
  const Icon = up ? ArrowUpRightIcon : ArrowDownRightIcon;
  return (
    <ul aria-label={up ? "升得最多的" : "降得最多的"} className={cn("col-span-4 grid grid-cols-subgrid", !up && "not-first:mt-4")}>
      {rows.map((m) => (
        <li key={m.key} className="col-span-4 grid grid-cols-subgrid">
          <button
            type="button"
            className="state-layer focus-ring col-span-4 -mx-2 grid grid-cols-subgrid items-center rounded-md px-2 py-1.5 text-left text-sm"
            onClick={() => ctx.params.openDetail(m.key)}
          >
            <Icon aria-hidden className="size-4 text-muted-foreground" />
            <span className="min-w-0 truncate" title={m.name}>
              <span className="sr-only">{up ? "升：" : "降："}</span>
              {m.name}
            </span>
            <Dumbbell base={1} now={m.ratio ?? 1} max={max} label={`平时 ${basisText(m.base, m.basis)}，本周 ${basisText(m.now, m.basis)}${m.ratio === null ? "" : `，是平时的 ${ratioText(m.ratio)}`}`} />
            <span className="text-end whitespace-nowrap tabular-nums">
              <span className="text-muted-foreground">{basisText(m.base, m.basis).replace(/[‰ 段]+$/, "")} → </span>
              {basisText(m.now, m.basis)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function WeekMovers({ movers, ctx }: { movers: { up: VocMover[]; down: VocMover[] }; ctx: VocCtx }) {
  const all = [...movers.up, ...movers.down].filter((m) => m.ratio !== null);
  const max = Math.max(2, ...all.map((m) => m.ratio ?? 0));
  const up = movers.up.filter((m) => m.ratio !== null);
  const down = movers.down.filter((m) => m.ratio !== null);
  return (
    <VocPanel aria-labelledby="voc-movers-title">
      <h2 id="voc-movers-title" className="type-section-title">
        变化最大的
      </h2>
      <p className="type-note mt-tight mb-3">
        本周<MetricLabel metric="base">比平时</MetricLabel>。浅点是平时，深点是本周，按平时的倍数画。
      </p>
      {all.length === 0 ? (
        <p className="text-sm text-muted-foreground">这周没有够样本的明显变化。</p>
      ) : (
        // 升和降共用一套列：数字列按最宽的一行定宽，各行哑铃图的起点和「平时」那个点才落在同一条竖线上
        <div className="grid grid-cols-[1rem_minmax(0,1fr)_6rem_auto] gap-x-2.5">
          {up.length > 0 && <Rows rows={up} up max={max} ctx={ctx} />}
          {down.length > 0 && <Rows rows={down} up={false} max={max} ctx={ctx} />}
        </div>
      )}
    </VocPanel>
  );
}
