"use client";

// 市场页签（PAGE-VOC，FLOW-VOC）：每个市场的问题段数、环比、售前段、问完几天内在本店下单的比例与最多的三类问题。
// 点市场名等于在顶上选这个市场。
import { GlobeIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_PRESALE_ORDER_DAYS, type VocOverview, type VocQuery } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CellLabel, Change, Clip, NameButton, PanelHead, STACK, TopTags, VocPanel } from "./voc-parts";
import { topCategories, type VocNames } from "./voc-lib";

export function MarketTab({ d, names, query, onMarket }: { d: VocOverview; names: VocNames; query: VocQuery; onMarket: (code: string) => void }) {
  const rows = d.markets.filter((m) => m.total > 0 || (m.prevTotal ?? 0) > 0).sort((a, b) => b.total - a.total);
  return (
    <VocPanel className="@container">
      <PanelHead
        icon={GlobeIcon}
        title="按市场"
        description={`售前段是买家下单前来问的会话段；「问完 ${VOC_PRESALE_ORDER_DAYS} 天内下单」是其中问完 ${VOC_PRESALE_ORDER_DAYS} 天内在本店下了单的比例，会话和订单按买家对上。点市场名只看这个市场。`}
      />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
      ) : (
        <Table className={STACK.table}>
          <TableHeader className={STACK.head}>
            <TableRow>
              <TableHead className="pl-0">市场</TableHead>
              <TableHead className="text-right">段数</TableHead>
              <TableHead className="text-right">环比</TableHead>
              <TableHead className="text-right">售前段</TableHead>
              <TableHead className="text-right">问完 {VOC_PRESALE_ORDER_DAYS} 天内下单</TableHead>
              <TableHead className="pr-0 pl-6">最多的三类问题</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className={STACK.body}>
            {rows.map((m) => {
              const top = topCategories(m.byCategory).map(([id, count]) => ({ name: names.category(id), count }));
              return (
                <TableRow key={m.market} className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
                  <TableCell className="col-span-full pl-0 whitespace-normal @3xl:max-w-48 @3xl:min-w-28">
                    {query.market === m.market ? <Clip text={m.label} className="font-medium" /> : <NameButton text={m.label} label={`只看「${m.label}」`} onClick={() => onMarket(m.market)} />}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <CellLabel>段数</CellLabel>
                    {num(m.total)}
                  </TableCell>
                  <TableCell className="text-right">
                    <CellLabel>环比</CellLabel>
                    <Change total={m.total} prev={m.prevTotal} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <CellLabel>售前段</CellLabel>
                    {num(m.presale)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <CellLabel>问完 {VOC_PRESALE_ORDER_DAYS} 天内下单</CellLabel>
                    {m.presale === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <>
                        {Math.round((m.presaleOrdered / m.presale) * 100)}%<span className="block text-xs text-muted-foreground">{`${num(m.presaleOrdered)} / ${num(m.presale)}`}</span>
                      </>
                    )}
                  </TableCell>
                  <TableCell className="col-span-full pr-0 whitespace-normal @3xl:min-w-48 @3xl:pl-6">
                    <CellLabel>最多的三类问题</CellLabel>
                    <div className="@max-3xl:mt-1">
                      <TopTags items={top} />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </VocPanel>
  );
}
