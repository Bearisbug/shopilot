"use client";

// FLOW-VOC 对外分享网页的内容（REQ-OPS-002）：只照 VocShareView 渲染汇总数字，不取数、不放 Shopilot 内部链接；能打印，「导出 PDF」走浏览器打印。
// 三张表的对齐、窄屏排法和打印展开都在 share-view.css 里；表格元素上的对齐与内边距不要再写工具类。
import { format } from "date-fns";
import { FileDownIcon, MessageSquareTextIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { VOC_MIN_ORDERS, VOC_PRESALE_ORDER_DAYS, vocDays, type VocShareView } from "@/contracts/voc";
import { Button } from "@/components/ui/button";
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

function change({ total, prevTotal: prev, weeks }: VocShareView): string {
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

function Section({ title, note, empty, children }: { title: string; note: string; empty: boolean; children: (titleId: string) => React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={panel}>
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      <p className="mt-1 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground tabular-nums">{note}</p>
      <div className="mt-4">{empty ? <p className="text-sm text-muted-foreground">这段时间没有统计到会话。</p> : children(id)}</div>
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
function WeeksTable({ labelledBy, view }: { labelledBy: string; view: VocShareView }) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useMoreSides(ref);
  return (
    <div className="voc-weeks-wrap" data-more-start={more.start || undefined} data-more-end={more.end || undefined} data-wrap-print={view.weeks.length > PRINT_ROW_WEEKS || undefined}>
      <div className="voc-weeks-frame">
        <div ref={ref} role="region" tabIndex={0} aria-labelledby={labelledBy} data-hscroll="intended" className="voc-weeks focus-ring">
          <div className="voc-weeks-inner">
            <span aria-hidden data-edge="start" className="voc-edge" />
            <span aria-hidden data-edge="end" className="voc-edge" />
            <table role="table" aria-labelledby={labelledBy} className="voc-table" style={{ "--voc-cols": view.weeks.length + 1 } as React.CSSProperties}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    类别
                  </th>
                  {view.weeks.map((w) => (
                    <th key={w.start} role="columnheader" scope="col">
                      {w.label}
                    </th>
                  ))}
                  <th role="columnheader" scope="col">
                    合计
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {view.categories.map((c, i) => (
                  <tr key={i} role="row">
                    <th role="rowheader" scope="row">
                      <span className="voc-name">{c.name}</span>
                    </th>
                    {c.weekly.map((v, w) => (
                      <td key={w} role="cell" data-label={view.weeks[w]?.label}>
                        {num(v)}
                      </td>
                    ))}
                    <td role="cell" data-label="合计" className="voc-total">
                      {num(c.total)}
                    </td>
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
              </p>
            </div>
          </div>
          <PrintButton />
        </header>
        <section aria-labelledby={totalId} className="mt-4 pt-4 shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] print:shadow-none">
          <h2 id={totalId} className="text-[13px] font-medium text-muted-foreground">
            买家来问客服的会话段
          </h2>
          <p className="mt-1 text-3xl leading-tight font-semibold tracking-tight tabular-nums">{num(view.total)} 段</p>
          {view.kind === "summary" && <p className="mt-1 text-xs text-muted-foreground tabular-nums">{change(view)}</p>}
        </section>
      </div>

      <Section title="问题类别" note={view.weeks[0]?.end ? "按周分组，首尾两组只统计所选日期内的会话。列头是每组的起始日期。" : "每列是一周，列头是周一的日期，数字是这类问题的会话段数。"} empty={view.categories.length === 0}>
        {(id) => <WeeksTable labelledBy={id} view={view} />}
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

      <footer className="flex flex-wrap gap-x-4 gap-y-1 px-4 text-xs text-muted-foreground md:px-5 print:px-0">
        <span>本页只含汇总数字，不含买家信息与会话原文</span>
        <span className="print:hidden">导出 PDF 时在打印窗口里选「另存为 PDF」</span>
      </footer>
    </article>
  );
}
