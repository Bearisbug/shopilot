"use client";

// 售后页（PAGE-VOC，API-VOC-040 page=after）：买家在哪一步来问、哪些可以不用来问、解决得怎么样、退换怎么留住、哪里变了（原来「分析 · 问题」的五种拆法）。
import { QuoteIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_TEAM_LABEL } from "@/contracts/voc";
import { VOC_PAGE_TITLE, type VocAfterPage, type VocReasonRow, type VocStageRow } from "@/contracts/voc-pages";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { LensIssue } from "./lens-issue";
import { COL, NumButton, lensPending } from "./lens-parts";
import { MetricLabel } from "./metric-label";
import { Block, Findings, FollowButton, None, PageIntro, useScrollToBlock } from "./page-parts";
import type { VocCtx } from "./voc-ctx";
import { usePageData } from "./voc-data";
import { DASH, pctText } from "./voc-fmt";
import { DIM_LABEL, ISSUE_DIMS, type IssueDim, type VocParams } from "./voc-lib";
import { dateText } from "./voc-range";
import { LowTag } from "./voc-tags";

const minutesText = (m: number | null) => (m === null ? DASH : m >= 60 ? `${(m / 60).toFixed(1)} 小时` : `${m} 分钟`);
const ratio = (x: number | null) => (x === null ? DASH : pctText(x));

export function AfterPage({ ctx }: { ctx: VocCtx }) {
  const { params, d } = ctx;
  const q = usePageData("after", params.query);
  useScrollToBlock(ctx);
  const pending = lensPending(q, 6);
  if (pending) return pending;
  const p = q.data as VocAfterPage;
  return (
    <div className="grid min-w-0 gap-section">
      <PageIntro
        title={VOC_PAGE_TITLE.after}
        team="给客服组长和运营"
        facts={`${num(p.segments)} 段问题会话；平时指这段时间开始前 4 个整周的平均`}
        note="同一买家同一订单反复问同一类事，一周内只算一次。一次解决指 7 天内没有为同一类事再来。"
        asks={[
          { q: "买家在哪一步来问", at: "a-stage" },
          { q: "哪些可以不用来问", at: "a-avoid" },
          { q: "解决得怎么样", at: "a-solve" },
          { q: "退换怎么留住", at: "a-return" },
          { q: "哪里变了", at: "a-change" },
        ]}
      >
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => params.openEvidence({})}>
          <QuoteIcon aria-hidden />
          看原文
        </Button>
      </PageIntro>
      <Findings page={p} ctx={ctx} />
      <Block
        id="a-stage"
        title="买家在哪一步来问"
        description="按买家来问时订单走到哪一步分。同一步突然变多，先找这一步的负责人，不用逐条翻会话。"
        hint="平台没有给签收时间，发货后 14 天内来问的算「刚收到」。要退款、换货、维修的单独算「退换与保修」。"
      >
        <ol className="grid grid-cols-2 gap-x-group gap-y-group @2xl:grid-cols-3 @5xl:grid-cols-6">
          {p.stages.map((s, i) => (
            <Stage key={s.stage} s={s} i={i} max={Math.max(1, ...p.stages.map((x) => x.count))} ctx={ctx} />
          ))}
        </ol>
        {p.unknownStage > 0 && <p className="type-note mt-3 tabular-nums">另有 {num(p.unknownStage)} 段看不出走到哪一步。</p>}
      </Block>
      <Block
        id="a-avoid"
        table
        title="哪些可以不用来问"
        description="同一个买家 7 天内又来问同一类事的，多半是第一次没讲清或没人提前告诉他。按又来问的段数排。"
        hint="又来问的段数是能少来的上限，不是预测。处理用时是点了「结束」的会话从开始到结束的中位数，不到 5 段不写。"
      >
        {p.avoid.length === 0 ? (
          <None>这段时间没有买家在 7 天内为同一类事再来。</None>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>来问的事</TableHead>
                <TableHead numeric>又来问的</TableHead>
                <TableHead numeric className={COL[2]}>这类共有</TableHead>
                <TableHead numeric className={COL[4]}>处理用时</TableHead>
                <TableHead className={COL[5]}>交给</TableHead>
                <TableHead className={cn("w-1/3", COL[3])}>怎么少来</TableHead>
                <TableHead className="w-0">
                  <span className="sr-only">操作</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.avoid.map((r) => (
                <TableRow key={r.key}>
                  <TableCell className="font-medium whitespace-normal">{r.name}</TableCell>
                  <TableCell numeric>
                    <NumButton value={r.repeat} label={`看「${r.name}」又来问的 ${num(r.repeat)} 段原话`} onClick={() => params.openEvidence({ key: `repeat:${r.categoryId}`, categoryId: r.categoryId })} />
                  </TableCell>
                  <TableCell numeric className={cn("text-muted-foreground", COL[2])}>
                    {num(r.total)}
                  </TableCell>
                  <TableCell numeric className={COL[4]}>
                    {minutesText(r.minutes)}
                  </TableCell>
                  <TableCell className={COL[5]}>{VOC_TEAM_LABEL[r.team]}</TableCell>
                  <TableCell className={cn("text-pretty whitespace-normal text-(--semantic-color-text-secondary)", COL[3])}>{r.act}</TableCell>
                  <TableCell className="text-right">
                    <FollowButton itemKey={r.key} item={r.item} name={r.name} ctx={ctx} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Block>
      <Block
        id="a-solve"
        table
        title="解决得怎么样"
        description={`回得快不等于解决了。这里看的是 ${dateText({ from: p.solve.from, to: p.solve.to })} 的会话：要等满 7 天才知道买家有没有再来。比平时低 10 个点以上的标红。`}
      >
        <Solve p={p} ctx={ctx} />
      </Block>
      <Block
        id="a-return"
        table
        title="退换怎么留住"
        description={p.returns.total > 0 ? `${num(p.returns.total)} 段会话来谈退款或换货。没走售后的是到现在平台上还没有售后单的。先看买家说的原因，再看最后问的是哪类事。` : undefined}
      >
        {p.returns.total > 0 && <Reasons r={p.returns.reasons} total={p.returns.total} params={params} />}
        {p.returns.rows.length === 0 ? (
          <None>这段时间没有买家来谈退款或换货。</None>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>因为什么事</TableHead>
                <TableHead numeric>要退款</TableHead>
                <TableHead numeric>要换货</TableHead>
                <TableHead numeric className={COL[2]}>没走售后</TableHead>
                <TableHead className={cn("w-2/5", COL[3])}>先怎么做</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.returns.rows.map((r) => (
                <TableRow key={r.categoryId}>
                  <TableCell className="font-medium whitespace-normal">{r.name}</TableCell>
                  <TableCell numeric>
                    <NumButton value={r.refund} label={`看「${r.name}」要退款的 ${num(r.refund)} 段原话`} onClick={() => params.openEvidence({ categoryId: r.categoryId, appeal: "refund" })} />
                  </TableCell>
                  <TableCell numeric>
                    <NumButton value={r.exchange} label={`看「${r.name}」要换货的 ${num(r.exchange)} 段原话`} onClick={() => params.openEvidence({ categoryId: r.categoryId, appeal: "exchange" })} />
                  </TableCell>
                  <TableCell numeric className={COL[2]}>
                    <Kept kept={r.kept} matched={r.matched} />
                  </TableCell>
                  <TableCell className={cn("text-pretty whitespace-normal text-(--semantic-color-text-secondary)", COL[3])}>{r.act}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Block>
      <div id="a-change" className="flex min-w-0 scroll-mt-4 flex-col gap-item">
        <div className="flex flex-wrap items-center justify-between gap-x-group gap-y-item">
          <h2 className="type-section-title">哪里变了</h2>
          <DimSwitch params={params} />
        </div>
        {d.totals.segments > 0 && <LensIssue ctx={ctx} />}
      </div>
    </div>
  );
}

function Stage({ s, i, max, ctx }: { s: VocStageRow; i: number; max: number; ctx: VocCtx }) {
  const change = s.deltaPct === null ? "还没有可比的平时" : s.deltaPct === 0 ? "和平时持平" : `比平时${s.deltaPct > 0 ? "多" : "少"} ${Math.abs(s.deltaPct)}%`;
  return (
    <li className="flex min-w-0 flex-col items-start gap-1.5">
      <span className="text-sm text-(--semantic-color-text-secondary)">
        {i + 1}. {s.name}
      </span>
      <span className="text-2xl font-semibold tabular-nums">
        <NumButton value={s.count} label={`看「${s.name}」的 ${num(s.count)} 段原话`} onClick={() => ctx.params.openEvidence({ key: `stage:${s.stage}` })} />
      </span>
      <span aria-hidden className="h-2 w-full rounded-full bg-muted">
        <span className="block h-full rounded-full bg-(--viz-1)" style={{ width: `${(s.count / max) * 100}%` }} />
      </span>
      <span className={cn("text-xs tabular-nums", s.hot ? "font-medium text-destructive" : "text-muted-foreground")}>{change}</span>
      {s.top.length > 0 && <span className="text-xs text-pretty text-(--semantic-color-text-secondary) tabular-nums">{s.top.map((t) => `${t.name} ${num(t.count)}`).join("、")}</span>}
      {s.count > 0 && <FollowButton itemKey={`stage:${s.stage}`} item={s.item} name={s.name} ctx={ctx} className="-ms-3 mt-auto" />}
    </li>
  );
}

/** 说了原因的不到这么多段时不写占比 */
const REASON_SHOWN = 10;

/** 买家说的退换原因：各占说了原因的会话多少、和平时比、对得上订单的里多少还没走售后 */
function Reasons({ r, total, params }: { r: VocAfterPage["returns"]["reasons"]; total: number; params: VocParams }) {
  if (r.detailed === 0) return <None>这些会话是早先提取的，还没有退换原因，重新提取后会显示。</None>;
  if (r.known === 0) return <None>这段时间来谈退换的买家都没说原因。</None>;
  const share = (x: VocReasonRow) => (x.share === null ? null : `${pctText(x.share)}${x.usual === null ? "" : `，平时 ${pctText(x.usual)}`}`);
  return (
    <div className="mb-section">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>买家说的原因</TableHead>
            <TableHead numeric>会话</TableHead>
            <TableHead numeric className={COL[2]}>没走售后</TableHead>
            <TableHead className={cn("w-2/5", COL[3])}>先怎么做</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {r.rows.map((x) => (
            <TableRow key={x.code}>
              <TableCell className="font-medium whitespace-normal">{x.name}</TableCell>
              <TableCell numeric>
                <NumButton value={x.count} label={`看因为「${x.name}」要退换的 ${num(x.count)} 段原话`} onClick={() => params.openEvidence({ key: `reason:${x.code}` })} />
                {share(x) && <span className="block text-xs text-muted-foreground">{share(x)}</span>}
              </TableCell>
              <TableCell numeric className={COL[2]}>
                <Kept kept={x.kept} matched={x.matched} />
              </TableCell>
              <TableCell className={cn("text-pretty whitespace-normal text-(--semantic-color-text-secondary)", COL[3])}>{x.act}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="type-note px-3 pt-2 tabular-nums">
        {num(total)} 段里 {num(r.known)} 段说了原因，没说的不猜{r.known < REASON_SHOWN && `；不到 ${REASON_SHOWN} 段，先不算占比`}。
      </p>
    </div>
  );
}

/** 对得上订单的里，还没有售后单的有几段 */
function Kept({ kept, matched }: { kept: number; matched: number }) {
  if (matched === 0) return <span className="text-muted-foreground">对不上订单</span>;
  return (
    <>
      {num(kept)}
      <span className="text-muted-foreground"> / {num(matched)}</span>
    </>
  );
}

function Solve({ p, ctx }: { p: VocAfterPage; ctx: VocCtx }) {
  const { rows, total } = p.solve;
  if (!total || rows.length === 0) return <None>这几天没有够 3 段的问题类别。</None>;
  const line = (r: Omit<VocAfterPage["solve"]["rows"][number], "key" | "categoryId" | "item" | "name">) => (
    <>
      <TableCell numeric>{num(r.n)}</TableCell>
      <TableCell numeric className={cn(r.aiN === 0 && "text-muted-foreground", COL[3])}>
        {ratio(r.ai)}
        {r.aiN > 0 && <span className="block text-xs text-muted-foreground">AI 接了 {num(r.aiN)} 段</span>}
      </TableCell>
      <TableCell numeric className={COL[2]}>
        {pctText(r.handoff)}
      </TableCell>
      <TableCell numeric className={r.low ? "font-medium text-destructive" : r.small ? "text-muted-foreground" : undefined}>
        {pctText(r.once)}
        {r.small && <LowTag why="不到 10 段" className="block" />}
      </TableCell>
      <TableCell numeric className={cn("text-muted-foreground", COL[2])}>
        {ratio(r.onceBase)}
      </TableCell>
      <TableCell numeric className={COL[4]}>
        {minutesText(r.minutes)}
      </TableCell>
    </>
  );
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>问题类别</TableHead>
          <TableHead numeric>会话</TableHead>
          <TableHead numeric className={COL[3]}>AI 自己解决</TableHead>
          <TableHead numeric className={COL[2]}>转人工</TableHead>
          <TableHead numeric>
            <MetricLabel metric="once" />
          </TableHead>
          <TableHead numeric className={COL[2]}>平时</TableHead>
          <TableHead numeric className={COL[4]}>处理用时</TableHead>
          <TableHead className="w-0">
            <span className="sr-only">操作</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell className="font-medium">合计</TableCell>
          {line(total)}
          <TableCell />
        </TableRow>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="whitespace-normal">{r.name}</TableCell>
            {line(r)}
            <TableCell className="text-right">
              <FollowButton itemKey={r.key} item={r.item} name={r.name} ctx={ctx} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** 拆法：桌面是分段，手机上收成一个下拉 */
function DimSwitch({ params }: { params: VocParams }) {
  return (
    <>
      <Select value={params.dim} onValueChange={(v) => params.setDim(v as IssueDim)}>
        <SelectTrigger aria-label="拆法" className="h-11 min-w-32 sm:hidden">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ISSUE_DIMS.map((o) => (
            <SelectItem key={o} value={o}>
              {DIM_LABEL[o]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <ToggleGroup type="single" variant="segment" size="sm" aria-label="拆法" value={params.dim} onValueChange={(v) => v && params.setDim(v as IssueDim)} className="max-sm:hidden">
        {ISSUE_DIMS.map((o) => (
          <ToggleGroupItem key={o} value={o} className="px-3 pointer-coarse:min-h-11">
            {DIM_LABEL[o]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  );
}
