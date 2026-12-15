"use client";

// 产品页签（PAGE-VOC，FLOW-VOC）：每个产品的问题段数、环比、有效订单、每千单与最多的三类问题；认不出产品的段单列一行并说明原因。
// 顶上只看一个产品时，先显示它的类别构成与逐周趋势。点产品名等于在顶上选这个产品。
import { LayersIcon, PackageIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_MIN_ORDERS, VOC_NO_PRODUCT, VOC_ORDER_LOOKBACK_DAYS, type VocOverview, type VocProductRow, type VocQuery } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CellLabel, Change, Clip, NameButton, PanelHead, STACK, ShareBar, TopTags, VocPanel, WeeklyChart } from "./voc-parts";
import { NO_PRODUCT_LABEL, topCategories, type Evidence, type VocNames } from "./voc-lib";

/** 单个产品的周趋势里单列的类别数，其余合成「其余类别」 */
const TREND_TOP = 5;
const NO_PRODUCT_REASON = `会话里没有商品卡、订单卡，买家近 ${VOC_ORDER_LOOKBACK_DAYS} 天在本店也没有订单，认不出问的是哪个产品。`;

type Props = { d: VocOverview; names: VocNames; query: VocQuery; onProduct: (id: string) => void; onEvidence: (e: Evidence) => void };

export function ProductTab({ d, names, query, onProduct, onEvidence }: Props) {
  const rows = d.products.filter((p) => p.total > 0 || (p.prevTotal ?? 0) > 0);
  const known = rows.filter((p) => p.productId !== null).sort((a, b) => b.total - a.total);
  const unmatched = rows.find((p) => p.productId === null);
  return (
    <div className="flex flex-col gap-4">
      {query.productId && <SingleProduct d={d} names={names} productId={query.productId} onEvidence={onEvidence} />}
      <VocPanel className="@container">
        <PanelHead
          icon={PackageIcon}
          title="按产品"
          description={`${num(d.totals.segments)} 段，其中 ${num(d.totals.unmatchedProduct)} 段认不出产品。每千单 = 段数 ÷ 时段内含这个产品的有效订单 × 1000，有效订单不足 ${VOC_MIN_ORDERS} 单时不算。点产品名只看这个产品。`}
        />
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
        ) : (
          <Table className={STACK.table}>
            <TableHeader className={STACK.head}>
              <TableRow>
                <TableHead className="pl-0">产品</TableHead>
                <TableHead className="text-right">段数</TableHead>
                <TableHead className="text-right">环比</TableHead>
                <TableHead className="text-right">有效订单</TableHead>
                <TableHead className="text-right">每千单</TableHead>
                <TableHead className="pr-0 pl-6">最多的三类问题</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className={STACK.body}>
              {known.map((p) => (
                <ProductRow key={p.productId} p={p} names={names} current={query.productId === p.productId} onProduct={onProduct} />
              ))}
              {unmatched && <ProductRow p={unmatched} names={names} current={query.productId === VOC_NO_PRODUCT} onProduct={onProduct} />}
            </TableBody>
          </Table>
        )}
      </VocPanel>
    </div>
  );
}

function ProductRow({ p, names, current, onProduct }: { p: VocProductRow; names: VocNames; current: boolean; onProduct: (id: string) => void }) {
  const name = names.product(p.productId);
  const top = topCategories(p.byCategory).map(([id, count]) => ({ name: names.category(id), count }));
  return (
    <TableRow className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
      <TableCell className="col-span-full pl-0 whitespace-normal @3xl:max-w-64 @3xl:min-w-40">
        {current ? <Clip text={name} className="font-medium" /> : <NameButton text={name} label={`只看「${name}」`} onClick={() => onProduct(p.productId ?? VOC_NO_PRODUCT)} />}
        {p.productId === null && <p className="mt-0.5 text-xs text-pretty text-muted-foreground">{NO_PRODUCT_REASON}</p>}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <CellLabel>段数</CellLabel>
        {num(p.total)}
      </TableCell>
      <TableCell className="text-right">
        <CellLabel>环比</CellLabel>
        <Change total={p.total} prev={p.prevTotal} />
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <CellLabel>有效订单</CellLabel>
        {p.productId === null ? <span className="text-muted-foreground">—</span> : num(p.orders)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <CellLabel>每千单</CellLabel>
        {p.perThousand === null ? <span className="text-muted-foreground">—</span> : `${p.perThousand}‰`}
      </TableCell>
      <TableCell className="col-span-full pr-0 whitespace-normal @3xl:min-w-48 @3xl:pl-6">
        <CellLabel>最多的三类问题</CellLabel>
        <div className="@max-3xl:mt-1">
          <TopTags items={top} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/** 只看一个产品：类别构成（点类别看原文）与逐周趋势 */
function SingleProduct({ d, names, productId, onEvidence }: { d: VocOverview; names: VocNames; productId: string; onEvidence: (e: Evidence) => void }) {
  const cats = d.categories.filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const total = cats.reduce((s, r) => s + r.total, 0);
  const max = Math.max(1, ...cats.map((r) => r.total));
  const top = cats.slice(0, TREND_TOP);
  const rest = cats.slice(TREND_TOP);
  const series = [
    ...top.map((r) => ({ label: names.category(r.categoryId), data: r.weekly })),
    ...(rest.length ? [{ label: "其余类别", data: d.weeks.map((_, i) => rest.reduce((s, r) => s + (r.weekly[i] ?? 0), 0)) }] : []),
  ];
  const name = productId === VOC_NO_PRODUCT ? NO_PRODUCT_LABEL : names.product(productId);
  return (
    <VocPanel>
      <PanelHead icon={LayersIcon} title={`${name}：问题构成与趋势`} description={productId === VOC_NO_PRODUCT ? NO_PRODUCT_REASON : `${num(total)} 段，按问题类别拆开；点类别名看原文。`} />
      {cats.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间这个产品没有计入统计的问题。</p>
      ) : (
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="min-w-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-0">类别</TableHead>
                  <TableHead className="w-2/5 max-sm:hidden">
                    <span className="sr-only">占比条</span>
                  </TableHead>
                  <TableHead className="text-right">段数</TableHead>
                  <TableHead className="pr-0 text-right">占比</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cats.map((r) => (
                  <TableRow key={r.categoryId}>
                    <TableCell className="max-w-48 pl-0 whitespace-normal">
                      <NameButton text={names.category(r.categoryId)} label={`查看「${name}」的「${names.category(r.categoryId)}」原文`} onClick={() => onEvidence({ categoryId: r.categoryId })} />
                    </TableCell>
                    <TableCell aria-hidden="true" className="max-sm:hidden">
                      <ShareBar value={r.total} max={max} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{num(r.total)}</TableCell>
                    <TableCell className="pr-0 text-right text-muted-foreground tabular-nums">{Math.round((r.total / total) * 100)}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="min-w-0">
            <h3 className="mb-2 text-sm font-semibold">逐周段数</h3>
            <WeeklyChart weeks={d.weeks} series={series} label={`${name}逐周问题段数`} />
          </div>
        </div>
      )}
    </VocPanel>
  );
}
