"use client";

// 市场页「买家卡在哪」（PAGE-VOC）：一行一个痛点、一列一个场景，格里是提到的段数，越深越多。点格子看那几段原话，点场景名看画像。
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_SCENE_MIN } from "@/contracts/voc-insights";
import type { VocMarketPage } from "@/contracts/voc-pages";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { HEAT_STEPS, heatStep } from "./issue-matrix";
import { NumButton } from "./lens-parts";
import { FollowButton } from "./page-parts";
import type { VocCtx } from "./voc-ctx";
import { TOUCH } from "./voc-fmt";

export function PainHeat({ p, onPick, ctx }: { p: VocMarketPage; onPick: (scene: string) => void; ctx: VocCtx }) {
  const { params } = ctx;
  const max = Math.max(0, ...p.pains.rows.flatMap((r) => r.cells.map((c) => c.count)));
  const other = p.pains.rows.some((r) => r.other > 0);
  return (
    <Table className="border-separate border-spacing-0.5">
      <TableHeader className="[&_tr]:border-0">
        <TableRow className="border-0">
          <TableHead className="sticky left-0 z-10 bg-card">痛点</TableHead>
          <TableHead numeric>合计</TableHead>
          {p.scenes.map((s) => (
            <TableHead key={s.scene} className="max-w-28 min-w-20 px-1 text-center align-bottom whitespace-normal">
              <button type="button" aria-label={`看「${s.name}」的画像`} onClick={() => onPick(s.scene)} className={cn(TOUCH, "focus-ring w-full rounded-sm hover:text-foreground")}>
                {s.name}
                {s.count < VOC_SCENE_MIN && <span className="block text-xs font-normal text-muted-foreground">样本少</span>}
              </button>
            </TableHead>
          ))}
          {other && <TableHead className="min-w-16 px-1 text-center align-bottom whitespace-normal">没说用途</TableHead>}
          <TableHead>
            <span className="sr-only">跟进</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {p.pains.rows.map((r) => (
          <TableRow key={r.code} className="border-0">
            <TableHead scope="row" className="sticky left-0 z-10 max-w-40 min-w-28 bg-card whitespace-normal text-foreground">
              {r.name}
            </TableHead>
            <TableCell numeric className="font-medium">
              <NumButton value={r.total} label={`看提到「${r.name}」的 ${num(r.total)} 段原话`} onClick={() => params.openEvidence({ key: `pain:${r.code}` })} />
            </TableCell>
            {p.scenes.map((s) => {
              const n = r.cells.find((c) => c.scene === s.scene)?.count ?? 0;
              const step = heatStep(n, max);
              return (
                <TableCell key={s.scene} className="p-0">
                  {n === 0 ? (
                    <span className="flex h-9 items-center justify-center text-muted-foreground tabular-nums">0</span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`看「${s.name}」里提到「${r.name}」的 ${num(n)} 段原话`}
                      onClick={() => params.openEvidence({ key: `pain:${r.code}`, scene: s.scene })}
                      className={cn("focus-ring flex h-9 w-full items-center justify-center rounded-sm text-sm tabular-nums transition-[filter] hover:brightness-95 motion-reduce:transition-none pointer-coarse:h-11", HEAT_STEPS[step])}
                    >
                      {num(n)}
                    </button>
                  )}
                </TableCell>
              );
            })}
            {other && <TableCell className="p-0 text-center text-muted-foreground tabular-nums">{num(r.other)}</TableCell>}
            <TableCell className="py-0 text-right">
              <FollowButton itemKey={`pain:${r.code}`} item={r.item} name={r.name} ctx={ctx} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
