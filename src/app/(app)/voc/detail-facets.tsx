"use client";

// 详情抽屉里的功能、买家想要的、竞品（d=feature:<功能>:<产品>、need:<id>、rival:<id>）：这三种是 AI 从会话里抽出来的，按「比上一段」看，
// 数据和分析视图同一个接口（API-VOC-020）。段数旁边的按钮打开同一组限定的原话列表。
// 产品详情（d=product:<id>）另带这个产品的功能口碑、买家想要的、被拿来比的竞品三段（ProductFacets），按这个产品取同一个接口。
import { PlusIcon, QuoteIcon } from "lucide-react";
import { toast } from "sonner";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { VocCompetitorRow, VocFacetQuote, VocFeatureRow, VocNeedRow } from "@/contracts/voc-facets";
import { errorText } from "@/lib/api";
import { num } from "../dashboard/dashboard-lib";
import { Block, Figures } from "./detail-sheet";
import { DivergingBar, DivergingLegend, divergingReach } from "./diverging-bar";
import { NumButton } from "./lens-parts";
import { MetricLabel } from "./metric-label";
import type { VocCtx } from "./voc-ctx";
import { useCreateItem, useFacets, useItems } from "./voc-data";
import { pctText } from "./voc-fmt";
import { periodLabel, type DetailRef, type Evidence, type VocNames } from "./voc-lib";
import { QuoteBlock } from "./voc-quote";
import { NameButton } from "./voc-parts";
import { LowTag, StatusTag } from "./voc-tags";

type Target = Extract<DetailRef, { kind: "feature" | "need" | "rival" }>;

const quoteRef = (q: VocFacetQuote) => ({ segmentId: "", messageId: null, text: q.text, translation: q.zh, platform: q.platform, market: q.market, shopName: "", day: q.day });

export function FacetDetail({ target, ctx }: { target: Target; ctx: VocCtx }) {
  const { params, d, names } = ctx;
  const q = useFacets(params.period);
  const f = q.data;
  const need = target.kind === "need" ? f?.needs.find((n) => n.needId === target.needId) : undefined;
  const group = target.kind === "feature" ? f?.features.find((g) => g.productId === target.productId) : undefined;
  const feature = target.kind === "feature" ? group?.rows.find((r) => r.featureId === target.featureId) : undefined;
  const rival = target.kind === "rival" ? f?.competitors.find((c) => c.competitorId === target.competitorId) : undefined;
  const title = need?.name ?? (feature ? `${names.product(target.kind === "feature" ? target.productId : null)} 的${feature.name}` : undefined) ?? rival?.name;
  const kindLabel = { need: "买家想要的", feature: "功能口碑", rival: "竞品" }[target.kind];
  return (
    <>
      <SheetHeader className="gap-2 border-b border-border pr-12">
        <div className="flex min-h-5.5 flex-wrap items-center gap-1.5">
          <Badge variant="secondary">{kindLabel}</Badge>
          {need && <Badge variant={need.verdict === "cannot" ? "destructive" : "secondary"}>{need.verdict === "cannot" ? "做不到" : "买家问有没有"}</Badge>}
          {(need?.rising || feature?.complainRising) && <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">{need ? "在涨" : "抱怨在涨"}</Badge>}
          {feature && !feature.listed && <Badge variant="outline">清单外</Badge>}
          {(need?.small || feature?.small) && <LowTag why={need ? "本期不到 5 段" : "问、夸、抱怨合计不到 15 次"} />}
        </div>
        <SheetTitle className="text-lg leading-7 [overflow-wrap:anywhere]">{title ?? (q.isError ? "没读到这一项" : f ? "这段时间没有这一项" : "正在读取")}</SheetTitle>
        <SheetDescription className="tabular-nums">
          <span className="flex flex-wrap gap-x-3 gap-y-0.5">
            <span>{periodLabel(d.weeks)}</span>
            <span>{d.scopeLabel}</span>
            <span>和上一段（紧挨着的同样长的一段）比</span>
          </span>
        </SheetDescription>
      </SheetHeader>
      <div className="scroll-y flex min-h-0 flex-1 flex-col gap-5 p-4 md:p-5">
        {q.isError && !f ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !f ? (
          <LoadingRows rows={5} />
        ) : need ? (
          <NeedBody need={need} ctx={ctx} />
        ) : feature && target.kind === "feature" && group ? (
          <FeatureBody row={feature} rows={group.rows} productId={group.productId} ctx={ctx} />
        ) : rival ? (
          <RivalBody rival={rival} ctx={ctx} />
        ) : (
          <p className="text-sm text-pretty text-muted-foreground">换了时间或筛选后，这段时间里没有买家再提到它。可以把时间放长到近 12 周再看。</p>
        )}
      </div>
    </>
  );
}

const WARN = "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)";
const TABLE_HEAD = "[&_thead_th]:h-9 [&_thead_th]:text-xs [&_thead_th]:font-medium";

/**
 * 产品详情里的功能口碑、买家想要的、被拿来比的竞品（voc2 方案 §5.2）：按这个产品取 API-VOC-020，和上一段比。
 * 段数点开的原话列表同样限定这个产品，所以和这里的数对得上；某一段没有内容就不显示
 */
export function ProductFacets({ productId, ctx }: { productId: string; ctx: VocCtx }) {
  const { params, names } = ctx;
  const q = useFacets({ ...params.period, productId });
  const f = q.data;
  if (q.isError && !f)
    return (
      <Block title="功能口碑、买家想要的与竞品">
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </Block>
    );
  if (!f) return <LoadingRows rows={4} />;
  const features = f.features.find((g) => g.productId === productId)?.rows ?? [];
  const max = Math.max(1, ...features.map(divergingReach));
  const product = names.product(productId);
  return (
    <>
      {features.length > 0 && (
        <Block title={<MetricLabel metric="feature" />} aside={<DivergingLegend />}>
          <div className={`overflow-x-auto ${TABLE_HEAD}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>功能</TableHead>
                  <TableHead className="w-2/5 min-w-32">
                    <span className="sr-only">抱怨、问、夸的分叉条</span>
                  </TableHead>
                  <TableHead numeric>抱怨</TableHead>
                  <TableHead numeric>问</TableHead>
                  <TableHead numeric>夸</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {features.map((r) => {
                  const dim = r.small ? "text-muted-foreground" : undefined;
                  const open = (attitude: Evidence["attitude"]) => () => r.featureId && params.openEvidence({ featureId: r.featureId, productId, attitude });
                  return (
                    <TableRow key={r.featureId ?? `name:${r.name}`}>
                      <TableCell className="max-w-56 whitespace-normal">
                        <span className="flex flex-wrap items-center gap-1.5">
                          {r.featureId ? <NameButton text={r.name} label={`看${product}「${r.name}」的详情`} onClick={() => params.openDetail(`feature:${r.featureId}:${productId}`)} /> : <span className="[overflow-wrap:anywhere]">{r.name}</span>}
                          {r.complainRising && <Badge className={WARN}>抱怨在涨</Badge>}
                          {r.small && <LowTag why="问、夸、抱怨合计不到 15 次" />}
                        </span>
                      </TableCell>
                      <TableCell>
                        <DivergingBar ask={r.ask} praise={r.praise} complain={r.complain} max={max} />
                      </TableCell>
                      <TableCell numeric>
                        {r.featureId ? <NumButton value={r.complain} label={`看抱怨「${r.name}」的 ${num(r.complain)} 段原话`} onClick={open("complain")} className={dim} /> : <span className={dim}>{num(r.complain)}</span>}
                        <span className="block text-xs text-muted-foreground">上一段 {num(r.complainPrev)}</span>
                      </TableCell>
                      <TableCell numeric>{r.featureId ? <NumButton value={r.ask} label={`看问「${r.name}」的 ${num(r.ask)} 段原话`} onClick={open("ask")} className={dim} /> : <span className={dim}>{num(r.ask)}</span>}</TableCell>
                      <TableCell numeric>{r.featureId ? <NumButton value={r.praise} label={`看夸「${r.name}」的 ${num(r.praise)} 段原话`} onClick={open("praise")} className={dim} /> : <span className={dim}>{num(r.praise)}</span>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </Block>
      )}
      {f.needs.length > 0 && (
        <Block title={<MetricLabel metric="need">买家想要的</MetricLabel>}>
          <div className={`overflow-x-auto ${TABLE_HEAD}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>买家想要的</TableHead>
                  <TableHead numeric>段数</TableHead>
                  <TableHead numeric>上一段</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {f.needs.map((n) => (
                  <TableRow key={n.needId}>
                    <TableCell className="whitespace-normal">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium [overflow-wrap:anywhere]">{n.name}</span>
                        {n.verdict === "cannot" ? <Badge variant="destructive">做不到</Badge> : <Badge variant="secondary">买家问有没有</Badge>}
                        {n.rising && <Badge className={WARN}>在涨</Badge>}
                        {n.small && <LowTag why="本期不到 5 段" />}
                      </span>
                    </TableCell>
                    <TableCell numeric>
                      <NumButton value={n.now} label={`看${product}上想要「${n.name}」的 ${num(n.now)} 段原话`} onClick={() => params.openEvidence({ needId: n.needId, productId })} className={n.small ? "text-muted-foreground" : undefined} />
                    </TableCell>
                    <TableCell numeric className="text-muted-foreground">
                      {num(n.prev)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Block>
      )}
      {f.competitors.length > 0 && (
        <Block title="被拿来比的竞品">
          <div className={`overflow-x-auto ${TABLE_HEAD}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>竞品</TableHead>
                  <TableHead numeric>提到的会话</TableHead>
                  <TableHead numeric>上一段</TableHead>
                  <TableHead>买家觉得谁好</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {f.competitors.map((c) => (
                  <TableRow key={c.competitorId}>
                    <TableCell className="whitespace-normal">
                      <span className="font-medium [overflow-wrap:anywhere]">{c.name}</span>
                      {c.aspects.length > 0 && <span className="block text-xs text-muted-foreground">比{c.aspects.slice(0, 3).join("、")}</span>}
                    </TableCell>
                    <TableCell numeric>
                      <NumButton value={c.now} label={`看${product}上提到「${c.name}」的 ${num(c.now)} 段原话`} onClick={() => params.openEvidence({ competitorId: c.competitorId, productId })} />
                    </TableCell>
                    <TableCell numeric className="text-muted-foreground">
                      {num(c.prev)}
                    </TableCell>
                    <TableCell className="text-xs whitespace-normal tabular-nums">
                      我们好 {pctText(c.us)} · 对方好 {pctText(c.them)} · 没结论 {pctText(c.none)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Block>
      )}
      {(features.length > 0 || f.needs.length > 0 || f.competitors.length > 0) && <p className="type-note -mt-2 text-pretty">这三段和上一段（紧挨着的同样长的一段）比。来问客服的多是犹豫的和用出问题的买家，提得多不等于用得多。</p>}
    </>
  );
}

/** 加入跟进：已经在跟进里的显示状态，点了去看那件事 */
function Follow({ itemKey, ctx }: { itemKey: string; ctx: VocCtx }) {
  const items = useItems();
  const create = useCreateItem();
  const existing = items.data?.items.find((i) => i.key === itemKey && i.status !== "dismissed" && i.status !== "reviewed");
  if (existing)
    return (
      <button type="button" className="focus-ring rounded-full" aria-label="在跟进里看这件事" onClick={() => ctx.params.openItem(existing.id)}>
        <StatusTag status={existing.status} />
      </button>
    );
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={create.isPending}
      onClick={() =>
        create.mutate(
          { key: itemKey },
          {
            onSuccess: (it) => {
              toast.success("已加入跟进，状态是待认领。");
              ctx.params.openItem(it.id);
            },
            onError: (e) => toast.error(errorText(e)),
          },
        )
      }
    >
      {create.isPending ? <Spinner /> : <PlusIcon aria-hidden />}
      加入跟进
    </Button>
  );
}

function Quote({ quote, names }: { quote: VocFacetQuote | null; names: VocNames }) {
  if (!quote) return <p className="text-sm text-muted-foreground">这段时间没有可引用的原话。</p>;
  return <QuoteBlock quote={quoteRef(quote)} names={names} />;
}

function Open({ e, count, label, ctx }: { e: Evidence; count: number; label?: string; ctx: VocCtx }) {
  return (
    <Button size="sm" variant="outline" disabled={count === 0} onClick={() => ctx.params.openEvidence(e)}>
      <QuoteIcon aria-hidden />
      {label ?? "看全部"} {num(count)} 段
    </Button>
  );
}

function NeedBody({ need, ctx }: { need: VocNeedRow; ctx: VocCtx }) {
  return (
    <>
      <Block title="数字" aside={<Follow itemKey={`need:${need.needId}`} ctx={ctx} />}>
        <Figures
          items={[
            { label: <MetricLabel metric="need">本期</MetricLabel>, value: `${num(need.now)} 段`, muted: need.small },
            { label: "上一段", value: `${num(need.prev)} 段` },
          ]}
        />
        <p className="text-sm text-pretty text-(--semantic-color-text-secondary)">
          {need.verdict === "cannot" ? "有依据说做不到：客服在会话里明确说了，或问答库、产品档案写明不支持。" : "买家只是问有没有，还没有依据说做不到。"}
          {need.productIds.length > 0 && ` 涉及产品：${need.productIds.map((id) => ctx.names.product(id)).join("、")}。`}
        </p>
      </Block>
      <Block title="买家原话">
        <Quote quote={need.quote} names={ctx.names} />
        <div>
          <Open e={{ needId: need.needId }} count={need.now} ctx={ctx} />
        </div>
      </Block>
    </>
  );
}

function FeatureBody({ row, rows, productId, ctx }: { row: VocFeatureRow; rows: VocFeatureRow[]; productId: string; ctx: VocCtx }) {
  const max = Math.max(1, ...rows.map(divergingReach));
  const e = (attitude: Evidence["attitude"]): Evidence => ({ featureId: row.featureId ?? undefined, productId, attitude });
  return (
    <>
      <Block title="数字" aside={row.featureId && <Follow itemKey={`feature:${row.featureId}:${productId}`} ctx={ctx} />}>
        <Figures
          items={[
            { label: <MetricLabel metric="feature">抱怨</MetricLabel>, value: `${num(row.complain)} 次`, muted: row.small },
            { label: "上一段抱怨", value: `${num(row.complainPrev)} 次` },
            { label: "问", value: `${num(row.ask)} 次`, muted: row.small },
            { label: "夸", value: `${num(row.praise)} 次`, muted: row.small },
          ]}
        />
        <DivergingBar ask={row.ask} praise={row.praise} complain={row.complain} max={max} className="max-w-md" />
        <DivergingLegend />
      </Block>
      {row.featureId && (
        <Block title="买家原话">
          <div className="flex flex-wrap gap-item">
            <Open e={e("complain")} count={row.complain} label="抱怨的" ctx={ctx} />
            <Open e={e("ask")} count={row.ask} label="问的" ctx={ctx} />
            <Open e={e("praise")} count={row.praise} label="夸的" ctx={ctx} />
          </div>
        </Block>
      )}
    </>
  );
}

function RivalBody({ rival, ctx }: { rival: VocCompetitorRow; ctx: VocCtx }) {
  const lean = [
    ["觉得我们好", rival.us, "bg-(--viz-1)"],
    ["没结论", rival.none, "bg-muted-foreground/40"],
    ["觉得对方好", rival.them, "bg-(--viz-3)"],
  ] as const;
  return (
    <>
      <Block title="数字">
        <Figures
          items={[
            { label: "提到它的会话", value: `${num(rival.now)} 段` },
            { label: "上一段", value: `${num(rival.prev)} 段` },
          ]}
        />
        {rival.aspects.length > 0 && <p className="text-sm text-pretty text-(--semantic-color-text-secondary)">买家拿来比的方面：{rival.aspects.join("、")}。</p>}
        {rival.category && <p className="text-sm text-pretty text-(--semantic-color-text-secondary)">提到它最多的产品类目：{rival.category}。</p>}
      </Block>
      <Block title="买家觉得谁好">
        <span role="img" aria-label={lean.map(([label, v]) => `${label} ${pctText(v)}`).join("，")} className="flex h-2.5 max-w-md gap-0.5">
          {lean.map(([label, v, cls]) => v > 0 && <span key={label} className={`${cls} h-full first:rounded-l-sm last:rounded-r-sm`} style={{ width: `${v * 100}%` }} />)}
        </span>
        <dl className="flex flex-wrap gap-x-group gap-y-1 text-sm">
          {lean.map(([label, v, cls]) => (
            <div key={label} className="flex items-center gap-1.5">
              <span aria-hidden className={`${cls} size-2.5 rounded-sm`} />
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums">{pctText(v)}</dd>
            </div>
          ))}
        </dl>
      </Block>
      <Block title="买家原话">
        <Quote quote={rival.quote} names={ctx.names} />
        <div>
          <Open e={{ competitorId: rival.competitorId }} count={rival.now} ctx={ctx} />
        </div>
      </Block>
    </>
  );
}
