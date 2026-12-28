"use client";

// FLOW-VOC 对外分享网页的内容（REQ-OPS-002）：只照 VocShareView 渲染，不取数、不放 Shopilot 内部链接；能打印，「导出 PDF」走浏览器打印。
// 汇总：突增、问题率最高的几项、买家想要的与竞品前 3、问题类别逐周表、产品、市场、遮蔽后的买家原话；跟踪专题另有每周问题率、这周比上周、场景与售前顾虑、
// 功能口碑；月报是一个月对上个月的场景、售前顾虑、功能口碑、买家想要的与竞品；突增专题渲染定稿的专题内容（只读）；周简报是一周的结论、最该处理的几件事与关键数，
// 可以是只含某个团队事项的团队版；市场、产品、售后整页是那一页的结论、几张表与确认过的说法。较早生成的分享没有突增、原话等字段，对应的块不显示。
// 表格的对齐、窄屏排法和打印展开都在 share-view.css 里；表格元素上的对齐与内边距不要再写工具类。
import { format } from "date-fns";
import { FileDownIcon, MessageSquareTextIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { VOC_MIN_ORDERS, VOC_MOVE_MIN, VOC_PRESALE_ORDER_DAYS, VOC_SPIKE, vocDays, type VocShareView } from "@/contracts/voc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BriefDocument, briefTeamVersion } from "./brief-content";
import { PageShareContent } from "./page-share-content";
import { AdviceList, MASKED_TEXT, QuoteList, SpikeReportContent, percent, permille, reportTitle, shareToText, teamText } from "./spike-report-content";
import "./share-view.css";

const num = (n: number) => n.toLocaleString("zh-CN");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

/** 逐周表在纸上横排最多放这么多周；再多时打印改成每类一块、各周换行排开，保证导出的内容完整 */
const PRINT_ROW_WEEKS = 8;

const noop = () => () => {};
/** 生成时间按看的人所在时区显示；服务端渲染时不知道时区，先只给日期 */
function useLocalTime(iso: string) {
  return useSyncExternalStore(
    noop,
    () => format(new Date(iso), "yyyy-MM-dd HH:mm"),
    () => iso.slice(0, 10),
  );
}

function change({ kind, total, prevTotal: prev, weeks }: VocShareView): string {
  if (kind === "monthly") {
    if (prev === null) return "上个月数据不足，不比较";
    const d = prev > 0 ? Math.round(((total - prev) / prev) * 100) : null;
    return `上个月共 ${num(prev)} 段${d === null ? "" : d > 0 ? `，多 ${d}%` : d < 0 ? `，少 ${-d}%` : "，持平"}`;
  }
  if (prev === null) return "上一个同长时段数据不足，不比较";
  const end = weeks.at(-1)?.end;
  const duration = end ? `${vocDays(weeks[0].start, end)} 天` : `${weeks.length} 周`;
  const base = `此前 ${duration} 共 ${num(prev)} 段`;
  if (prev === 0) return base;
  const d = Math.round(((total - prev) / prev) * 100);
  return `${base}，${d > 0 ? `多 ${d}%` : d < 0 ? `少 ${-d}%` : "持平"}`;
}

/** 面板是外层网格的子项：min-w-0 让里面不换行的表格撑不宽这一列（RESP-004） */
const panel = "min-w-0 rounded-(--semantic-radius-lg) bg-card p-4 shadow-(--aui-shadow-card) md:p-5 print:break-inside-avoid print:bg-transparent print:p-0 print:shadow-none";

function Section({ title, note, empty, emptyText = "这段时间没有统计到会话。", children }: { title: string; note?: string; empty: boolean; emptyText?: string; children: (titleId: string) => React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={panel}>
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {note && <p className="mt-1 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground tabular-nums">{note}</p>}
      <div className={note ? "mt-4" : "mt-3"}>{empty ? <p className="text-sm text-muted-foreground">{emptyText}</p> : children(id)}</div>
    </section>
  );
}

/** 横向滚动容器左右两侧是否还有内容没露出来：观察内容首尾各一条 1px 的哨兵，哨兵露出来就是滚到了那一头（RESP-021） */
function useMoreSides(ref: React.RefObject<HTMLDivElement | null>) {
  const [more, setMore] = useState({ start: false, end: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) =>
        setMore((m) => {
          const next = { ...m };
          for (const e of entries) next[(e.target as HTMLElement).dataset.edge === "start" ? "start" : "end"] = !e.isIntersecting;
          return next.start === m.start && next.end === m.end ? m : next;
        }),
      { root: el },
    );
    el.querySelectorAll("[data-edge]").forEach((edge) => io.observe(edge));
    return () => io.disconnect();
  }, [ref]);
  return more;
}

/**
 * 逐周表（RESP-033）：周数少时整张表放得下；放不下时只有这一层横向滚动，容器带名字、能用键盘聚焦后按方向键滚，
 * 还有内容的一侧渐隐并在表下写一句提示，滚到头不提示。窄屏上表格改了 display，行列语义用 role 补回。
 */
type WeekRow = { name: string; cells: Array<{ text: string; state?: "observe" | "confirm" | null; none?: boolean }>; total?: string };

function WeeksTable({ labelledBy, weeks, rows, nameHead }: { labelledBy: string; weeks: VocShareView["weeks"]; rows: WeekRow[]; nameHead: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useMoreSides(ref);
  const withTotal = rows.some((r) => r.total !== undefined);
  return (
    <div className="voc-weeks-wrap" data-more-start={more.start || undefined} data-more-end={more.end || undefined} data-wrap-print={weeks.length > PRINT_ROW_WEEKS || undefined}>
      <div className="voc-weeks-frame">
        <div ref={ref} role="region" tabIndex={0} aria-labelledby={labelledBy} data-hscroll="intended" className="voc-weeks focus-ring">
          <div className="voc-weeks-inner">
            <span aria-hidden data-edge="start" className="voc-edge" />
            <span aria-hidden data-edge="end" className="voc-edge" />
            <table role="table" aria-labelledby={labelledBy} className="voc-table" style={{ "--voc-cols": weeks.length + (withTotal ? 1 : 0) } as React.CSSProperties}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    {nameHead}
                  </th>
                  {weeks.map((w) => (
                    <th key={w.start} role="columnheader" scope="col">
                      {w.label}
                    </th>
                  ))}
                  {withTotal && (
                    <th role="columnheader" scope="col">
                      合计
                    </th>
                  )}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((c, i) => (
                  <tr key={i} role="row">
                    <th role="rowheader" scope="row">
                      <span className="voc-name">{c.name}</span>
                    </th>
                    {c.cells.map((v, w) => (
                      <td key={w} role="cell" data-label={weeks[w]?.label} data-state={v.state ?? undefined} className={v.none ? "voc-none" : undefined}>
                        {v.text}
                        {v.state && <span className="sr-only">{v.state === "confirm" ? "，确认突增" : "，观察中"}</span>}
                      </td>
                    ))}
                    {withTotal && (
                      <td role="cell" data-label="合计" className="voc-total">
                        {c.total}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {(more.start || more.end) && <p className="mt-2 text-xs text-muted-foreground print:hidden">左右滚动可看其余各周</p>}
    </div>
  );
}

function PrintButton() {
  return (
    <Button variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
      <FileDownIcon aria-hidden />
      导出 PDF
    </Button>
  );
}

export function ShareView({ view }: { view: VocShareView }) {
  const generated = useLocalTime(view.generatedAt);
  const totalId = useId();
  const report = view.kind === "spike" ? view.report : undefined;
  const brief = view.kind === "brief" ? view.brief : undefined;
  const page = view.kind === "page" ? view.page : undefined;
  const tracked = view.markets.some((m) => m.eligible !== undefined);
  const presaleDays = tracked ? "下单 / 满 7 天" : `${VOC_PRESALE_ORDER_DAYS} 天内下单`;
  const marketNote = tracked
    ? "售前总数包含仍在观察的咨询。下单比例只看已满 7 天的咨询，统计买家是否在这 7 天内于本店下单。"
    : "售前指买家下单前的咨询。下单比例按其中 7 天内在本店下单的段数计算。";
  return (
    // 只有一列且写明 minmax(0,1fr)：默认的 auto 列会按最宽那张表的不换行宽度撑开，把整页带出横向滚动
    <article className="grid grid-cols-[minmax(0,1fr)] gap-4 print:gap-6">
      <div className={panel}>
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-start gap-3">
            <MessageSquareTextIcon
              aria-hidden
              className="mt-0.5 size-9 shrink-0 rounded-md p-2 print:hidden"
              style={{ color: "var(--semantic-color-dashboard-pink-text)", backgroundColor: "var(--semantic-color-dashboard-pink-soft)" }}
            />
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight text-balance [overflow-wrap:anywhere] sm:text-2xl">{view.title}</h1>
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground tabular-nums">
                <span>{view.periodLabel}</span>
                {view.filterLabel && <span className="[overflow-wrap:anywhere]">{view.filterLabel}</span>}
                <span>
                  生成于 <time dateTime={view.generatedAt}>{generated}</time>
                </span>
                {view.to && view.to.length > 0 && <span>发给 {view.to.map(shareToText).join("、")}</span>}
              </p>
            </div>
          </div>
          <PrintButton />
        </header>
        {report ? (
          <p className="mt-4 pt-4 text-sm text-pretty shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] print:shadow-none">
            <span className="font-medium">{reportTitle(report.snapshot)}</span>
            <span className="text-muted-foreground tabular-nums">
              {" "}
              · 判定那周 {report.snapshot.week.start} 起 · 交给{teamText(report.team)}
              {report.finalizedAt ? " · 已定稿" : ""} · {MASKED_TEXT}
            </span>
          </p>
        ) : brief ? (
          <p className="mt-4 pt-4 text-sm text-pretty shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] print:shadow-none">
            <span className="font-medium">{brief.team ? briefTeamVersion(brief.team) : "周简报"}</span>
            <span className="text-muted-foreground">
              {" "}
              · {brief.team ? "只含交给这个团队的事项和相关的数" : "一周的结论、最该处理的几件事和关键数"} · 数字在生成时定格 · {MASKED_TEXT}
            </span>
          </p>
        ) : (
          <section aria-labelledby={totalId} className="mt-4 pt-4 shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] print:shadow-none">
            <h2 id={totalId} className="text-[13px] font-medium text-muted-foreground">
              买家来问客服的会话段
            </h2>
            <p className="mt-1 text-3xl leading-tight font-semibold tracking-tight tabular-nums">{num(view.total)} 段</p>
            {(view.kind === "summary" || view.kind === "monthly") && <p className="mt-1 text-xs text-muted-foreground tabular-nums">{change(view)}</p>}
          </section>
        )}
      </div>

      {brief ? (
        <BriefDocument facts={brief.facts} text={brief.text} team={brief.team} />
      ) : report ? (
        <section aria-label="专题分析" className={panel}>
          <SpikeReportContent snapshot={report.snapshot} advice={<AdviceList advice={report.advice} />} />
        </section>
      ) : page ? (
        <PageShareContent page={page} panel={panel} />
      ) : (
        <>
          {view.spikes && <SpikesSection view={view} />}
          {view.topRates && view.topRates.length > 0 && <TopRatesSection view={view} />}
          {view.rates && view.rates.length > 0 && (
            <Section title="每周问题率" note="每千单发货有几段会话问这类问题（‰）；发货量不够时算不了，显示「—」。标色的那周判了突增：红色是确认，黄色是观察。" empty={false}>
              {(id) => (
                <WeeksTable
                  labelledBy={id}
                  weeks={view.weeks}
                  nameHead="问题类别"
                  rows={(view.rates ?? []).map((r) => ({ name: r.name, cells: view.weeks.map((_, i) => ({ text: r.weekly[i] == null ? "—" : permille(r.weekly[i] ?? 0), none: r.weekly[i] == null, state: r.states[i] ?? null })) }))}
                />
              )}
            </Section>
          )}
          {view.moves && <MovesSection view={view} />}
          {(view.scenes || view.concerns) && <ScenesSection view={view} />}
          {view.features && <FeaturesSection view={view} />}
          {(view.wants || view.rivals) && <WantsSection view={view} />}
          <Section title="问题类别" note={view.weeks[0]?.end ? "按周分组，首尾两组只统计所选日期内的会话。列头是每组的起始日期。" : "每列是一周，列头是周一的日期，数字是这类问题的会话段数。"} empty={view.categories.length === 0}>
            {(id) => <WeeksTable labelledBy={id} weeks={view.weeks} nameHead="类别" rows={view.categories.map((c) => ({ name: c.name, cells: c.weekly.map((v) => ({ text: num(v) })), total: num(c.total) }))} />}
          </Section>

          <Section title="产品" note={`每千单：会话段 ÷ 时段内含该产品的订单 × 1000；订单不足 ${VOC_MIN_ORDERS} 单时不算，显示「—」。`} empty={view.products.length === 0}>
            {(id) => (
              <table aria-labelledby={id} className="voc-table">
                <thead>
                  <tr>
                    <th scope="col">产品</th>
                    <th scope="col">会话段</th>
                    <th scope="col">每千单</th>
                  </tr>
                </thead>
                <tbody>
                  {view.products.map((p, i) => (
                    <tr key={i}>
                      <th scope="row">
                        <span className="voc-name">{p.name}</span>
                      </th>
                      <td>{num(p.total)}</td>
                      <td className={p.perThousand === null ? "voc-none" : undefined}>{p.perThousand === null ? "—" : `${p.perThousand.toFixed(1)}‰`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="市场" note={marketNote} empty={view.markets.length === 0}>
            {(id) => (
              // 窄屏上每个市场排成一块、每格自带列名（RESP-034），不横向滚动；表格改了 display，行列语义用 role 补回
              <div className="voc-stack-wrap">
                <table role="table" aria-labelledby={id} className="voc-table voc-stack">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">
                        市场
                      </th>
                      <th role="columnheader" scope="col">
                        会话段
                      </th>
                      <th role="columnheader" scope="col">
                        售前
                      </th>
                      <th role="columnheader" scope="col">
                        {presaleDays}
                      </th>
                      <th role="columnheader" scope="col">
                        下单比例
                      </th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {view.markets.map((m, i) => (
                      <tr key={i} role="row">
                        <th role="rowheader" scope="row">
                          <span className="voc-name">{m.label}</span>
                        </th>
                        <td role="cell" data-label="会话段">
                          {num(m.total)}
                        </td>
                        <td role="cell" data-label="售前">
                          {num(m.presale)}
                        </td>
                        <td role="cell" data-label={presaleDays}>
                          {m.eligible === undefined ? num(m.presaleOrdered) : `${num(m.converted ?? 0)} / ${num(m.eligible)}`}
                        </td>
                        <td role="cell" data-label="下单比例" className={(m.eligible ?? m.presale) > 0 ? undefined : "voc-none"}>
                          {pct(m.converted ?? m.presaleOrdered, m.eligible ?? m.presale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          {view.quotes && (
            <Section title="买家原话" note={`${MASKED_TEXT}，不带会话链接。`} empty={false}>
              {() => <QuoteList quotes={view.quotes ?? []} />}
            </Section>
          )}
        </>
      )}

      <footer className="flex flex-wrap gap-x-4 gap-y-1 px-4 text-xs text-muted-foreground md:px-5 print:px-0">
        <span>{view.quotes || report || brief ? "本页只含汇总数字和遮蔽后的买家原话，不含买家信息、订单号与会话链接" : "本页只含汇总数字，不含买家信息与会话原文"}</span>
        <span className="print:hidden">导出 PDF 时在打印窗口里选「另存为 PDF」</span>
      </footer>
    </article>
  );
}

/** 突增：确认红、观察黄，标签上写字，不只靠颜色 */
function StateTag({ state }: { state: "observe" | "confirm" }) {
  return state === "confirm" ? (
    <Badge variant="destructive">确认</Badge>
  ) : (
    <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">观察</Badge>
  );
}

function SpikesSection({ view }: { view: VocShareView }) {
  const spikes = view.spikes ?? [];
  const base = VOC_SPIKE.baseline;
  return (
    <Section title="突增" note={`按最后一个完整周判：问题率到前 ${base} 周平均的 ${VOC_SPIKE.multiple} 倍且不少于 ${VOC_SPIKE.minCount} 段算突增，连续 ${VOC_SPIKE.confirm} 周标「确认」，只有一周标「观察」。`} empty={spikes.length === 0} emptyText="那周没有突增。">
      {() => (
        <ul className="grid gap-2 text-sm">
          {spikes.map((s, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 print:break-inside-avoid">
              <StateTag state={s.state} />
              <span className="font-medium [overflow-wrap:anywhere]">{s.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {s.rate !== null && s.baseRate !== null ? `${permille(s.rate)}‰，前 ${base} 周平均 ${permille(s.baseRate)}‰` : `${num(s.count)} 段，前 ${base} 周平均 ${permille(s.base)} 段`}
                {s.team && ` · 交给${teamText(s.team)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function TopRatesSection({ view }: { view: VocShareView }) {
  const rows = view.topRates ?? [];
  return (
    <Section title={`问题率最高的 ${rows.length} 项`} note="问题率 = 这类问题的会话段 ÷ 该产品的发货订单 × 1000（‰），多周时取每周平均。" empty={false}>
      {(id) => (
        <table aria-labelledby={id} className="voc-table">
          <thead>
            <tr>
              <th scope="col">产品 · 问题类别</th>
              <th scope="col">问题率</th>
              <th scope="col">会话段</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <th scope="row">
                  <span className="voc-name">{r.name}</span>
                </th>
                <td>{permille(r.rate)}‰</td>
                <td>{num(r.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function MovesSection({ view }: { view: VocShareView }) {
  const moves = view.moves ?? [];
  return (
    <Section title="这周比上周" empty={moves.length === 0} emptyText={`各类问题和上周差不到 ${Math.round(VOC_MOVE_MIN * 100)}%。`}>
      {() => (
        <ul className="grid gap-1 text-sm">
          {moves.map((m, i) => (
            <li key={i} className="flex flex-wrap gap-x-2">
              <span className="[overflow-wrap:anywhere]">
                {m.name}
                {m.change > 0 ? "升" : "降"}了 {Math.round(Math.abs(m.change) * 100)}%
              </span>
              <span className="text-muted-foreground tabular-nums">{m.unit === "rate" ? `${permille(m.prev)}‰ → ${permille(m.now)}‰` : `${num(m.prev)} 段 → ${num(m.now)} 段`}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** 功能口碑：每个产品一组，问、夸、抱怨的段数；月报另写抱怨的上月段数，抱怨在涨的标出来 */
function FeaturesSection({ view }: { view: VocShareView }) {
  const groups = view.features ?? [];
  return (
    <Section title="功能口碑" note="买家每提到一个功能记一次问、夸或抱怨，一段提几个功能各记一次；没认出产品的会话不算。" empty={groups.length === 0} emptyText="这段时间买家没提到具体功能。">
      {() => (
        <div className="grid gap-5 sm:grid-cols-2">
          {groups.map((g, i) => (
            <section key={i} aria-label={g.product} className="min-w-0">
              <h3 className="text-sm font-medium [overflow-wrap:anywhere]">{g.product}</h3>
              <ul className="mt-2 grid gap-1 text-sm">
                {g.rows.map((r, j) => (
                  <li key={j} className="flex flex-wrap gap-x-2">
                    <span className="[overflow-wrap:anywhere]">{r.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      问 {num(r.ask)} · 夸 {num(r.praise)} · 抱怨 {num(r.complain)}
                      {r.complainPrev !== undefined && `（上月 ${num(r.complainPrev)}）`}
                    </span>
                    {r.rising && <Badge variant="destructive">抱怨在涨</Badge>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Section>
  );
}

/** 买家想要的、拿来比的竞品：两列并排，窄屏上下排；括号里是上期段数（跟踪专题是整个跟踪期合计，不带） */
function WantsSection({ view }: { view: VocShareView }) {
  const wants = view.wants ?? [];
  const rivals = view.rivals ?? [];
  return (
    <div className={`${panel} grid gap-5 sm:grid-cols-2`}>
      {view.wants && (
        <section aria-label="买家想要的" className="min-w-0">
          <h2 className="text-base font-semibold">买家想要的</h2>
          {wants.length ? (
            <ul className="mt-3 grid gap-1 text-sm">
              {wants.map((x, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="[overflow-wrap:anywhere]">{x.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {num(x.now)} 段{x.prev !== undefined && `（上期 ${num(x.prev)}）`}
                    {x.cannot && "，已确认做不到"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">这段时间买家没提产品缺的功能。</p>
          )}
        </section>
      )}
      {view.rivals && (
        <section aria-label="拿来比的竞品" className="min-w-0">
          <h2 className="text-base font-semibold">拿来比的竞品</h2>
          {rivals.length ? (
            <ul className="mt-3 grid gap-1 text-sm">
              {rivals.map((x, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="[overflow-wrap:anywhere]">{x.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {num(x.now)} 段{x.prev !== undefined && `（上期 ${num(x.prev)}）`}
                    {x.aspects.length > 0 && `，比${x.aspects.join("、")}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">这段时间买家没说出竞品名。</p>
          )}
        </section>
      )}
    </div>
  );
}

/** 买家拿它做什么、售前在问：两列并排，窄屏上下排 */
function ScenesSection({ view }: { view: VocShareView }) {
  const scenes = (view.scenes ?? []).slice(0, 5);
  const concerns = (view.concerns ?? []).slice(0, 5);
  return (
    <div className={`${panel} grid gap-5 sm:grid-cols-2`}>
      {view.scenes && (
        <section aria-label="买家拿它做什么" className="min-w-0">
          <h2 className="text-base font-semibold">买家拿它做什么</h2>
          {scenes.length ? (
            <ul className="mt-3 grid gap-1 text-sm">
              {scenes.map((x, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="[overflow-wrap:anywhere]">{x.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {percent(x.share)}（{num(x.count)} 段）
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">买家没说用在哪。</p>
          )}
        </section>
      )}
      {view.concerns && (
        <section aria-label="售前在问" className="min-w-0">
          <h2 className="text-base font-semibold">售前在问</h2>
          {concerns.length ? (
            <ul className="mt-3 grid gap-1 text-sm">
              {concerns.map((x, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="[overflow-wrap:anywhere]">{x.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {num(x.count)} 段{x.rate !== null && `，问完 ${VOC_PRESALE_ORDER_DAYS} 天内下单 ${percent(x.rate)}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">这段时间没有售前咨询。</p>
          )}
        </section>
      )}
    </div>
  );
}
