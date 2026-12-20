"use client";

// 格子抽屉（PAGE-VOC，FLOW-VOC）：售后页矩阵或问题率前几位里点一格（产品 × 问题类别），先看这一格的问题率、前 4 周、去重会话、平均每周发货与是否突增，
// 再进原文抽屉看会话。只读概览接口的数据。
import { QuoteIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VOC_MIN_ORDERS, VOC_NO_PRODUCT, VOC_SPIKE, type VocOverview } from "@/contracts/voc";
import { num } from "../dashboard/dashboard-lib";
import { SpikeTag } from "./voc-parts";
import { cellName, fmtRate, periodLabel, type Evidence, type VocNames } from "./voc-lib";

/** 一格：productId 为 null 是没认出产品的那一行 */
export type Cell = { categoryId: string; productId: string | null };

type Props = { cell: Cell | null; d: VocOverview; names: VocNames; onClose: () => void; onEvidence: (e: Evidence) => void };

export function CellSheet({ cell, ...rest }: Props) {
  return (
    <Sheet open={cell !== null} onOpenChange={(o) => !o && rest.onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-lg">{cell && <CellBody cell={cell} {...rest} />}</SheetContent>
    </Sheet>
  );
}

function CellBody({ cell, d, names, onClose, onEvidence }: Omit<Props, "cell"> & { cell: Cell }) {
  const { categoryId, productId } = cell;
  const row = d.products.find((p) => p.productId === productId);
  const rate = row?.rates?.[categoryId] ?? null;
  const count = row?.byCategory[categoryId] ?? 0;
  const spike = productId === null ? undefined : d.spikes.find((s) => s.categoryId === categoryId && s.productId === productId);
  // 前 4 周：问题率前几位带着；突增那格用它的基线
  const base = productId === null ? null : (d.topRates?.find((x) => x.productId === productId && x.categoryId === categoryId)?.base ?? spike?.baseRate ?? null);
  const col = d.spikes.find((s) => s.categoryId === categoryId && s.productId === null && s.spread?.column);
  const several = d.weeks.length > 1;
  const name = productId === null ? `没认出产品的「${names.category(categoryId)}」` : cellName(names, categoryId, productId);
  const items: Array<[string, string]> = [
    [several ? "问题率（每周平均）" : "问题率", rate === null ? "—" : `${fmtRate(rate)}‰`],
    [`前 ${VOC_SPIKE.baseline} 周`, base === null ? "—" : `${fmtRate(base)}‰`],
    ["去重会话", `${num(count)} 段`],
    ["平均每周发货", row?.shippedAvg == null ? "—" : `${num(Math.round(row.shippedAvg))} 单`],
  ];
  return (
    <>
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle className="[overflow-wrap:anywhere]">{name}</SheetTitle>
        <SheetDescription>{periodLabel(d.weeks)}，按买家和订单去重后的会话</SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-5 overflow-y-auto p-4">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {items.map(([k, v]) => (
            <div key={k} className="grid content-start gap-0.5">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="grid gap-1.5 text-sm text-pretty text-(--semantic-color-text-secondary)">
          {rate === null && (
            <p>{productId === null ? "没认出产品的会话没有发货量可比，这一格只看段数。" : `近 4 周发货不到 ${VOC_MIN_ORDERS} 单，算不了问题率，这一格只看段数。`}</p>
          )}
          {base === null && rate !== null && <p>这一格不在问题率前几位，也不是突增，没有算前 {VOC_SPIKE.baseline} 周的问题率。</p>}
          {spike && (
            <p className="flex flex-wrap items-center gap-2 text-foreground">
              <SpikeTag state={spike.state} />
              {spike.state === "confirm" ? "这一格是确认的突增" : "这一格在观察中"}
            </p>
          )}
          {col?.spread && (
            <p className="flex flex-wrap items-center gap-2 text-foreground tabular-nums">
              <SpikeTag state={col.state} />
              这一列整列偏高：{col.spread.of} 个产品里 {col.spread.up} 个一起升
            </p>
          )}
        </div>
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onClose();
              onEvidence({ categoryId, productId: productId ?? VOC_NO_PRODUCT });
            }}
          >
            <QuoteIcon aria-hidden />
            在原文里看
          </Button>
        </div>
      </div>
    </>
  );
}
