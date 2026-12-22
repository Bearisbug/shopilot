"use client";

// 周简报的正文（voc2 方案 §7.1）：页面和分享网页共用，只照事实包和成文渲染，不取数。
// BriefText 是结论一句加要点几条，要点末尾的引用编号按第一次出现的顺序从 1 编；站内编号可点（去对应的事项或那组原话），分享网页上是纯文字，下面列出各编号指什么。
// BriefDocument 是分享网页上的整份：结论、最该处理的几件事、四个关键数、变化最大的、新冒出来的、买家想要的与抱怨在涨的与售前卡在哪、口径。
// 分享版不放任何站内链接和按钮；原话是服务端遮蔽后的。
import { Badge } from "@/components/ui/badge";
import { VOC_TEAM_LABEL, type VocTeam } from "@/contracts/voc";
import type { VocBriefFacts, VocBriefText, VocFactRef, VocMover } from "@/contracts/voc-ai";
import { VOC_METRICS, type VocMetricKey } from "@/contracts/voc-metrics";
import { VOC_ITEM_STATUS_LABEL, type VocItem, type VocMeasure, type VocMoney, type VocQuoteRef } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";

const num = (n: number) => n.toLocaleString("zh-CN");
const DASH = "—";
const rate = (v: number) => `${v.toFixed(1)}‰`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** 按口径写一个值：问题率写 ‰，按段数判的写「N 段」 */
const byBasis = (v: number | null, basis: VocMeasure["basis"]) => (v === null ? DASH : basis === "rate" ? rate(v) : basis === "pct" ? `${v}%` : `${num(Math.round(v * 10) / 10)} 段`);
/** 折成人民币的估算；参考汇率表里没有的币种单列原币 */
function money(m: VocMoney): string {
  const rest = m.unconverted.map((c) => `${c} ${num(Math.round(m.byCurrency[c] ?? 0))}`);
  if (m.cny === 0 && rest.length === 0) return "¥0";
  return [m.cny > 0 || rest.length === 0 ? `约 ¥${num(m.cny)}` : null, ...rest].filter(Boolean).join(" + ");
}
/** 比平时多或少百分之几 */
function delta(ratio: number | null): string | null {
  if (ratio === null) return null;
  const p = Math.round((ratio - 1) * 100);
  return p === 0 ? "和平时持平" : `比平时 ${p > 0 ? "+" : "−"}${Math.abs(p)}%`;
}
const PLATFORM = { shopee: "Shopee", tiktok: "TikTok" } as const;
const STATE_LABEL: Record<NonNullable<VocItem["state"]>, string> = { confirm: "确认突增", observe: "观察中", high: "持续偏高", chance: "机会" };
const WARN = "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)";
/** 团队版的叫法；契约里给的是团队的键，认不出时原样显示 */
const TEAM_VERSION: Record<VocTeam, string> = { product: "产品团队版", market: "市场团队版", ops: "运营团队版", cs: "客服团队版" };
export const briefTeamVersion = (team: string) => TEAM_VERSION[team as VocTeam] ?? `${team}版`;
const teamName = (team: VocTeam, contact: string | null) => `${VOC_TEAM_LABEL[team]}${contact ? `（${contact}）` : ""}`;

/** 结论脚注：AI 写的和按规则拼的分开说 */
export const briefSourceText = (source: VocBriefText["source"]) => (source === "ai" ? "AI 根据下面的数字写成，数字以表为准" : "按规则生成");

/** 要点里出现过的引用，按第一次出现的顺序；编号就是它在这里的位置加 1 */
export function briefRefOrder(text: VocBriefText): string[] {
  const order: string[] = [];
  for (const p of text.points) for (const id of p.refs) if (!order.includes(id)) order.push(id);
  return order;
}

/**
 * 结论一句加要点几条，要点末尾带引用编号；onRef 给了，编号是可点的按钮（站内），没给是纯文本（分享网页）。
 * asOf 是生成时刻：周简报的数字定格在那一刻，和页头现算的会话数可能差几段，脚注里说明
 */
export function BriefText({ text, refs, onRef, asOf }: { text: VocBriefText; refs: VocFactRef[]; onRef?: (ref: VocFactRef) => void; asOf?: string }) {
  const order = briefRefOrder(text);
  const byId = new Map(refs.map((r) => [r.id, r]));
  // 事实包里查不到的引用不显示编号，其余编号不变
  const known = order.filter((id) => byId.has(id));
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <p className="text-lg leading-snug font-semibold tracking-tight text-pretty [overflow-wrap:anywhere] sm:text-xl">{text.headline}</p>
      {text.points.length > 0 && (
        <ul className="grid grid-cols-1 gap-x-10 gap-y-1.5 @4xl:grid-cols-2">
          {text.points.map((p, i) => (
            <li key={i} className="relative pl-4 text-sm leading-relaxed text-pretty [overflow-wrap:anywhere] before:absolute before:top-[0.6em] before:left-1 before:size-1 before:rounded-full before:bg-(--semantic-color-text-secondary)">
              {p.text}
              {p.refs
                .filter((id) => byId.has(id))
                .map((id) => {
                  const n = order.indexOf(id) + 1;
                  const ref = byId.get(id) as VocFactRef;
                  return onRef ? (
                    <button
                      key={id}
                      type="button"
                      aria-label={`依据 ${n}：${ref.label}`}
                      title={ref.label}
                      onClick={() => onRef(ref)}
                      className="focus-ring ms-1 inline-flex h-5 min-w-5 items-center justify-center rounded-sm bg-well px-1 align-[1px] text-xs font-medium text-(--semantic-color-text-link) tabular-nums hover:bg-accent"
                    >
                      {n}
                    </button>
                  ) : (
                    <sup key={id} className="ms-0.5 text-[11px] text-muted-foreground tabular-nums">
                      [{n}]
                    </sup>
                  );
                })}
            </li>
          ))}
        </ul>
      )}
      {!onRef && known.length > 0 && (
        <p className="text-xs leading-5 text-pretty text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          依据：
          {known.map((id, i) => (
            <span key={id}>
              {i > 0 && "；"}[{order.indexOf(id) + 1}] {byId.get(id)?.label}
            </span>
          ))}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {briefSourceText(text.source)}
        {asOf && `；生成于 ${asOf}，之后新增的会话不算在内`}
      </p>
    </div>
  );
}

/** 面板是外层网格的子项：min-w-0 让里面的表撑不宽这一列 */
const PANEL = "min-w-0 rounded-(--semantic-radius-lg) bg-card p-4 shadow-(--aui-shadow-card) md:p-5 print:break-inside-avoid print:bg-transparent print:p-0 print:shadow-none";

function Block({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={PANEL}>
      <h2 className="text-base font-semibold">{title}</h2>
      {note && <p className="mt-1 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function StateBadge({ state }: { state: NonNullable<VocItem["state"]> }) {
  return (
    <Badge variant={state === "confirm" ? "destructive" : state === "chance" ? "secondary" : undefined} className={cn("print:[print-color-adjust:exact]", (state === "observe" || state === "high") && WARN)}>
      {STATE_LABEL[state]}
    </Badge>
  );
}

function Quote({ q }: { q: VocQuoteRef }) {
  return (
    <figure className="grid gap-1">
      <blockquote className="border-l-2 border-(--semantic-color-dashboard-pink-solid) pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
        <p>{q.text}</p>
        {q.translation && q.translation !== q.text && <p className="mt-1 text-muted-foreground">{q.translation}</p>}
      </blockquote>
      <figcaption className="pl-3.5 text-xs text-muted-foreground tabular-nums">
        {PLATFORM[q.platform]} · {q.market} · {q.day.slice(5)}
      </figcaption>
    </figure>
  );
}

/** 一件事：排名、判定、交给谁、状态、标题、数字、提示、影响、一句原话 */
function ItemCard({ top }: { top: VocBriefFacts["top"][number] }) {
  const { item } = top;
  const m = item.latest;
  const quote = top.quotes[0] ?? item.quote;
  const impact = item.impact && item.impact.reliability !== "none" ? item.impact : null;
  return (
    <li className="flex min-w-0 flex-col gap-2.5 rounded-(--semantic-radius-md) bg-muted p-3 print:break-inside-avoid print:border print:border-border print:bg-transparent">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="flex size-5 items-center justify-center rounded-full bg-card text-xs font-semibold text-foreground tabular-nums">{top.rank}</span>
        {item.state && <StateBadge state={item.state} />}
        <span>交给 {teamName(item.team, item.contact)}</span>
        <span>{VOC_ITEM_STATUS_LABEL[item.status]}</span>
      </p>
      <h3 className="text-sm leading-snug font-semibold [overflow-wrap:anywhere]">{item.title}</h3>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm tabular-nums">
        <span className="text-lg leading-tight font-semibold">{byBasis(m.value, m.basis)}</span>
        {m.base !== null && <span className="text-muted-foreground">平时 {byBasis(m.base, m.basis)}</span>}
        {m.ratio !== null && <span>{m.ratio.toFixed(1)} 倍</span>}
        {m.basis === "rate" && <span className="text-muted-foreground">{num(m.count)} 段</span>}
        {m.note && <span className="text-muted-foreground">{m.note === "发货不够" ? "发货不够，按段数" : m.note}</span>}
      </p>
      {top.hints.length > 0 && <p className="text-xs leading-5 text-pretty text-muted-foreground">{top.hints.join("；")}</p>}
      <p className="text-sm tabular-nums">
        {impact ? (
          <>
            涉及 {num(impact.orders)} 单 {money(impact.amount)}
            <span className="text-muted-foreground">
              {" "}
              · 售后 {num(impact.afterSales)} 单{impact.afterSales > 0 && ` ${money(impact.afterSalesAmount)}`}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">涉及金额 {DASH}（没对上订单）</span>
        )}
      </p>
      {quote && <Quote q={quote} />}
    </li>
  );
}

const moverValue = (m: VocMover, v: number) => byBasis(v, m.basis);

function Movers({ title, rows }: { title: string; rows: VocMover[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="min-w-0">
      <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
      <ul className="mt-1 divide-y divide-border">
        {/* 分享网页里 key 被抹成空串，按位置作 key */}
        {rows.map((m, i) => (
          <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span>
            <span className="tabular-nums">
              <span className="text-muted-foreground">{moverValue(m, m.base)} → </span>
              <span className="font-medium">{moverValue(m, m.now)}</span>
              {m.ratio !== null && <span className="text-muted-foreground">（{m.ratio.toFixed(1)} 倍）</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ShortList({ title, empty, children }: { title: string; empty: boolean; children: React.ReactNode }) {
  if (empty) return null;
  return (
    <div className="min-w-0">
      <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
      <ul className="mt-1 divide-y divide-border">{children}</ul>
    </div>
  );
}
const SHORT_ROW = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm";

/** 分享网页上的整份周简报：结论、三件事、关键数、变化、买家想要的；不带任何站内链接 */
export function BriefDocument({ facts, text, team }: { facts: VocBriefFacts; text: VocBriefText; team: string | null }) {
  const t = facts.totals;
  const hasBase = t.segments.base !== null;
  const noBase = "还没有可比的 4 周";
  const stats: Array<{ metric: VocMetricKey; value: string; note: string }> = [
    { metric: "segments", value: `${num(t.segments.count)} 段`, note: delta(t.segments.ratio) ?? noBase },
    { metric: "rate", value: t.rate.basis === "rate" && t.rate.value !== null ? rate(t.rate.value) : DASH, note: t.rate.basis === "rate" && t.rate.value !== null ? (t.rate.base !== null ? `平时 ${rate(t.rate.base)}` : noBase) : (t.rate.note ?? "发货不够") },
    { metric: "intent", value: `${num(t.refundIntent.count)} 段`, note: `占 ${pct(t.refundIntent.share)}${t.refundIntent.baseShare !== null ? `，平时 ${pct(t.refundIntent.baseShare)}` : ""}` },
    { metric: "handoff", value: pct(t.handoff.now), note: t.handoff.base !== null ? `平时 ${pct(t.handoff.base)}` : noBase },
  ];
  const moved = facts.movers.up.length + facts.movers.down.length > 0;
  const recent = facts.wants.length + facts.complaints.length + facts.concerns.length > 0;
  const metrics: VocMetricKey[] = ["segments", "rate", "base", "ratio", "intent", "handoff", "orders", "amount", "afterSales", ...(facts.wants.length ? (["need"] as const) : []), ...(facts.complaints.length ? (["feature"] as const) : []), ...(facts.concerns.length ? (["presaleRate", "lost"] as const) : [])];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 print:gap-6">
      <Block title="这周结论">
        <BriefText text={text} refs={facts.refs} />
      </Block>

      <Block title={facts.top.length ? `最该处理的 ${facts.top.length} 件事` : "最该处理的事"} note={team ? `${briefTeamVersion(team)}：只列交给这个团队的事项。先看是不是确认突增，再看涉及金额。` : "先看是不是确认突增，再看涉及金额。样本少的不进这里。"}>
        {facts.top.length === 0 ? (
          <p className="text-sm text-muted-foreground">上周没有需要处理的突增，也没有持续偏高的问题。</p>
        ) : (
          <ol className={cn("grid grid-cols-1 gap-3", facts.top.length >= 3 ? "lg:grid-cols-3" : facts.top.length === 2 && "lg:grid-cols-2")}>
            {facts.top.map((x) => (
              <ItemCard key={x.ref} top={x} />
            ))}
          </ol>
        )}
      </Block>

      <Block title="四个关键数" note={hasBase ? "「平时」是这一周之前 4 个整周的每周平均。" : undefined}>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4">
          {stats.map((s) => (
            <div key={s.metric} className="min-w-0">
              <dt className="text-[13px] font-medium text-muted-foreground">{VOC_METRICS[s.metric].name}</dt>
              <dd className="mt-0.5 text-2xl leading-tight font-semibold tracking-tight tabular-nums">{s.value}</dd>
              <dd className="mt-0.5 text-xs text-muted-foreground tabular-nums">{s.note}</dd>
            </div>
          ))}
        </dl>
      </Block>

      <Block title="变化最大的" note="这周比平时。只列这周不少于 10 段、两边都算得出的。">
        {moved ? (
          <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
            <Movers title="升得最多" rows={facts.movers.up} />
            <Movers title="降得最多" rows={facts.movers.down} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">这周没有够样本的明显变化。</p>
        )}
      </Block>

      {facts.emerging.length > 0 && (
        <Block title="新冒出来的" note="前 4 周没有、这周开始出现的问题和需求。">
          <ul className="divide-y divide-border">
            {facts.emerging.map((e) => (
              <li key={e.ref} className={SHORT_ROW}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{e.name}</span>
                <span className="tabular-nums">{num(e.count)} 段</span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {recent && (
        <Block title="买家想要的、抱怨在涨的、售前卡在哪" note="这三项按近 4 周算，和上一个 4 周比。">
          <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-3">
            <ShortList title="买家想要的" empty={facts.wants.length === 0}>
              {facts.wants.map((w) => (
                <li key={w.ref} className={SHORT_ROW}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {w.name}
                    {w.cannot && <span className="ms-2 text-xs text-muted-foreground">做不到</span>}
                  </span>
                  <span className="tabular-nums">
                    {num(w.now)} 段<span className="text-muted-foreground">，上一段 {num(w.prev)}</span>
                  </span>
                </li>
              ))}
            </ShortList>
            <ShortList title="抱怨在涨的功能" empty={facts.complaints.length === 0}>
              {facts.complaints.map((c) => (
                <li key={c.ref} className={SHORT_ROW}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {c.name}
                    <span className="ms-2 text-xs text-muted-foreground">{c.product}</span>
                  </span>
                  <span className="tabular-nums">
                    抱怨 {num(c.now)} 次<span className="text-muted-foreground">，上一段 {num(c.prev)}</span>
                  </span>
                </li>
              ))}
            </ShortList>
            <ShortList title="售前卡在哪" empty={facts.concerns.length === 0}>
              {facts.concerns.map((c) => (
                <li key={c.ref} className={SHORT_ROW}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
                  <span className="tabular-nums">
                    下单率 {pct(c.rate)}
                    <span className="text-muted-foreground">
                      ，平均 {pct(c.avg)}
                      {c.lost && `，少成交约 ${num(c.lost.orders)} 单`}
                    </span>
                  </span>
                </li>
              ))}
            </ShortList>
          </div>
        </Block>
      )}

      <Block title="这些数怎么算的">
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-xs leading-5 md:grid-cols-2">
          {metrics.map((k) => (
            <div key={k} className="min-w-0">
              <dt className="inline font-medium">{VOC_METRICS[k].name}：</dt>
              <dd className="inline text-pretty text-muted-foreground">{VOC_METRICS[k].definition}</dd>
            </div>
          ))}
        </dl>
      </Block>
    </div>
  );
}
