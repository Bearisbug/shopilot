"use client";

// 产品页签（PAGE-VOC，FLOW-VOC）：每个产品的问题段数、环比、有效订单、每千单与最多的三类问题；认不出产品的段单列一行，表格下面按原因拆开（API-VOC-001）。
// 顶上只看一个产品时，先显示它的类别构成与逐周趋势。点产品名等于在顶上选这个产品。
// 管理员多一个「关联店铺 SKU」入口，去知识库产品页签把卖家 SKU 对应到产品（FLOW-PRODUCT-DICT S7）；是不是管理员由父级传进来。
import { LayersIcon, PackageIcon, PackageSearchIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_MIN_ORDERS, VOC_NO_PRODUCT, VOC_ORDER_LOOKBACK_DAYS, type VocOverview, type VocProductRow, type VocQuery } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CellLabel, Change, Clip, NameButton, PanelHead, STACK, ShareBar, TopTags, VocPanel, WeeklyChart } from "./voc-parts";
import { NO_PRODUCT_LABEL, topCategories, type Evidence, type VocNames } from "./voc-lib";
import { ProductFacets } from "./product-facets";

/** 单个产品的周趋势里单列的类别数，其余合成「其余类别」 */
const TREND_TOP = 5;
const SKU_BINDINGS_HREF = "/knowledge?tab=products&bindings=1";

type Reasons = NonNullable<VocOverview["totals"]["unmatchedReasons"]>;

/** 未识别原因：每段只归一类，四类合计等于本期未识别的段数 */
const REASONS: ReadonlyArray<{ key: keyof Reasons; label: string; note: string }> = [
  { key: "unlinked", label: "商品未关联", note: "商品或订单没能对应到唯一的产品" },
  { key: "noOrder", label: "未查到订单", note: `订单卡未查到对应订单，或售中、售后段开始前 ${VOC_ORDER_LOOKBACK_DAYS} 天无同店订单` },
  { key: "insufficient", label: "线索不足", note: "其余认不出的段，如售前咨询里没有商品卡、订单卡" },
  { key: "manual", label: "人工指定", note: `纠错时选了「${NO_PRODUCT_LABEL}」` },
];
/** 没有原因分布时的说明：只讲认产品的办法，不替某一段下结论 */
const REASONS_UNKNOWN = `认产品先看会话里的商品卡、订单卡，售中、售后段再看开始前 ${VOC_ORDER_LOOKBACK_DAYS} 天内买家在本店的最近一单；都认不出，或纠错时选了「${NO_PRODUCT_LABEL}」的段归在这里。`;

type Props = {
  d: VocOverview;
  names: VocNames;
  query: VocQuery;
  onProduct: (id: string) => void;
  onEvidence: (e: Evidence) => void;
  /** 当前成员有 products.manage（管理员）时传 true，显示「关联店铺 SKU」入口；不传不显示 */
  canManageProducts?: boolean;
};

export function ProductTab({ d, names, query, onProduct, onEvidence, canManageProducts }: Props) {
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
        >
          {canManageProducts && (
            <Button asChild variant="outline" size="sm" className="pointer-coarse:min-h-11">
              <Link href={SKU_BINDINGS_HREF}>
                <PackageSearchIcon />
                关联店铺 SKU
              </Link>
            </Button>
          )}
        </PanelHead>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
        ) : (
          <>
            <Table className={STACK.table}>
              <TableHeader className={STACK.head}>
                <TableRow>
                  <TableHead className="w-[36%] pl-0">产品</TableHead>
                  <TableHead className="text-right">段数</TableHead>
                  <TableHead className="text-right">环比</TableHead>
                  <TableHead className="text-right">有效订单</TableHead>
                  <TableHead className="text-right">每千单</TableHead>
                  <TableHead className="w-[30%] pr-0 pl-6">最多的三类问题</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className={STACK.body}>
                {known.map((p) => (
                  <ProductRow key={p.productId} p={p} names={names} current={query.productId === p.productId} onProduct={onProduct} />
                ))}
                {unmatched && <ProductRow p={unmatched} names={names} current={query.productId === VOC_NO_PRODUCT} onProduct={onProduct} />}
              </TableBody>
            </Table>
            {unmatched && <UnmatchedReasons reasons={d.totals.unmatchedReasons} />}
          </>
        )}
      </VocPanel>
      <ProductFacets query={query} names={names} />
    </div>
  );
}

/**
 * 未识别原因：四类各多少段，窄容器里每类一行（名称和说明在左、段数在右），宽了并排。
 * 响应里没有分布（旧响应），或本期没有未识别的段、这一行只因前一段有才列出时，只写认产品的办法
 */
function UnmatchedReasons({ reasons }: { reasons: Reasons | undefined }) {
  return (
    <div className="mt-2 pt-4 shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)]">
      <h3 className="text-sm font-semibold">未识别原因</h3>
      {reasons && REASONS.some((r) => reasons[r.key] > 0) ? (
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 @xl:grid-cols-2 @4xl:grid-cols-4">
          {REASONS.map((r) => (
            <div key={r.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 @xl:block">
              <dt className="text-sm font-medium">{r.label}</dt>
              <dd className={cn("col-start-2 row-span-2 row-start-1 text-base font-semibold tabular-nums @xl:mt-0.5", reasons[r.key] === 0 && "text-muted-foreground")}>
                {num(reasons[r.key])}
                <span className="ms-1 text-xs font-normal text-muted-foreground">段</span>
              </dd>
              <dd className="text-xs leading-5 text-pretty text-muted-foreground @xl:mt-0.5">{r.note}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1.5 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground">{REASONS_UNKNOWN}</p>
      )}
    </div>
  );
}

function ProductRow({ p, names, current, onProduct }: { p: VocProductRow; names: VocNames; current: boolean; onProduct: (id: string) => void }) {
  const name = names.product(p.productId);
  const top = topCategories(p.byCategory).map(([id, count]) => ({ name: names.category(id), count }));
  return (
    <TableRow className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
      <TableCell className="col-span-full pl-0 whitespace-normal @3xl:min-w-40">
        {current ? <Clip text={name} className="font-medium" /> : <NameButton text={name} label={`只看「${name}」`} onClick={() => onProduct(p.productId ?? VOC_NO_PRODUCT)} />}
      </TableCell>
      <TableCell className="text-right font-medium tabular-nums">
        <CellLabel>段数</CellLabel>
        {num(p.total)}
      </TableCell>
      <TableCell className="text-right">
        <CellLabel>环比</CellLabel>
        <Change total={p.total} prev={p.prevTotal} />
      </TableCell>
      <TableCell className="text-right text-muted-foreground tabular-nums">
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
      <PanelHead icon={LayersIcon} title={`${name}：问题构成与趋势`} description={`${num(total)} 段，按问题类别拆开；点类别名看原文。`} />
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
                    <TableCell className="text-right font-medium tabular-nums">{num(r.total)}</TableCell>
                    <TableCell className="pr-0 text-right text-muted-foreground tabular-nums">{Math.round((r.total / total) * 100)}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="min-w-0 lg:border-s lg:border-border lg:ps-6">
            <h3 className="flex min-h-9 items-center text-sm font-semibold">逐周段数</h3>
            <WeeklyChart weeks={d.weeks} series={series} label={`${name}逐周问题段数`} />
          </div>
        </div>
      )}
    </VocPanel>
  );
}
