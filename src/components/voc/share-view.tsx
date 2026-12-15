"use client";

// FLOW-VOC 对外分享网页的内容（REQ-OPS-002）：只照 VocShareView 渲染汇总数字，不取数、不放 Shopilot 内部链接；能打印，「导出 PDF」走浏览器打印
import { format } from "date-fns";
import { FileDownIcon } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { VOC_MIN_ORDERS, VOC_PRESALE_ORDER_DAYS, type VocShareView } from "@/contracts/voc";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const num = (n: number) => n.toLocaleString("zh-CN");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

const noop = () => () => {};
/** 生成时间按看的人所在时区显示；服务端渲染时不知道时区，先只给日期 */
function useLocalTime(iso: string) {
  return useSyncExternalStore(
    noop,
    () => format(new Date(iso), "yyyy-MM-dd HH:mm"),
    () => iso.slice(0, 10),
  );
}

function change(total: number, prev: number | null, weeks: number): string {
  if (prev === null) return "上一个同长时段数据不足，不比较";
  const base = `上一个 ${weeks} 周 ${num(prev)} 段`;
  if (prev === 0) return base;
  const d = Math.round(((total - prev) / prev) * 100);
  return `${base}，${d > 0 ? `多 ${d}%` : d < 0 ? `少 ${-d}%` : "持平"}`;
}

const panel = "rounded-(--semantic-radius-lg) bg-card p-5 print:break-inside-avoid print:bg-transparent print:p-0";

function Section({ title, note, empty, children }: { title: string; note: string; empty: boolean; children: (titleId: string) => React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={panel}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
      <div className="mt-4">{empty ? <p className="py-6 text-center text-sm text-muted-foreground">这段时间没有统计到会话。</p> : children(id)}</div>
    </section>
  );
}

/** 窄屏横向滚动（RESP-033）：包裹层可键盘聚焦、带名字；首列粘在左边，名称过长时换行 */
function DataTable({ labelledBy, children }: { labelledBy: string; children: React.ReactNode }) {
  return (
    <div
      role="region"
      tabIndex={0}
      aria-labelledby={labelledBy}
      className="focus-ring overflow-x-auto overscroll-x-contain rounded-md [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin] print:overflow-visible"
    >
      <table aria-labelledby={labelledBy} className="w-full text-sm tabular-nums print:text-xs">
        {children}
      </table>
    </div>
  );
}

const sticky = "sticky left-0 z-[1] bg-card whitespace-normal print:static print:bg-transparent";

function NameHead({ children }: { children: React.ReactNode }) {
  return (
    <TableHead scope="col" className={sticky}>
      {children}
    </TableHead>
  );
}

function NumHead({ children }: { children: React.ReactNode }) {
  return (
    <TableHead scope="col" className="text-right">
      {children}
    </TableHead>
  );
}

function NameCell({ children }: { children: React.ReactNode }) {
  return (
    <th scope="row" className={cn(sticky, "p-2 text-left align-middle font-medium")}>
      <span className="block min-w-24 max-w-60">{children}</span>
    </th>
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
  return (
    <article className="grid gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">{view.title}</h1>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
            <span>{view.periodLabel}</span>
            {view.filterLabel && <span>{view.filterLabel}</span>}
            <span>
              生成于 <time dateTime={view.generatedAt}>{generated}</time>
            </span>
          </p>
        </div>
        <PrintButton />
      </header>

      <section aria-labelledby={totalId} className={panel}>
        <h2 id={totalId} className="text-sm text-muted-foreground">
          买家来问客服的会话段
        </h2>
        <p className="mt-1 text-[1.875rem] leading-tight font-semibold tracking-tight tabular-nums">{num(view.total)} 段</p>
        {view.kind === "summary" && <p className="mt-1 text-xs text-muted-foreground tabular-nums">{change(view.total, view.prevTotal, view.weeks.length)}</p>}
      </section>

      <Section title="问题类别" note="每列是一周，列头是那周周一的日期；数字是这类问题的会话段数。" empty={view.categories.length === 0}>
        {(id) => (
          <DataTable labelledBy={id}>
            <TableHeader>
              <TableRow>
                <NameHead>类别</NameHead>
                {view.weeks.map((w) => (
                  <NumHead key={w.start}>{w.label}</NumHead>
                ))}
                <NumHead>合计</NumHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.categories.map((c, i) => (
                <TableRow key={i}>
                  <NameCell>{c.name}</NameCell>
                  {c.weekly.map((v, w) => (
                    <TableCell key={w} className="text-right">
                      {num(v)}
                    </TableCell>
                  ))}
                  <TableCell className="text-right font-medium">{num(c.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        )}
      </Section>

      <Section title="产品" note={`每千单：会话段 ÷ 时段内含该产品的订单 × 1000；订单不足 ${VOC_MIN_ORDERS} 单时不算，显示「—」。`} empty={view.products.length === 0}>
        {(id) => (
          <DataTable labelledBy={id}>
            <TableHeader>
              <TableRow>
                <NameHead>产品</NameHead>
                <NumHead>会话段</NumHead>
                <NumHead>每千单</NumHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.products.map((p, i) => (
                <TableRow key={i}>
                  <NameCell>{p.name}</NameCell>
                  <TableCell className="text-right">{num(p.total)}</TableCell>
                  <TableCell className="text-right">{p.perThousand === null ? "—" : `${p.perThousand.toFixed(1)}‰`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        )}
      </Section>

      <Section title="市场" note={`售前：买家下单前来问的会话段；下单比例：其中问完 ${VOC_PRESALE_ORDER_DAYS} 天内在本店下了单的占比。`} empty={view.markets.length === 0}>
        {(id) => (
          <DataTable labelledBy={id}>
            <TableHeader>
              <TableRow>
                <NameHead>市场</NameHead>
                <NumHead>会话段</NumHead>
                <NumHead>售前</NumHead>
                <NumHead>{VOC_PRESALE_ORDER_DAYS} 天内下单</NumHead>
                <NumHead>下单比例</NumHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.markets.map((m, i) => (
                <TableRow key={i}>
                  <NameCell>{m.label}</NameCell>
                  <TableCell className="text-right">{num(m.total)}</TableCell>
                  <TableCell className="text-right">{num(m.presale)}</TableCell>
                  <TableCell className="text-right">{num(m.presaleOrdered)}</TableCell>
                  <TableCell className="text-right">{pct(m.presaleOrdered, m.presale)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        )}
      </Section>

      <footer className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-center text-xs text-muted-foreground">
        <span>本页只含汇总数字，不含买家信息与会话原文</span>
        <span className="print:hidden">导出 PDF 时在打印窗口里选「另存为 PDF」</span>
      </footer>
    </article>
  );
}
