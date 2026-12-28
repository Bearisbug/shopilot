"use client";

// 产品页「各产品的问题」（API-VOC-026 dim=product）：按类目分组的产品表，点一行打开产品详情抽屉。
// 表底固定一行「未识别产品 N 段（占 x%）」，展开是四种原因；管理员多一个「关联店铺 SKU」入口（FLOW-PRODUCT-DICT S7）。
import { ChevronRightIcon, PackageSearchIcon, QuoteIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import { HintIcon } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_NO_PRODUCT, VOC_ORDER_LOOKBACK_DAYS, type VocUnmatchedReasons } from "@/contracts/voc";
import type { VocIssueList, VocIssueRow } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { AfterSalesText, AmountText, COL, LensEmpty, LensSummary, ROW_LINK, RateText, RatioText, SortHead, lensPending, periodWord, rowClick, sortIssueRows, useSort, type IssueSortKey } from "./lens-parts";
import { MetricLabel } from "./metric-label";
import type { VocCtx } from "./voc-ctx";
import { useFacets, useIssues } from "./voc-data";
import { DASH, TOUCH, pctText } from "./voc-fmt";
import { NO_PRODUCT_LABEL } from "./voc-lib";
import { NameButton, TablePanel, TopTags } from "./voc-parts";

export const SKU_BINDINGS_HREF = "/knowledge?tab=products&bindings=1";
const NONE_KEY = `product:${VOC_NO_PRODUCT}`;
const NO_CATEGORY = "未填类目的产品";

/** 未识别原因：每段只归一类，四类合计等于本期未识别的段数 */
const REASONS: ReadonlyArray<{ key: keyof VocUnmatchedReasons; label: string; note: string }> = [
  { key: "unlinked", label: "商品未关联", note: "商品或订单没能对应到唯一的产品" },
  { key: "noOrder", label: "未查到订单", note: `订单卡未查到对应订单，或售中、售后段开始前 ${VOC_ORDER_LOOKBACK_DAYS} 天无同店订单` },
  { key: "insufficient", label: "线索不足", note: "其余认不出的段，如售前咨询里没有商品卡、订单卡" },
  { key: "manual", label: "人工指定", note: `纠错时选了「${NO_PRODUCT_LABEL}」` },
];

/** 把店铺 SKU 关联到产品：管理员给入口，组长看到该找谁 */
export function LinkSkuAction({ isAdmin }: { isAdmin: boolean }) {
  if (!isAdmin) return <span className="text-sm text-muted-foreground">请管理员关联</span>;
  return (
    <Button asChild variant="outline" size="sm" className="pointer-coarse:min-h-11">
      <Link href={SKU_BINDINGS_HREF}>
        <PackageSearchIcon />
        关联店铺 SKU
      </Link>
    </Button>
  );
}

export function LensProduct({ ctx }: { ctx: VocCtx }) {
  const { params, d } = ctx;
  const q = useIssues(params.query, "product");
  const facets = useFacets(params.query);
  const sort = useSort<IssueSortKey>("ratio");
  const pending = lensPending(q, 6);
  if (pending) return pending;
  const list = q.data as VocIssueList;
  const weeks = list.period.weeks;
  const unmatched = list.rows.find((r) => r.key === NONE_KEY);
  const known = list.rows.filter((r) => r.key !== NONE_KEY && r.measure.count > 0);
  const total = list.totals.segments.count;
  const none = unmatched?.measure.count ?? 0;
  if (known.length === 0)
    return (
      <LensEmpty action={<LinkSkuAction isAdmin={ctx.isAdmin} />}>
        {num(none)} 段会话都没认出产品，先把店铺 SKU 关联到产品
      </LensEmpty>
    );
  const categoryOf = (r: VocIssueRow) => d.filters.products.find((p) => p.id === r.productId)?.category || NO_CATEGORY;
  const groups = [...new Set(known.map(categoryOf))].map((category) => ({ category, rows: sortIssueRows(known.filter((r) => categoryOf(r) === category), sort.key) }));
  const complaints = (productId: string | null) => facets.data?.features.find((f) => f.productId === productId)?.rows.reduce((s, r) => s + r.complain, 0);
  return (
    <>
      <LensSummary>
        <span>
          {periodWord(params)} {num(known.length)} 个产品有
          <MetricLabel metric="segments" measure={list.totals.segments} weeks={weeks}>
            问题会话
          </MetricLabel>
          ，认出产品的 {num(total - none)} 段
        </span>
        {none > 0 && (
          <span>
            {NO_PRODUCT_LABEL} {num(none)} 段（占 {pctText(none / Math.max(1, total))}）
          </span>
        )}
      </LensSummary>
      <TablePanel>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>产品</TableHead>
              <SortHead sort={sort} by="count">
                <MetricLabel metric="segments" weeks={weeks}>
                  会话
                </MetricLabel>
              </SortHead>
              <SortHead sort={sort} by="rate" className={COL[2]}>
                <MetricLabel metric="rate" weeks={weeks} />
              </SortHead>
              <SortHead sort={sort} by="ratio">
                <MetricLabel metric="ratio">比平时</MetricLabel>
              </SortHead>
              <TableHead className={COL[4]}>最多的三类问题</TableHead>
              <TableHead numeric className={COL[5]}>
                <MetricLabel metric="feature">功能抱怨</MetricLabel>
              </TableHead>
              <SortHead sort={sort} by="amount" className={COL[3]}>
                <MetricLabel metric="amount" />
              </SortHead>
              <TableHead numeric className={COL[5]}>
                <MetricLabel metric="afterSales" />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((g) => (
              <Fragment key={g.category}>
                {/* 分组标题：小号灰字，上方留一段空，不加线；上一组最后一行也不画底线，组与组之间只靠留白分开 */}
                {groups.length > 1 && (
                  <TableRow className="border-0">
                    <TableHead scope="colgroup" colSpan={8} className="h-auto pt-5 pb-1.5 align-bottom">
                      {g.category}
                    </TableHead>
                  </TableRow>
                )}
                {g.rows.map((r, i) => {
                  const name = ctx.names.product(r.productId);
                  const bad = complaints(r.productId);
                  return (
                    <TableRow key={r.key} className={cn(ROW_LINK, groups.length > 1 && i === g.rows.length - 1 && "border-0")} onClick={rowClick(() => params.openDetail(r.key))}>
                      <TableCell className="max-w-56 min-w-36 whitespace-normal">
                        <NameButton text={name} label={`看${name}的详情`} onClick={() => params.openDetail(r.key)} />
                      </TableCell>
                      <TableCell numeric className={r.measure.reliability === "ok" ? undefined : "text-muted-foreground"}>
                        {num(r.measure.count)}
                      </TableCell>
                      <TableCell numeric className={COL[2]}>
                        <RateText m={r.measure} />
                      </TableCell>
                      <TableCell numeric>
                        <RatioText m={r.measure} />
                      </TableCell>
                      <TableCell className={cn("whitespace-normal", COL[4])}>
                        <TopTags items={(r.top ?? []).map((t) => ({ name: ctx.names.category(t.categoryId), count: t.count }))} />
                      </TableCell>
                      <TableCell numeric className={cn(COL[5], !bad && "text-muted-foreground")}>
                        {bad === undefined ? (facets.data ? "0" : DASH) : num(bad)}
                      </TableCell>
                      <TableCell numeric className={COL[3]}>
                        <AmountText impact={r.impact} />
                      </TableCell>
                      <TableCell numeric className={COL[5]}>
                        <AfterSalesText impact={r.impact} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </Fragment>
            ))}
          </TableBody>
        </Table>
        {none > 0 && <Unmatched count={none} share={none / Math.max(1, total)} reasons={d.totals.unmatchedReasons} isAdmin={ctx.isAdmin} onEvidence={() => params.openEvidence({ productId: VOC_NO_PRODUCT })} />}
      </TablePanel>
    </>
  );
}

/** 表底固定的一行：没认出产品的段有多少；展开看四种原因 */
function Unmatched({ count, share, reasons, isAdmin, onEvidence }: { count: number; share: number; reasons: VocUnmatchedReasons | undefined; isAdmin: boolean; onEvidence: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-3 mt-2 border-t border-line pt-2 pb-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)} className={cn(TOUCH, "focus-ring -ml-1 inline-flex min-h-8 items-center gap-1 rounded-sm pr-2 text-sm tabular-nums")}>
        <ChevronRightIcon aria-hidden className={cn("size-4 text-muted-foreground transition-transform duration-(--motion-duration-pop) motion-reduce:transition-none", open && "rotate-90")} />
        {NO_PRODUCT_LABEL} {num(count)} 段（占 {pctText(share)}）
      </button>
      {open && (
        <div className="mt-3 grid gap-3 ps-5">
          {reasons && REASONS.some((r) => reasons[r.key] > 0) ? (
            <dl className="grid grid-cols-2 gap-x-group gap-y-3 sm:grid-cols-4">
              {REASONS.map((r) => (
                <div key={r.key} className="flex min-w-0 flex-col gap-tight">
                  <dt className="type-note flex items-center gap-1">
                    {r.label}
                    <HintIcon label={`${r.label}是什么`}>{r.note}</HintIcon>
                  </dt>
                  <dd className={cn("text-base font-semibold tabular-nums", reasons[r.key] === 0 && "text-muted-foreground")}>
                    {num(reasons[r.key])}
                    <span className="ms-1 text-xs font-normal text-muted-foreground">段</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="type-note max-w-[84ch] text-pretty">
              认产品先看会话里的商品卡、订单卡，售中、售后段再看开始前 {VOC_ORDER_LOOKBACK_DAYS} 天内买家在本店的最近一单；都认不出，或纠错时选了「{NO_PRODUCT_LABEL}」的段归在这里。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={onEvidence}>
              <QuoteIcon />
              看这 {num(count)} 段原话
            </Button>
            <LinkSkuAction isAdmin={isAdmin} />
          </div>
        </div>
      )}
    </div>
  );
}
