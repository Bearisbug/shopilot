"use client";

// 产品页（PAGE-VOC，API-VOC-040 page=product、API-VOC-041）：改进清单、问题是怎么来的、功能口碑、买家还想要什么、输给竞品哪几项、上次改的有没有用、这段时间的突增、各产品的问题。
import { useMemo, useState } from "react";
import { TagList } from "@/components/common/overflow-list";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_SPIKE } from "@/contracts/voc";
import { VOC_PAGE_TITLE, VOC_WORK_LABEL, type VocDiagnosis, type VocProductPage, type VocReleaseEffect, type VocTone, type VocWorkRow, type VocWorkType } from "@/contracts/voc-pages";
import type { VocIssueList } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { LensFeature } from "./lens-feature";
import { COL, ROW_LINK, lensPending, rowClick } from "./lens-parts";
import { LensProduct } from "./lens-product";
import { Block, Findings, FollowButton, Key, None, PageIntro, ToneTag, jump, prevText, useScrollToBlock } from "./page-parts";
import { RivalCompare, losing } from "./rival-compare";
import type { VocCtx } from "./voc-ctx";
import { useDiagnosis, useIssues, usePageData } from "./voc-data";
import { DASH, pctText, ratioText, valueText } from "./voc-fmt";
import { NameButton, PanelSkeleton } from "./voc-parts";
import { LowTag, Money, StateTag } from "./voc-tags";

const WORK_TONE: Record<VocWorkType, VocTone | "neutral"> = { fix: "bad", tell: "warn", build: "neutral" };
const KINDS = ["all", "fix", "tell", "build"] as const;
type Kind = (typeof KINDS)[number];

export function ProductPage({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const q = usePageData("product", params.query);
  useScrollToBlock(ctx);
  const verdicts = useMemo(() => new Map(q.data?.features.flatMap((f) => (f.key ? [[f.key, f.verdict] as const] : [])) ?? []), [q.data]);
  const pending = lensPending(q, 6);
  if (pending) return pending;
  const p = q.data as VocProductPage;
  const fixes = p.work.filter((w) => w.type === "fix");
  const lost = losing(p.rivals);
  return (
    <div className="grid min-w-0 gap-section">
      <PageIntro
        title={VOC_PAGE_TITLE.product}
        team="给产品团队"
        facts={`${num(p.segments)} 段问题会话；${prevText(p.period)}`}
        note="样本是来问客服的买家，用得满意的很少来聊。提得多不等于用得多，要不要修以按发货量算的问题率为准。"
        asks={[
          { q: "先改哪几件", at: "p-work" },
          ...(fixes.length ? [{ q: "问题是怎么来的", at: "p-diag" as const }] : []),
          { q: "每个功能口碑怎样", at: "p-feature" },
          { q: "买家还想要什么", at: "p-need" },
          { q: "输给竞品哪几项", at: "p-rival" },
          { q: "上次改的有没有用", at: "p-release" },
        ]}
      />
      <Findings page={p} ctx={ctx} />
      <Work rows={p.work} ctx={ctx} />
      {fixes.length > 0 && <Diagnosis rows={fixes} ctx={ctx} />}
      <div id="p-feature" className="flex min-w-0 scroll-mt-4 flex-col gap-item">
        <LensFeature ctx={ctx} part="feature" verdicts={verdicts} />
      </div>
      <div id="p-need" className="min-w-0 scroll-mt-4">
        <LensFeature ctx={ctx} part="need" />
      </div>
      <Block id="p-rival" title="输给竞品哪几项" description="买家点名比较时，觉得对方更好的项。这里只列要靠产品去补的，怎么对外说在市场页。">
        {lost.length === 0 ? <p className="text-sm text-muted-foreground">这段时间没有买家觉得对方更好的项。</p> : <RivalCompare rows={lost} ctx={ctx} />}
      </Block>
      <Releases rows={p.releases} />
      <Spikes ctx={ctx} />
      <div id="p-list" className="flex min-w-0 scroll-mt-4 flex-col gap-item">
        <h2 className="type-section-title">各产品的问题</h2>
        <LensProduct ctx={ctx} />
      </div>
    </div>
  );
}

function Work({ rows, ctx }: { rows: VocWorkRow[]; ctx: VocCtx }) {
  const { params, names } = ctx;
  const [kind, setKind] = useState<Kind>("all");
  const shown = rows.filter((w) => kind === "all" || w.type === kind);
  const canDiagnose = (w: VocWorkRow) => w.type === "fix";
  return (
    <Block
      id="p-work"
      table
      title="先改哪几件"
      description="故障、需求和没说清的事放在一起，按金额从大到小排，样本少的排在后面。"
      hint="要修的写涉及订单里已经有售后的金额。说清楚、新功能写的是问了没买的：满 7 天还没下单的售前会话 × 售前平均下单率 × 平均每单成交额，是估算。「说清楚」是买家在问、改商品页或说明书就行的，不用排研发。"
      aside={
        rows.length > 0 && (
          <ToggleGroup type="single" variant="segment" size="sm" value={kind} onValueChange={(v) => v && setKind(v as Kind)} aria-label="看哪一类">
            {KINDS.map((k) => (
              <ToggleGroupItem key={k} value={k} className="px-3 pointer-coarse:min-h-11">
                {k === "all" ? "全部" : VOC_WORK_LABEL[k]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )
      }
    >
      {shown.length === 0 ? (
        <None>{rows.length === 0 ? "这段时间没有够 3 段的事。" : `这段时间没有「${VOC_WORK_LABEL[kind as VocWorkType]}」的事。`}</None>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>要改的事</TableHead>
              <TableHead className={COL[2]}>类型</TableHead>
              <TableHead numeric>会话</TableHead>
              <TableHead numeric className={COL[4]}>上一段</TableHead>
              <TableHead numeric className={COL[3]}>金额</TableHead>
              <TableHead className={cn("w-1/4", COL[5])}>为什么</TableHead>
              <TableHead className="w-0">
                <span className="sr-only">操作</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((w) => (
              <TableRow key={w.key} className={ROW_LINK} onClick={rowClick(() => params.openDetail(w.key))}>
                <TableCell className="max-w-72 min-w-32 whitespace-normal">
                  <NameButton text={w.name} label={`看「${w.name}」的详情`} onClick={() => params.openDetail(w.key)} />
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span className="@lg:hidden">{VOC_WORK_LABEL[w.type]}</span>
                    {w.productIds.length > 0 && !w.key.startsWith("feature:") && <TagList items={w.productIds.map((id) => names.product(id))} max={2} />}
                  </span>
                </TableCell>
                <TableCell className={COL[2]}>
                  <ToneTag tone={WORK_TONE[w.type]}>{VOC_WORK_LABEL[w.type]}</ToneTag>
                </TableCell>
                <TableCell numeric className={w.small ? "text-muted-foreground" : undefined}>
                  {num(w.count)}
                  {w.small ? <LowTag why="段数太少，先不下结论" className="block" /> : w.rising && <span className="block text-xs text-(--console-text-warning)">在涨</span>}
                </TableCell>
                <TableCell numeric className={cn("text-muted-foreground", COL[4])}>
                  {w.prev === null ? DASH : num(w.prev)}
                </TableCell>
                <TableCell numeric className={cn("whitespace-normal", COL[3])}>
                  {w.amount && w.amount.cny > 0 ? <Money value={w.amount} /> : <span className="text-muted-foreground">{DASH}</span>}
                  {w.orders !== null && w.orders > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {num(w.orders)} 单里 {num(w.afterSales ?? 0)} 单售后
                    </span>
                  )}
                  {w.type !== "fix" && w.amount && w.amount.cny > 0 && <span className="block text-xs text-muted-foreground">没成交的估算</span>}
                </TableCell>
                <TableCell className={cn("text-[13px] leading-5 text-pretty whitespace-normal text-(--semantic-color-text-secondary)", COL[5])}>{w.note}</TableCell>
                <TableCell className="text-right">
                  <span className="flex flex-col items-end">
                    <FollowButton itemKey={w.key} item={w.item} name={w.name} ctx={ctx} />
                    {canDiagnose(w) && (
                      <button
                        type="button"
                        className="focus-ring rounded-sm px-3 text-xs text-(--semantic-color-text-link) @max-lg:hidden pointer-coarse:min-h-11"
                        aria-label={`看「${w.name}」是怎么来的`}
                        onClick={() => {
                          params.setPick(w.key);
                          requestAnimationFrame(() => jump("p-diag"));
                        }}
                      >
                        看原因
                      </button>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Block>
  );
}

const CODE_TONE: Record<VocDiagnosis["verdict"]["code"], VocTone | "neutral"> = { batch: "bad", unbox: "warn", wear: "warn", none: "neutral", small: "neutral" };
/** 切换里最多列几个问题 */
const DIAG_SHOWN = 6;

/** 问题是怎么来的：发货后第几天来问、哪几周发出的货特别多，合起来说像哪一种 */
function Diagnosis({ rows, ctx }: { rows: VocWorkRow[]; ctx: VocCtx }) {
  const { params } = ctx;
  const current = rows.find((r) => r.key === params.pick) ?? rows[0];
  const shown = rows.slice(0, DIAG_SHOWN).some((r) => r.key === current.key) ? rows.slice(0, DIAG_SHOWN) : [...rows.slice(0, DIAG_SHOWN - 1), current];
  const q = useDiagnosis(params.query, current.key);
  const x = q.data?.key === current.key ? q.data : null;
  return (
    <Block id="p-diag" title="问题是怎么来的" description="发货后多久来问，分得出是一到手就遇到还是用着用着出现；按发货那周看，分得出是不是某一批货；看出现的条件，知道先复现什么。" hint="平台没有给签收时间，所以从发货那天算起。每一批数发货 14 天内来问的，同一订单只算一次；没满 14 天的批次还会涨，不拿来比。出现条件只算买家自己说出来的系统、固件和连接方式，一段可以说几样。">
      {shown.length > 1 && (
        <ToggleGroup type="single" variant="outline" size="sm" value={current.key} onValueChange={(v) => v && params.setPick(v)} aria-label="看哪个问题" className="mb-group flex-wrap justify-start">
          {shown.map((r) => (
            <ToggleGroupItem key={r.key} value={r.key} className="h-auto min-h-8 flex-none px-3 whitespace-normal pointer-coarse:min-h-11">
              {r.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {!x ? (
        (lensPending({ ...q, data: null }, 3) ?? <PanelSkeleton rows={3} />)
      ) : (
        <>
          <div className="mb-group grid gap-1 rounded-(--semantic-radius-md) bg-well p-4">
            <p className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {x.verdict.title}
              <ToneTag tone={CODE_TONE[x.verdict.code]}>
                {num(x.known)} / {num(x.count)} 段对得上发货时间
              </ToneTag>
            </p>
            <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">{x.verdict.text}</p>
          </div>
          <div className="grid gap-section @3xl:grid-cols-2 @5xl:grid-cols-3">
            <section aria-label="发货后第几天来问" className="grid content-start gap-3">
              <h3 className="text-sm font-semibold">发货后第几天来问</h3>
              {x.known === 0 ? <p className="text-sm text-muted-foreground">这些会话都对不上发货时间。</p> : <PairBars rows={x.days} />}
            </section>
            <section aria-label="哪几周发出的货" className="grid content-start gap-3">
              <h3 className="text-sm font-semibold">哪几周发出的货</h3>
              <Cohorts rows={x.cohorts} />
            </section>
            <section aria-label="什么条件下出现" className="grid content-start gap-3">
              <h3 className="text-sm font-semibold">什么条件下出现</h3>
              <Conditions c={x.conditions} total={x.count} />
            </section>
          </div>
        </>
      )}
    </Block>
  );
}

/** 说了条件的不到这么多段时不画占比 */
const CONDITION_MIN = 10;

/** 买家说自己用什么系统、固件、怎么连的：各占说了条件的会话多少 */
function Conditions({ c, total }: { c: VocDiagnosis["conditions"]; total: number }) {
  if (c.detailed === 0) return <p className="text-sm text-pretty text-muted-foreground">这些会话是早先提取的，还没有这项数据，重新提取后会显示。</p>;
  if (c.known < CONDITION_MIN)
    return (
      <p className="text-sm text-pretty text-muted-foreground tabular-nums">
        {num(total)} 段里只有 {num(c.known)} 段说了系统、固件或怎么连的，满 {CONDITION_MIN} 段再看集中在哪。
      </p>
    );
  return (
    <>
      <p className="text-xs text-pretty text-muted-foreground tabular-nums">占说了条件的 {num(c.known)} 段；没说的不算</p>
      <PairBars rows={c.rows.map((r) => ({ ...r, label: r.name }))} />
    </>
  );
}

/** 每行两条：这段时间的占比和平时的占比 */
function PairBars({ rows: days }: { rows: VocDiagnosis["days"] }) {
  const max = Math.max(0.01, ...days.flatMap((d) => [d.share, d.usual ?? 0]));
  const usual = days.some((d) => d.usual !== null);
  return (
    <>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <Key className="bg-(--viz-1)">这段时间</Key>
        {usual ? <Key className="bg-muted-foreground/40">平时</Key> : <span>平时的会话不够，没有画</span>}
      </p>
      <ul className="grid gap-3">
        {days.map((d) => (
          <li key={d.label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-x-3 text-sm">
            <span className={usual ? "row-span-2" : undefined}>{d.label}</span>
            <span aria-hidden className="h-2 min-w-0.5 rounded-full bg-(--viz-1)" style={{ width: `${(d.share / max) * 100}%` }} />
            <span className="text-right tabular-nums">
              {pctText(d.share)}
              <span className="ms-1.5 text-xs text-muted-foreground">{num(d.now)} 段</span>
            </span>
            {usual && (
              <>
                <span aria-hidden className="h-1.5 min-w-0.5 rounded-full bg-muted-foreground/40" style={{ width: `${((d.usual ?? 0) / max) * 100}%` }} />
                <span className="text-right text-xs text-muted-foreground tabular-nums">平时 {pctText(d.usual ?? 0)}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Cohorts({ rows }: { rows: VocDiagnosis["cohorts"] }) {
  const byRate = rows.some((c) => c.rate !== null);
  const value = (c: VocDiagnosis["cohorts"][number]) => (byRate ? c.rate : c.count);
  const max = Math.max(0.1, ...rows.map((c) => value(c) ?? 0));
  if (rows.every((c) => c.count === 0)) return <p className="text-sm text-muted-foreground">近 8 周发出的货里，没有 14 天内来问这件事的。</p>;
  return (
    <>
      <p className="text-xs text-pretty text-muted-foreground">{byRate ? "每千单发货里 14 天内来问的段数" : "发货不够算每千单，画的是段数"}，横轴是发货那周；浅色的还没满 14 天</p>
      <ol className="flex h-36 items-end gap-1.5">
        {rows.map((c) => {
          const v = value(c);
          return (
            <li key={c.week} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-xs tabular-nums" title={`${c.week} 那周发 ${num(c.shipped)} 单，${num(c.count)} 段来问${c.pending ? "，还没满 14 天" : ""}`}>
              <span>{v === null ? DASH : byRate ? v.toFixed(1) : num(v)}</span>
              <span aria-hidden className={cn("w-full rounded-t-sm", c.pending ? "bg-(--viz-1)/30" : "bg-(--viz-1)")} style={{ height: `${((v ?? 0) / max) * 5.5}rem` }} />
              <span className="whitespace-nowrap text-muted-foreground max-sm:text-[10px]">{c.week.slice(5)}</span>
            </li>
          );
        })}
      </ol>
    </>
  );
}

const RESULT: Record<VocReleaseEffect["result"], { tone: VocTone | "neutral"; text: (r: VocReleaseEffect) => string }> = {
  better: { tone: "good", text: (r) => (r.before ? `少了 ${pctText(1 - (r.after ?? 0) / r.before)}` : "有用") },
  same: { tone: "warn", text: () => "没有明显变化" },
  worse: { tone: "bad", text: (r) => (r.before ? `多了 ${pctText((r.after ?? 0) / r.before - 1)}` : "更多了") },
  wait: { tone: "neutral", text: () => "还没满 2 周" },
  small: { tone: "neutral", text: () => "样本少，不下结论" },
};

function Releases({ rows }: { rows: VocReleaseEffect[] }) {
  const show = (v: number | null, r: VocReleaseEffect) => (v === null ? DASH : r.basis === "rate" ? `${v.toFixed(1)}‰` : `每周 ${v} 段`);
  return (
    <Block id="p-release" table title="上次改的有没有用" description="在问题详情的趋势图上标过发版或改动的，自动拿那天前后各 4 周交给产品团队的问题比；没有好转的回到改进清单重新找原因。">
      {rows.length === 0 ? (
        <None>近 8 周没有标过带产品的改动。在一个产品的问题详情里，点趋势图上的「加标注」，写上改了什么、哪天改的，满 2 周就会在这里出结果。</None>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>改了什么</TableHead>
              <TableHead numeric>改之前</TableHead>
              <TableHead numeric>改之后</TableHead>
              <TableHead>结果</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-normal [overflow-wrap:anywhere]">
                  {r.label}
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {r.productName}，{r.day}
                  </span>
                </TableCell>
                <TableCell numeric className="text-muted-foreground">
                  {show(r.before, r)}
                </TableCell>
                <TableCell numeric>{show(r.after, r)}</TableCell>
                <TableCell className="whitespace-normal">
                  <ToneTag tone={RESULT[r.result].tone}>{RESULT[r.result].text(r)}</ToneTag>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Block>
  );
}

/** 交给产品团队的突增：和售后页同一套判法，只列达到突增线或持续偏高的 */
function Spikes({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const q = useIssues({ ...params.query, team: "product" }, "category");
  const pending = lensPending(q, 3);
  const list = q.data as VocIssueList | undefined;
  const rows = (list?.rows ?? []).flatMap((r) => (r.state ? [{ key: r.key, name: r.name, state: r.state, note: `${valueText(r.measure)}${r.measure.ratio === null ? "" : `，平时的 ${ratioText(r.measure.ratio)}`}，${num(r.measure.count)} 段` }] : (r.inner ?? []).map((x) => ({ key: x.key, name: x.name, state: x.state, note: `在「${r.name}」里面` }))));
  return (
    <Block id="p-spike" title="产品问题预警" description={`交给产品团队的类别里达到平时 ${VOC_SPIKE.multiple} 倍的，判法和售后页一样。「确认突增」每周一推给能看买家之声的成员。`}>
      {pending ?? (rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有要交给产品团队的突增。</p>
      ) : (
        <ul className="divide-y divide-line-faint">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <StateTag state={r.state} />
              <NameButton text={r.name} label={`看「${r.name}」的详情`} onClick={() => params.openDetail(r.key)} />
              <span className="text-sm text-muted-foreground tabular-nums">{r.note}</span>
            </li>
          ))}
        </ul>
      ))}
    </Block>
  );
}
