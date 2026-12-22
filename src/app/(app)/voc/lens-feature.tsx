"use client";

// 产品页的「每个功能口碑怎样」和「买家还想要什么」（API-VOC-020）：功能口碑按产品切换，每个功能一条以「问」为中心的左右分叉条，末列是判断；
// 买家要而产品没有的功能另成一张排行。两块都和上一段比（每周的量太小，不和平时比）。点功能、需求的名称打开详情抽屉，点数字看原话。
import { ListChecksIcon } from "lucide-react";
import { useState } from "react";
import { TagList } from "@/components/common/overflow-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_FEATURE_SMALL, VOC_NEED_SMALL, type VocFacets, type VocFeatureRow } from "@/contracts/voc-facets";
import { VOC_FEATURE_VERDICT, type VocFeatureVerdict, type VocTone } from "@/contracts/voc-pages";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { DivergingBar, DivergingLegend, divergingReach } from "./diverging-bar";
import { COL, FacetQuote, LensEmpty, LensSummary, NumButton, ROW_LINK, WidenAction, lensPending, periodWord, rowClick } from "./lens-parts";
import { MetricLabel } from "./metric-label";
import { ToneTag } from "./page-parts";
import { FeatureCatalogDialog } from "./product-facets";
import type { VocCtx } from "./voc-ctx";
import { useFacets } from "./voc-data";
import { DASH } from "./voc-fmt";
import { NameButton, TablePanel } from "./voc-parts";
import { LowTag } from "./voc-tags";

const VERDICT_TONE: Record<VocFeatureVerdict, VocTone | "neutral"> = { fix: "bad", tell: "warn", sell: "good", watch: "neutral", small: "neutral" };
const WARN = "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)";

/** part 是这一块画哪张表；verdicts 是产品页算好的判断，键是 feature:<功能>:<产品> */
export function LensFeature({ ctx, part, verdicts }: { ctx: VocCtx; part: "feature" | "need"; verdicts?: Map<string, VocFeatureVerdict> }) {
  const { params } = ctx;
  const q = useFacets(params.query);
  const pending = lensPending(q, 6);
  if (pending) return pending;
  const f = q.data as VocFacets;
  if (f.segments > 0 && f.legacy >= f.segments) return <LensEmpty>这段时间的 {num(f.segments)} 段是旧版提取，没有功能、需求和竞品</LensEmpty>;
  if (part === "need") return <Needs ctx={ctx} f={f} />;
  if (f.features.length === 0) return <LensEmpty action={<WidenAction params={params} />}>这段时间买家没有提到具体功能</LensEmpty>;
  const rising = f.features.flatMap((p) => p.rows).filter((r) => r.complainRising).length;
  return (
    <>
      <LensSummary>
        <span>
          {periodWord(params)}买家提到功能 {num(f.featureMentions)} 次{rising > 0 && `，${num(rising)} 个功能抱怨在涨`}
        </span>
        {f.legacy > 0 && <span>{num(f.legacy)} 段是旧版提取，没算进来</span>}
      </LensSummary>
      <Features ctx={ctx} f={f} verdicts={verdicts} />
    </>
  );
}

function Features({ ctx, f, verdicts }: { ctx: VocCtx; f: VocFacets; verdicts?: Map<string, VocFeatureVerdict> }) {
  const { params, names } = ctx;
  const [picked, setPicked] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const current = f.features.find((p) => p.productId === picked) ?? f.features[0];
  const max = Math.max(1, ...(current?.rows.map(divergingReach) ?? []));
  const evidence = (r: VocFeatureRow, attitude: "ask" | "praise" | "complain") => () => r.featureId && params.openEvidence({ featureId: r.featureId, productId: current.productId, attitude });
  return (
    <TablePanel>
      <div className="mb-item flex flex-wrap items-center justify-between gap-x-group gap-y-item px-3 pt-2">
        <h2 className="type-section-title">
          <MetricLabel metric="feature">每个功能口碑怎样</MetricLabel>
        </h2>
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-item">
          {f.features.length > 1 && current && (
            <ToggleGroup type="single" variant="segment" size="sm" value={current.productId} onValueChange={(v) => v && setPicked(v)} aria-label="看哪个产品的功能口碑">
              {f.features.map((p) => (
                <ToggleGroupItem key={p.productId} value={p.productId} className="px-3 pointer-coarse:min-h-11">
                  {names.product(p.productId)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {f.canManage && (
            <Button variant="outline" size="sm" onClick={() => setManage(true)}>
              <ListChecksIcon />
              功能清单
            </Button>
          )}
        </div>
      </div>
      {!current ? (
        <p className="px-3 pb-2 text-sm text-muted-foreground">这段时间买家没有提到具体功能，或提到功能的会话没认出是哪个产品。</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>功能</TableHead>
                <TableHead className={cn("w-2/5 min-w-40", COL[3])}>
                  <DivergingLegend />
                </TableHead>
                <TableHead numeric>抱怨</TableHead>
                <TableHead numeric>问</TableHead>
                <TableHead numeric>夸</TableHead>
                <TableHead className={COL[2]}>判断</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {current.rows.map((r) => {
                const verdict = r.featureId ? verdicts?.get(`feature:${r.featureId}:${current.productId}`) : undefined;
                const dim = r.small ? "text-muted-foreground" : undefined;
                return (
                  <TableRow key={r.featureId ?? `name:${r.name}`}>
                    <TableCell className="max-w-64 whitespace-normal">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {r.featureId ? (
                          <NameButton text={r.name} label={`看${names.product(current.productId)}「${r.name}」的详情`} onClick={() => params.openDetail(`feature:${r.featureId}:${current.productId}`)} />
                        ) : (
                          <span className="[overflow-wrap:anywhere]">{r.name}</span>
                        )}
                        {r.complainRising && <Badge className={WARN}>抱怨在涨</Badge>}
                        {r.small && <LowTag why={`问、夸、抱怨合计不到 ${VOC_FEATURE_SMALL} 次`} />}
                        {!r.listed && <Badge variant="secondary">清单外</Badge>}
                      </span>
                    </TableCell>
                    <TableCell className={COL[3]}>
                      <DivergingBar ask={r.ask} praise={r.praise} complain={r.complain} max={max} />
                    </TableCell>
                    <TableCell numeric>
                      {r.featureId ? <NumButton value={r.complain} label={`看抱怨「${r.name}」的 ${num(r.complain)} 段原话`} onClick={evidence(r, "complain")} className={dim} /> : <span className={dim}>{num(r.complain)}</span>}
                      <span className="block text-xs text-muted-foreground">上一段 {num(r.complainPrev)}</span>
                    </TableCell>
                    <TableCell numeric>{r.featureId ? <NumButton value={r.ask} label={`看问「${r.name}」的 ${num(r.ask)} 段原话`} onClick={evidence(r, "ask")} className={dim} /> : <span className={dim}>{num(r.ask)}</span>}</TableCell>
                    <TableCell numeric>
                      {r.featureId ? <NumButton value={r.praise} label={`看夸「${r.name}」的 ${num(r.praise)} 段原话`} onClick={evidence(r, "praise")} className={dim} /> : <span className={dim}>{num(r.praise)}</span>}
                    </TableCell>
                    <TableCell className={COL[2]}>{verdict && verdict !== "small" ? <ToneTag tone={VERDICT_TONE[verdict]}>{VOC_FEATURE_VERDICT[verdict]}</ToneTag> : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="type-note mt-3 max-w-[84ch] px-3 pb-2 text-pretty">抱怨占三成以上的「要修」；三分之二都在问的「没说清」，多半是商品页没写；夸占三成以上的「可以当卖点」。一段会话提到几个功能就各记一次。来问客服的多是犹豫的和用出问题的买家，提得多不等于用得多。</p>
        </>
      )}
      {f.canManage && <FeatureCatalogDialog f={f} open={manage} onOpenChange={setManage} />}
    </TablePanel>
  );
}

function Needs({ ctx, f }: { ctx: VocCtx; f: VocFacets }) {
  const { params, names } = ctx;
  return (
    <TablePanel>
      <h2 className="type-section-title mb-item px-3 pt-2">
        <MetricLabel metric="need">买家还想要什么</MetricLabel>
      </h2>
      {f.needs.length === 0 ? (
        <p className="px-3 pb-2 text-sm text-muted-foreground">这段时间没有买家要而拿不准产品有没有的功能。</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>买家想要的</TableHead>
              <TableHead numeric>段数</TableHead>
              <TableHead numeric className={COL[2]}>上一段</TableHead>
              <TableHead className={COL[3]}>涉及产品</TableHead>
              <TableHead className={COL[4]}>一句原话</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {f.needs.map((n) => (
              <TableRow key={n.needId} className={ROW_LINK} onClick={rowClick(() => params.openDetail(`need:${n.needId}`))}>
                <TableCell className="max-w-72 whitespace-normal">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <NameButton text={n.name} label={`看「${n.name}」的详情`} onClick={() => params.openDetail(`need:${n.needId}`)} />
                    {n.verdict === "cannot" ? <Badge variant="destructive">做不到</Badge> : <Badge variant="secondary">买家问有没有</Badge>}
                    {n.rising && <Badge className={WARN}>在涨</Badge>}
                    {n.small && <LowTag why={`不到 ${VOC_NEED_SMALL} 段`} />}
                  </span>
                </TableCell>
                <TableCell numeric>
                  <NumButton value={n.now} label={`看想要「${n.name}」的 ${num(n.now)} 段原话`} onClick={() => params.openEvidence({ needId: n.needId })} className={n.small ? "text-muted-foreground" : undefined} />
                </TableCell>
                <TableCell numeric className={cn("text-muted-foreground", COL[2])}>
                  {num(n.prev)}
                </TableCell>
                <TableCell className={cn("whitespace-normal", COL[3])}>{n.productIds.length > 0 ? <TagList items={n.productIds.map((id) => names.product(id))} max={3} /> : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                <TableCell className={COL[4]}>
                  <FacetQuote q={n.quote} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TablePanel>
  );
}
