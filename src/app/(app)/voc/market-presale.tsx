"use client";

// 市场页签的「售前买家最关心什么」（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：售前段按买家问的事拆开，每类看段数、占售前多少、满 7 天后的同店下单比例。
// 下单比例只算段开始已满 168 小时的售前段；可观察样本够 15 段且比售前平均低 10 个百分点才标「下单少」并给商品页可以补什么，样本不足不推断原因。
import { ShoppingBagIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_CONCERNS, VOC_CONCERN_LOW_PP, VOC_SCENE_MIN, type VocConcernRow, type VocInsightEvidence, type VocInsights } from "@/contracts/voc-insights";
import { VOC_PRESALE_ORDER_DAYS } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { CompareBar, pct } from "./market-scenes";
import { CellLabel, PanelHead, STACK, VocEmpty, VocPanel } from "./voc-parts";

function LowTag() {
  return <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">下单少</Badge>;
}

/** 一行的下单比例：没有可观察的段写「—」并说明在观察，不画成 0 */
function Rate({ r }: { r: VocConcernRow }) {
  const observing = r.count - r.eligible;
  return (
    <>
      {r.rate === null ? <span className="text-muted-foreground">—</span> : pct(r.rate)}
      <span className="block text-xs text-muted-foreground">
        {r.rate === null ? `${num(observing)} 段观察中` : `${num(r.converted)} / ${num(r.eligible)} 段`}
        {r.rate !== null && observing > 0 && `，另 ${num(observing)} 段观察中`}
      </span>
      {r.prevRate !== null && <span className="block text-xs text-muted-foreground">上一期 {pct(r.prevRate)}</span>}
    </>
  );
}

export function ConcernPanel({ insights, onEvidence }: { insights: VocInsights; onEvidence: (e: VocInsightEvidence) => void }) {
  const { concerns, totals } = insights;
  const low = concerns.rows.filter((r) => r.low);
  return (
    <VocPanel className="@container">
      <PanelHead
        icon={ShoppingBagIcon}
        title="售前买家最关心什么"
        description={`每段只统计主要顾虑。下单率看咨询开始后 ${VOC_PRESALE_ORDER_DAYS} 天内，同一买家是否在本店下单。`}
      />
      {totals.presale === 0 ? (
        <VocEmpty icon={ShoppingBagIcon} title="这段时间没有售前咨询" description="换一段时间，或去掉产品、市场筛选再看。" />
      ) : concerns.rows.length === 0 ? (
        <VocEmpty icon={ShoppingBagIcon} title="暂未识别出可归类的顾虑" description={`本期 ${num(totals.presale)} 段售前咨询未匹配到兼容性、价格等顾虑。可以点场景核对原话。`} />
      ) : (
        <>
          <Table className={STACK.table}>
            <TableCaption className="sr-only">售前顾虑：段数、占售前与满 {VOC_PRESALE_ORDER_DAYS} 天下单比例</TableCaption>
            <TableHeader className={STACK.head}>
              <TableRow>
                <TableHead className="pl-0">问的事</TableHead>
                <TableHead className="text-right">段数</TableHead>
                <TableHead className="text-right">占售前</TableHead>
                <TableHead className="w-1/3 text-right">满 {VOC_PRESALE_ORDER_DAYS} 天下单率</TableHead>
                <TableHead className="pr-0 text-right">
                  <span className="sr-only">原文</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className={STACK.body}>
              {concerns.rows.map((r) => {
                const name = VOC_CONCERNS[r.concern].name;
                return (
                  <TableRow key={r.concern} className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-3")}>
                    <TableCell className="col-span-full pl-0 whitespace-normal">
                      <span className="flex flex-wrap items-center gap-2 font-medium [overflow-wrap:anywhere]">
                        {name}
                        {r.low && <LowTag />}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <CellLabel>段数</CellLabel>
                      {num(r.count)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <CellLabel>占售前</CellLabel>
                      {pct(r.share)}
                    </TableCell>
                    <TableCell className="col-span-2 text-right whitespace-normal tabular-nums @sm:col-span-1">
                      <CellLabel>满 {VOC_PRESALE_ORDER_DAYS} 天下单率</CellLabel>
                      <div className="grid gap-2">
                        <span><Rate r={r} /></span>
                        {r.rate !== null && <CompareBar value={r.rate} base={concerns.avg} />}
                      </div>
                    </TableCell>
                    <TableCell className="col-span-full pr-0 text-right">
                      <Button variant="outline" size="sm" aria-label={`看「${name}」的售前原文`} onClick={() => onEvidence({ concern: r.concern })}>
                        看原文
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="mt-3 grid gap-2 text-sm">
            <p className="text-xs leading-5 text-pretty text-muted-foreground tabular-nums">
              {concerns.avg === null
                ? `售前段都还没满 ${VOC_PRESALE_ORDER_DAYS} 天，满了再算下单比例。`
                : `售前平均 ${pct(concerns.avg)}${concerns.prevAvg === null ? "" : `（上一期 ${pct(concerns.prevAvg)}）`}，用竖线表示。满七天的样本至少 ${VOC_SCENE_MIN} 段且低于平均 ${VOC_CONCERN_LOW_PP} 个百分点或以上，标为「下单少」。`}
              {concerns.unclassified > 0 && ` 另有 ${num(concerns.unclassified)} 段售前咨询未能归类。`}
            </p>
            {low.length > 0 && (
              <>
                <p className="font-medium">可以优先核对这些商品页信息</p>
                <ul className="grid list-disc gap-1 pl-5">
                  {low.map((r) => (
                    <li key={r.concern} className="text-pretty">
                      <span className="font-medium">{VOC_CONCERNS[r.concern].name}</span>（{r.rate === null ? "—" : pct(r.rate)}）：{VOC_CONCERNS[r.concern].action}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </VocPanel>
  );
}
