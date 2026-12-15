"use client";

// 市场页签（PAGE-VOC，FLOW-VOC）：每个市场的问题段数、环比、售前段、问完几天内在本店下单的比例与最多的三类问题。
// 点市场名等于在顶上选这个市场。
import { Panel, PanelHeader } from "@/components/shell/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_PRESALE_ORDER_DAYS, type VocOverview, type VocQuery } from "@/contracts/voc";
import { num } from "../dashboard/dashboard-lib";
import { Change, Clip, NameButton } from "./voc-parts";
import { topCategories, type VocNames } from "./voc-lib";

export function MarketTab({ d, names, query, onMarket }: { d: VocOverview; names: VocNames; query: VocQuery; onMarket: (code: string) => void }) {
  const rows = d.markets.filter((m) => m.total > 0 || (m.prevTotal ?? 0) > 0).sort((a, b) => b.total - a.total);
  return (
    <Panel className="min-w-0">
      <PanelHeader
        title="按市场"
        description={`售前段是买家下单前来问的会话段；「问完 ${VOC_PRESALE_ORDER_DAYS} 天内下单」是其中问完 ${VOC_PRESALE_ORDER_DAYS} 天内在本店下了单的比例，会话和订单按买家对上。点市场名只看这个市场。`}
      />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>市场</TableHead>
              <TableHead className="text-right">段数</TableHead>
              <TableHead className="text-right">环比</TableHead>
              <TableHead className="text-right">售前段</TableHead>
              <TableHead className="text-right">问完 {VOC_PRESALE_ORDER_DAYS} 天内下单</TableHead>
              <TableHead>最多的三类问题</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => {
              const top = topCategories(m.byCategory);
              return (
                <TableRow key={m.market}>
                  <TableCell className="max-w-48 min-w-28 whitespace-normal">
                    {query.market === m.market ? <Clip text={m.label} className="font-medium" /> : <NameButton text={m.label} label={`只看「${m.label}」`} onClick={() => onMarket(m.market)} />}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(m.total)}</TableCell>
                  <TableCell className="text-right">
                    <Change total={m.total} prev={m.prevTotal} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(m.presale)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m.presale === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <>
                        {Math.round((m.presaleOrdered / m.presale) * 100)}%<span className="block text-xs text-muted-foreground">{`${num(m.presaleOrdered)} / ${num(m.presale)}`}</span>
                      </>
                    )}
                  </TableCell>
                  <TableCell className="min-w-48 whitespace-normal text-sm">
                    {top.length ? (
                      <span className="[overflow-wrap:anywhere]">{top.map(([id, c]) => `${names.category(id)} ${num(c)}`).join("、")}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}
