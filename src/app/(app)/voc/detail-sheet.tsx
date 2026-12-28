"use client";

// 详情抽屉（voc2 方案 §5.3）：全站唯一的下钻面板，宽 640，手机上全屏。从哪进结构都一样，没有内容的段不显示：
// ① 标题区 ② 数字与算式、为什么判突增、先确认 / 动作 ③ 趋势 ④ 拆开看（产品另带功能口碑、买家想要的、被拿来比的竞品） ⑤ 影响 ⑥ 买家原话 ⑦ 处理记录。
// 地址里 d=<种类>:<键> 是一个问题、产品、功能、需求或竞品，item=<id> 是跟进里的一件事（有对应的问题时带出同一份数字）。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookOpenIcon, FileTextIcon, PlusIcon, QuoteIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_HANDOFF_UP_PP, VOC_NO_PRODUCT, VOC_SPIKE, type VocSpike, type VocSpikeReport } from "@/contracts/voc";
import { VOC_PAGE_LABEL } from "@/contracts/voc-pages";
import { VOC_DISMISS_LABEL, VOC_REVIEW, type VocImpact, type VocIssueDetail, type VocIssueRow, type VocItemDetail } from "@/contracts/voc-v2";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { FacetDetail, ProductFacets } from "./detail-facets";
import { DetailTrend } from "./detail-trend";
import { ItemActions } from "./item-actions";
import { ItemTimeline, reviewText } from "./item-timeline";
import { MetricLabel } from "./metric-label";
import { TeamSelect } from "./team-select";
import type { VocCtx } from "./voc-ctx";
import { SubcategoryEditor } from "./subcategory-editor";
import { useCreateItem, useFacets, useIssueDetail, useItem, useSegments } from "./voc-data";
import { itemMetric, itemValue, DASH, RELIABILITY_TEXT, baseText, basisText, formulaText, pctText, ratioText, teamText, valueText } from "./voc-fmt";
import { actionText, handoffUp, itemTarget, parseDetail, pageOfBlock, periodLabel, weekName, type Evidence } from "./voc-lib";
import { QuoteBlock } from "./voc-quote";
import { ExtraTag, LowTag, Money, StateTag, StatusTag } from "./voc-tags";

export function DetailSheet({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const ref = params.detail ? parseDetail(params.detail) : null;
  const facet = ref && (ref.kind === "need" || ref.kind === "feature" || ref.kind === "rival") ? ref : null;
  return (
    <Sheet open={params.item !== null || params.detail !== null} onOpenChange={(o) => !o && params.closeDetail()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-3xl">
        {params.item ? (
          <IssueDetail key={params.item} itemId={params.item} detailKey={null} ctx={ctx} />
        ) : facet ? (
          <FacetDetail key={params.detail} target={facet} ctx={ctx} />
        ) : params.detail ? (
          <IssueDetail key={params.detail} itemId={null} detailKey={params.detail} ctx={ctx} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** 抽屉里的一段：小标题加内容，段与段之间一条细线 */
export function Block({ title, aside, children }: { title: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 border-t border-line pt-5 first:border-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 一排数：指标名在上、数在下，等宽数字 */
export function Figures({ items }: { items: Array<{ label: React.ReactNode; value: React.ReactNode; muted?: boolean } | null> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
      {items
        .filter((x) => x !== null)
        .map((x, i) => (
          <div key={i} className="min-w-0">
            <dt className="text-[13px] leading-5 text-muted-foreground">{x.label}</dt>
            <dd className={cn("text-lg leading-7 font-semibold tabular-nums [overflow-wrap:anywhere]", x.muted && "text-muted-foreground")}>{x.value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** 详情键对应的原话限定：按行键查，其余字段写列表标题 */
function evidenceOf(row: VocIssueRow): Evidence | null {
  const [kind, a, b] = row.key.split(":");
  const key = row.key;
  if (kind === "cat") return { key, categoryId: a };
  if (kind === "cell") return { key, categoryId: a, productId: b };
  if (kind === "mcell") return { key, categoryId: a, market: b };
  if (kind === "sub") return { key, categoryId: row.categoryId ?? undefined, subcategoryId: b === "none" ? "none" : a };
  if (kind === "product") return { key, productId: a };
  if (kind === "market") return { key, market: a };
  if (kind === "shop") return { key, shopId: a };
  if (kind === "appeal") return { key, appeal: a as Evidence["appeal"] };
  return null;
}

/** 拆开看里的一行对应的原话限定 */
function partEvidence(key: string): Evidence {
  const i = key.indexOf(":");
  const [kind, id] = [key.slice(0, i), key.slice(i + 1)];
  if (kind === "sub") return { subcategoryId: id };
  if (kind === "product") return { productId: id };
  if (kind === "market") return { market: id };
  if (kind === "shop") return { shopId: id };
  return { appeal: id as Evidence["appeal"] };
}

/**
 * 为什么判突增（voc2 方案 §6.3）：把判定那一周的数、平时用到的各周、够不够倍数和段数、连续几周写成一句。
 * 判定只看时段里最后一个完整周，所以数取趋势的最后一个点，不取整段的平均
 */
export function whyText(row: Pick<VocIssueRow, "trend" | "measure" | "state">, why: NonNullable<VocSpike["why"]>): string | null {
  const last = row.trend.at(-1);
  const basis = row.measure.basis;
  const now = last ? (basis === "rate" ? last.rate : last.count) : null;
  if (!last || now === null || last.line === null) return null;
  const base = last.line / VOC_SPIKE.multiple;
  const bare = (v: number | null) => (v === null ? DASH : basis === "rate" ? v.toFixed(1) : num(v));
  const excluded = why.baseWeeks.filter((w) => w.excluded);
  const weeks = `前 ${why.baseWeeks.length} 周是 ${why.baseWeeks.map((w) => bare(w.value)).join("、")}${excluded.length ? `，其中 ${excluded.map((w) => `${w.start.slice(5)} 那周 ${basisText(w.value, basis)}`).join("、")}已判突增，不算进平时` : ""}`;
  const verdict = why.run >= VOC_SPIKE.confirm ? `连续 ${why.run} 周达到，所以是「确认突增」` : "只有这一周达到，所以是「观察中」，下周再达到就转成确认";
  return `${last.start.slice(5)} 那周 ${basisText(now, basis)}，平时 ${basisText(Math.round(base * 10) / 10, basis)}（${weeks}），是平时的 ${base > 0 ? ratioText(now / base) : "很多倍"}，够 ${VOC_SPIKE.multiple} 倍；${num(last.count)} 段，够 ${VOC_SPIKE.minCount} 段；${verdict}。`;
}

const PART_LABEL = { sub: "二级", product: "产品", market: "市场", shop: "店铺", appeal: "诉求" } as const;
type PartKey = keyof typeof PART_LABEL;
const SEGMENT_ITEM = "px-3 text-xs";

function IssueDetail({ itemId, detailKey, ctx }: { itemId: string | null; detailKey: string | null; ctx: VocCtx }) {
  const { params, names, d, tz } = ctx;
  const direct = useItem(itemId);
  const target = direct.data ? itemTarget(direct.data) : null;
  const key = detailKey ?? target?.detail ?? null;
  const q = useIssueDetail(params.period, key);
  const linked = useItem(itemId ? null : (q.data?.item?.id ?? null));
  const item = direct.data ?? linked.data ?? null;
  const detail = q.data ?? null;
  const row = detail?.row ?? null;
  const title = item?.title ?? row?.name ?? null;
  const waiting = itemId ? !direct.data || (key !== null && !detail) : !detail;
  const error = (itemId && direct.isError ? direct.error : null) ?? (q.isError ? q.error : null);
  const state = item?.state ?? row?.state ?? null;
  const category = row?.categoryId ? d.filters.categories.find((c) => c.id === row.categoryId) : undefined;
  const period = [periodLabel(d.weeks), d.scopeLabel];

  return (
    <>
      <SheetHeader className="gap-2 border-b border-border pr-12 md:pl-5">
        <div className="flex min-h-5.5 flex-wrap items-center gap-x-3 gap-y-1">
          {state && <StateTag plain state={state} />}
          {row?.spread?.column && <ExtraTag plain kind="column" />}
          {item?.relapsed && <ExtraTag plain kind="relapsed" />}
          {item?.previousId && !item.relapsed && (
            <button type="button" className="focus-ring rounded-full" aria-label="看之前处理的那一件" onClick={() => item.previousId && params.openItem(item.previousId)}>
              <ExtraTag plain kind="handled" />
            </button>
          )}
          {item && <StatusTag plain status={item.status} />}
        </div>
        <SheetTitle className="text-lg leading-7 [overflow-wrap:anywhere]">{title ?? (error ? "没读到这一项" : "正在读取")}</SheetTitle>
        <SheetDescription className="tabular-nums">
          <span className="flex flex-wrap gap-x-3 gap-y-0.5">
            {period.map((p) => (
              <span key={p}>{p}</span>
            ))}
            {item ? <span>交给 {teamText(item.team, item.contact)}</span> : row?.team && !category && <span>交给 {teamText(row.team)}</span>}
            {item?.assignee && <span>负责人 {item.assignee.name}</span>}
          </span>
        </SheetDescription>
        {(item || category) && (
          <div className="flex flex-wrap items-center gap-item">
            {item && <ItemActions item={item} ctx={ctx} />}
            {!item && row && key && /^(cat|cell|sub):/.test(key) && <AddToFollow itemKey={key} ctx={ctx} />}
            {!item && category && row?.team && (
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                这类问题交给
                <TeamSelect category={category} team={row.team} canManage={ctx.isAdmin} />
              </span>
            )}
          </div>
        )}
      </SheetHeader>
      {error && !title ? (
        <div className="p-4">
          <ErrorState error={error} onRetry={() => (itemId && direct.isError ? direct.refetch() : q.refetch())} />
        </div>
      ) : waiting && !row && !item ? (
        <div className="p-4">
          <LoadingRows rows={6} />
        </div>
      ) : (
        <div className="scroll-y flex min-h-0 flex-1 flex-col gap-5 p-4 md:p-5">
          {item && <ItemSummary item={item} ctx={ctx} />}
          {detail && row && <IssueBlocks detail={detail} row={row} item={item} ctx={ctx} />}
          {key !== null && !detail && q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {key !== null && !detail && !q.isError && <LoadingRows rows={4} />}
          {item && key === null && item.quote && (
            <Block title="买家原话">
              <QuoteBlock quote={item.quote} names={names} />
              {target?.place && (
                <div>
                  <Button size="sm" variant="outline" onClick={() => target.place && params.goTo({ ...target.place, weeks: 4 })}>
                    去{VOC_PAGE_LABEL[pageOfBlock(target.place.at)]}页看
                  </Button>
                </div>
              )}
            </Block>
          )}
          {item && (
            <Block title="处理记录" aside={detail && <ReportButton item={item} detail={detail} ctx={ctx} />}>
              {!detail && (item.state === "confirm" || item.state === "observe") && !CLOSED.includes(item.status) && <ActionBox action={actionText({ state: item.state, column: false, product: item.productId !== null, team: item.team, handoffUp: false })} />}
              <ItemTimeline events={item.events} tz={tz} />
            </Block>
          )}
        </div>
      )}
    </>
  );
}

/** 加入跟进：同一个键已有未关闭的事项时，接口返回那一件 */
function AddToFollow({ itemKey, ctx }: { itemKey: string; ctx: VocCtx }) {
  const create = useCreateItem();
  return (
    <Button size="sm" variant="outline" disabled={create.isPending} onClick={() => create.mutate({ key: itemKey }, { onSuccess: (it) => {
            toast.success("已加入跟进，状态是待认领。");
            ctx.params.openItem(it.id);
          },
          onError: (e) => toast.error(errorText(e)) })}>
      {create.isPending ? <Spinner /> : <PlusIcon aria-hidden />}
      加入跟进
    </Button>
  );
}

/** 一件事自己的数：发现时和现在；做了什么、回看结论、为什么不处理 */
function ItemSummary({ item, ctx }: { item: VocItemDetail; ctx: VocCtx }) {
  const metric = itemMetric(item);
  const r = item.review;
  const basis = item.latest.basis;
  return (
    <Block title="这件事">
      <Figures
        items={[
          { label: "发现", value: weekName(item.firstWeek) },
          { label: <MetricLabel metric={metric} measure={item.found}>发现时</MetricLabel>, value: itemValue(item, item.found) },
          { label: <MetricLabel metric={metric} measure={item.latest}>最近达到</MetricLabel>, value: itemValue(item, item.latest), muted: item.latest.reliability !== "ok" },
          ...(itemTarget(item).place ? [] : [{ label: "达到过", value: `${num(item.hitWeeks)} 周` }]),
        ]}
      />
      {item.resolution && (
        <p className="text-sm text-pretty [overflow-wrap:anywhere]">
          <span className="text-muted-foreground">做了什么　</span>
          {item.resolution}
          {item.resolvedAt && <span className="ms-2 text-muted-foreground tabular-nums">{inTz(item.resolvedAt, ctx.tz, "MM-dd")}</span>}
        </p>
      )}
      {r ? (
        <p className="rounded-(--semantic-radius-md) bg-well p-3 text-sm text-pretty tabular-nums">
          <span className="font-semibold">{reviewText(item)}</span>
          {r.before !== null && r.after !== null && (
            <span className="ms-2">
              处理前 {basisText(r.before, basis)}，处理后两周平均 {basisText(r.after, basis)}
              {r.base !== null && `，平时 ${basisText(r.base, basis)}`}。
            </span>
          )}
        </p>
      ) : (
        item.status === "resolved" && (
          <p className="text-sm text-pretty text-muted-foreground">
            {itemTarget(item).place ? `解决后满 ${VOC_REVIEW.weeks} 个整周自动回看：拿同一个数和解决前 ${VOC_REVIEW.weeks} 个整周比，没有明显变化也会写出来。` : `解决后满 ${VOC_REVIEW.weeks} 个整周自动回看：回到平时的 ${VOC_REVIEW.effectiveMultiple} 倍以内算有效。`}
          </p>
        )
      )}
      {item.dismiss && (
        <p className="text-sm text-pretty">
          <span className="text-muted-foreground">不处理的理由　</span>
          {VOC_DISMISS_LABEL[item.dismiss.reason]}
          {item.dismiss.note && `：${item.dismiss.note}`}
        </p>
      )}
    </Block>
  );
}

/** 出专题分析、看专题分析：同一条突增同一周一份 */
function ReportButton({ item, detail, ctx }: { item: VocItemDetail; detail: VocIssueDetail; ctx: VocCtx }) {
  const qc = useQueryClient();
  const open = (id: string) => ctx.params.openPanel("reports", { report: id });
  const reportId = item.reportId ?? detail.reportId;
  const report = useMutation({
    mutationFn: () => api.post<VocSpikeReport>("/api/v1/voc/reports", { key: item.key }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["voc"] });
      open(r.id);
    },
    onError: (e) => {
      // 同一条突增同一周已经出过：直接去看那一份
      const existing = e instanceof ApiError && e.problem.code === "voc_report_exists" ? e.problem.extra?.reportId : undefined;
      if (typeof existing === "string") open(existing);
      else toast.error(errorText(e));
    },
  });
  if (item.state !== "confirm" || item.kind !== "spike") return null;
  return reportId ? (
    <Button size="sm" variant="outline" onClick={() => open(reportId)}>
      <FileTextIcon aria-hidden />
      看专题分析
    </Button>
  ) : (
    <Button size="sm" variant="outline" disabled={report.isPending} onClick={() => report.mutate()}>
      {report.isPending ? <Spinner /> : <FileTextIcon aria-hidden />}
      出专题分析
    </Button>
  );
}

/** 事项已经解决、复盘或不处理时，不再给第一步建议 */
const CLOSED: ReadonlyArray<VocItemDetail["status"]> = ["resolved", "reviewed", "dismissed"];

/** 先确认 / 动作：拿到这件事的人第一步做什么（文案见 voc-lib 的 actionText） */
function ActionBox({ action }: { action: { check: string; act: string } }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-(--semantic-radius-md) bg-well p-3 text-sm text-pretty">
      <dt className="font-semibold">先确认</dt>
      <dd>{action.check}</dd>
      <dt className="font-semibold">动作</dt>
      <dd>{action.act}</dd>
    </dl>
  );
}

function IssueBlocks({ detail, row, item, ctx }: { detail: VocIssueDetail; row: VocIssueRow; item: VocItemDetail | null; ctx: VocCtx }) {
  const { params, names, d } = ctx;
  const m = row.measure;
  const weeks = d.weeks.length || 1;
  const low = m.reliability !== "ok";
  const base = evidenceOf(row);
  const parts = (Object.keys(PART_LABEL) as PartKey[]).filter((k) => (detail.breakdowns[k]?.length ?? 0) > 0);
  const [part, setPart] = useState<PartKey | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const tab = part && parts.includes(part) ? part : (parts[0] ?? null);
  const rows = tab ? (detail.breakdowns[tab] ?? []) : [];
  const picked = rows.find((r) => r.key === group) ?? null;
  const narrowed: Evidence | null = base && picked ? { ...base, ...partEvidence(picked.key) } : null;
  const why = detail.why ? whyText(row, detail.why) : null;
  const ho = detail.handoff;
  const hoUp = handoffUp(ho);
  const isProduct = row.key.startsWith("product:");
  // 跟进里的事项按发现时定格的状态给建议（组长范围里这一格可能样本不够、不再算突增）
  const state = item?.state ?? row.state;
  const spikeState = state === "confirm" || state === "observe" ? state : null;
  const action = spikeState && !(item && CLOSED.includes(item.status)) ? actionText({ state: spikeState, column: Boolean(row.spread?.column), product: row.productId !== null, team: item?.team ?? row.team, handoffUp: hoUp }) : null;
  const learn = spikeState === "confirm" && hoUp;
  const productRow = isProduct ? d.products.find((p) => (p.productId ?? VOC_NO_PRODUCT) === row.key.slice(8)) : undefined;
  const byCategory = productRow
    ? Object.entries(productRow.byCategory)
        .filter(([, c]) => c > 0)
        .sort((a, b) => b[1] - a[1])
    : [];
  return (
    <>
      <Block title="数字与算式">
        <Figures
          items={[
            { label: <MetricLabel metric={m.basis === "rate" ? "rate" : "segments"} measure={m} weeks={weeks} />, value: valueText(m), muted: low },
            { label: <MetricLabel metric="base" measure={m} weeks={weeks} />, value: m.base === null ? DASH : baseText(m) },
            { label: <MetricLabel metric="ratio" measure={m} weeks={weeks} />, value: m.ratio === null || low ? DASH : ratioText(m.ratio) },
            m.basis === "rate" ? { label: <MetricLabel metric="segments" measure={m} weeks={weeks}>去重会话</MetricLabel>, value: `${num(m.count)} 段` } : null,
          ]}
        />
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-(--semantic-color-text-secondary) tabular-nums">
          <span className="min-w-0 [overflow-wrap:anywhere]">{formulaText(m, weeks)}</span>
          {low ? <LowTag why={m.note} /> : <span className="text-muted-foreground">{m.reliability === "ok" ? "样本够" : RELIABILITY_TEXT[m.reliability]}</span>}
          {m.reliability === "none" && m.note && <span className="text-muted-foreground">{m.note}</span>}
        </p>
        {why && (
          <p className="rounded-(--semantic-radius-md) bg-well p-3 text-sm text-pretty tabular-nums">
            <span className="font-semibold">为什么判突增　</span>
            {why}
          </p>
        )}
        {(row.spread || detail.peers || ho) && (
          <ul className="flex flex-col gap-1 text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">
            {row.spread && row.productId === null && (
              <li>
                {row.spread.of} 个产品里 {row.spread.up} 个一起升。{row.spread.column ? "整列都升，多半是活动、物流商或平台规则变了，不是哪个产品的问题。" : ""}
              </li>
            )}
            {row.productId !== null && detail.peers && (
              <li>
                同类目其他型号 {detail.peers.rate.toFixed(1)}‰（平时 {detail.peers.base.toFixed(1)}‰），{detail.peers.up ? "也一起升了，可能是共性问题" : "没有一起升，是这个产品自己的问题"}。
              </li>
            )}
            {ho && (
              <li>
                <MetricLabel metric="handoff" detail={{ formula: `本期 ${pctText(ho.now)}${ho.base === null ? "" : `，平时 ${pctText(ho.base)}`}`, sample: `去重会话 ${num(m.count)} 段` }} /> {pctText(ho.now)}
                {ho.base === null ? "" : `，平时 ${pctText(ho.base)}`}
                {hoUp ? `，高出 ${VOC_HANDOFF_UP_PP} 个百分点以上：AI 答不上来。` : "。"}
              </li>
            )}
          </ul>
        )}
        {action && <ActionBox action={action} />}
      </Block>
      {row.trend.length > 1 && (
        <Block title={`趋势（近 ${row.trend.length} 周）`}>
          <DetailTrend name={row.name} trend={row.trend} basis={m.basis} annotations={detail.annotations} productId={row.productId && row.productId !== VOC_NO_PRODUCT ? row.productId : undefined} market={params.filters.market} />
        </Block>
      )}
      {byCategory.length > 0 && (
        <Block title="问题构成">
          <Bars
            rows={byCategory.map(([id, count]) => ({ key: `cell:${id}:${row.key.slice(8)}`, name: names.category(id), now: count, base: null }))}
            label="这个产品的问题构成"
            onPick={(key) => params.openDetail(key)}
          />
        </Block>
      )}
      {tab && (
        <Block
          title="拆开看"
          aside={
            parts.length > 1 && (
              <ToggleGroup type="single" size="sm" variant="segment" aria-label="按什么拆" value={tab} onValueChange={(v) => {
                  if (!v) return;
                  setPart(v as PartKey);
                  setGroup(null);
                }}>
                {parts.map((k) => (
                  <ToggleGroupItem key={k} value={k} className={SEGMENT_ITEM}>
                    {PART_LABEL[k]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )
          }
        >
          <Bars rows={rows} label={`按${PART_LABEL[tab]}拆开`} picked={group} onPick={base ? (key) => setGroup(group === key ? null : key) : undefined} />
          <p className="type-note">条是本期的段数，竖线是平时同样长一段的段数。{base && "点一行，下面的原话只留这一组。"}</p>
          {tab === "sub" && ctx.isAdmin && row.categoryId && row.key.startsWith("cat:") && <SubEditor categoryId={row.categoryId} ctx={ctx} />}
        </Block>
      )}
      {!parts.includes("sub") && ctx.isAdmin && row.categoryId && row.key.startsWith("cat:") && (
        <Block title="二级类别">
          <p className="text-sm text-pretty text-muted-foreground">这类问题还没分二级，统计里整类算在一起。加了二级，之后提取的会话会按二级归。</p>
          <SubEditor categoryId={row.categoryId} ctx={ctx} />
        </Block>
      )}
      {isProduct && row.key !== `product:${VOC_NO_PRODUCT}` && <ProductFacets productId={row.key.slice(8)} ctx={ctx} />}
      {detail.impact && <ImpactBlock impact={detail.impact} />}
      {base && (
        <Block title={picked ? `买家原话：${picked.name}` : "买家原话"}>
          {narrowed ? <NarrowedQuotes e={narrowed} learn={learn} ctx={ctx} /> : <QuoteList quotes={detail.quotes} e={base} count={m.count} learn={learn} ctx={ctx} />}
          {row.state === "confirm" && row.categoryId && (
            <div>
              <Button asChild size="sm" variant="ghost">
                <a href={`/knowledge?tab=qa&q=${encodeURIComponent(names.category(row.categoryId))}`} target="_blank" rel="noopener">
                  <BookOpenIcon aria-hidden />
                  去问答库核对相关问答
                </a>
              </Button>
            </div>
          )}
        </Block>
      )}
    </>
  );
}

/** 管理员就地维护这一类的二级（清单取自 API-VOC-020 的 catalog） */
function SubEditor({ categoryId, ctx }: { categoryId: string; ctx: VocCtx }) {
  const facets = useFacets(ctx.params.period);
  if (!facets.data) return null;
  return <SubcategoryEditor categoryId={categoryId} items={facets.data.catalog.subcategories.filter((x) => x.categoryId === categoryId)} />;
}

/** 横向排行条：同一基线，单色；竖线是平时。数写在右边，条只看谁多 */
function Bars({ rows, label, picked, onPick }: { rows: Array<{ key: string; name: string; now: number; base: number | null }>; label: string; picked?: string | null; onPick?: (key: string) => void }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.now, r.base ?? 0)));
  const hasBase = rows.some((r) => r.base !== null);
  return (
    <ul aria-label={label} className="flex flex-col">
      {rows.map((r) => {
        const body = (
          <>
            <span className="min-w-0 truncate text-sm" title={r.name}>
              {r.name}
            </span>
            <span className="relative block h-2.5" role="img" aria-label={`本期 ${num(r.now)} 段${r.base === null ? "" : `，平时 ${num(r.base)} 段`}`}>
              <span className="absolute inset-y-0 left-0 rounded-r-sm bg-(--viz-1)" style={{ width: `${(r.now / max) * 100}%`, minWidth: r.now > 0 ? 2 : 0 }} />
              {r.base !== null && <span className="absolute -inset-y-1 w-0.5 bg-foreground/55" style={{ left: `calc(${(r.base / max) * 100}% - 1px)` }} />}
            </span>
            <span className="text-end text-sm font-medium tabular-nums">{num(r.now)} 段</span>
            {hasBase && <span className="text-end text-xs text-muted-foreground tabular-nums">{r.base === null ? "" : `平时 ${num(r.base)}`}</span>}
          </>
        );
        const grid = cn("grid w-full items-center gap-x-3 rounded-md px-2 py-1.5 text-left", hasBase ? "grid-cols-[minmax(0,9rem)_minmax(3rem,1fr)_3.5rem_4.5rem]" : "grid-cols-[minmax(0,9rem)_minmax(3rem,1fr)_3.5rem]");
        return (
          <li key={r.key} className="-mx-2">
            {onPick ? (
              <button type="button" aria-pressed={picked === undefined ? undefined : picked === r.key} className={cn(grid, "state-layer focus-ring aria-pressed:bg-(--semantic-color-surface-selected)")} onClick={() => onPick(r.key)}>
                {body}
              </button>
            ) : (
              <div className={grid}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** 原话列表的入口按钮：转人工也升了的确认突增，引导组长从原话里挑消息提交会话学习 */
function AllQuotes({ e, count, learn, ctx }: { e: Evidence; count: number; learn: boolean; ctx: VocCtx }) {
  return (
    <div>
      <Button size="sm" variant="outline" onClick={() => ctx.params.openEvidence(e)}>
        <QuoteIcon aria-hidden />
        {learn ? `从 ${num(count)} 段里挑原话提交学习` : `看全部 ${num(count)} 段`}
      </Button>
    </div>
  );
}

function QuoteList({ quotes, e, count, learn, ctx }: { quotes: VocIssueDetail["quotes"]; e: Evidence; count: number; learn: boolean; ctx: VocCtx }) {
  const { params, names } = ctx;
  if (quotes.length === 0) return <p className="text-sm text-muted-foreground">这段时间没有可引用的原话。</p>;
  return (
    <>
      <ul className="flex flex-col gap-1">
        {quotes.map((quote) => (
          <li key={quote.segmentId}>
            <button type="button" className="state-layer focus-ring -mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-2 text-left" aria-label={`看这一段对话：${quote.translation ?? quote.text}`} onClick={() => params.openSegmentIn(e, quote.segmentId)}>
              <QuoteBlock quote={quote} names={names} />
            </button>
          </li>
        ))}
      </ul>
      <AllQuotes e={e} count={count} learn={learn} ctx={ctx} />
    </>
  );
}

/** 拆开看里点了一组：原话换成这一组的前几段（和原话列表同一个接口，段数对得上） */
function NarrowedQuotes({ e, learn, ctx }: { e: Evidence; learn: boolean; ctx: VocCtx }) {
  const { params, names } = ctx;
  const list = useSegments(params.period, e);
  const first = list.data?.pages[0];
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!first) return <LoadingRows rows={3} />;
  const items = first.items.filter((it) => !it.flag).slice(0, 6);
  if (items.length === 0) return <p className="text-sm text-muted-foreground">这一组这段时间没有可引用的原话。</p>;
  return (
    <>
      <ul className="flex flex-col gap-1">
        {items.map((it) => (
          <li key={it.segmentId}>
            <button type="button" className="state-layer focus-ring -mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-2 text-left" onClick={() => params.openSegmentIn(e, it.segmentId)}>
              <QuoteBlock
                names={names}
                quote={{ segmentId: it.segmentId, messageId: it.buyerQuote?.messageId ?? null, text: it.buyerQuote?.text ?? it.summary ?? "（没有一句话总结）", translation: it.buyerQuote?.translation ?? null, platform: it.platform, market: it.market, shopName: it.shopName, day: inTz(it.startedAt, ctx.tz, "yyyy-MM-dd") }}
              />
            </button>
          </li>
        ))}
      </ul>
      <AllQuotes e={e} count={first.counted ?? first.total} learn={learn} ctx={ctx} />
    </>
  );
}

function ImpactBlock({ impact: p }: { impact: VocImpact }) {
  const low = p.reliability !== "ok";
  return (
    <Block title="影响" aside={low && <LowTag why="对上订单的会话不到 60%，或涉及订单不到 5 单" />}>
      <Figures
        items={[
          { label: <MetricLabel metric="orders" />, value: `${num(p.orders)} 单`, muted: low },
          { label: <MetricLabel metric="amount" />, value: <Money value={p.amount} />, muted: low },
          { label: <MetricLabel metric="afterSales" />, value: `${num(p.afterSales)} 单`, muted: low },
          { label: <MetricLabel metric="intent" />, value: `${num(p.refundIntent)} 段` },
        ]}
      />
      <ul className="flex flex-col gap-1 text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">
        {p.afterSales > 0 && (
          <li>
            售后单里退货退款 {num(p.returns)} 单、取消 {num(p.cancels)} 单，合计 <Money value={p.afterSalesAmount} />
            {p.excess ? `；比平时${p.excess.afterSales >= 0 ? "多" : "少"} ${num(Math.abs(p.excess.afterSales))} 单` : p.baseAfterSalesPerWeek === null ? "；还没有可比的 4 周" : ""}。
          </li>
        )}
        <li>涉及金额是这些会话对应订单的成交额，不等于损失。</li>
        <li>
          {num(p.segments)} 段里 {num(p.withOrder)} 段<MetricLabel metric="match">对上了订单</MetricLabel>（{pctText(p.matchRate)}）。
        </li>
        {p.maturing && <li>这段时间刚过去不到 14 天，售后单还会继续增加。</li>}
        <li className="text-muted-foreground">金额按 {p.fxAsOf} 的参考汇率折成人民币，是估算。</li>
      </ul>
      {p.skus.length > 0 && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead numeric>涉及订单</TableHead>
                <TableHead numeric>涉及金额</TableHead>
                <TableHead numeric>售后单</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.skus.map((s) => (
                <TableRow key={`${s.sellerSku}${s.name}`}>
                  <TableCell className="max-w-56">
                    <span className="block truncate" title={s.name}>
                      {s.name}
                    </span>
                    {s.sellerSku && <span className="block truncate text-xs text-muted-foreground">{s.sellerSku}</span>}
                  </TableCell>
                  <TableCell numeric>{num(s.orders)}</TableCell>
                  <TableCell numeric>
                    <Money value={s.amount} />
                  </TableCell>
                  <TableCell numeric>{num(s.afterSales)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
}
