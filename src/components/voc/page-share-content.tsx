// 市场、产品、售后整页的分享内容（FLOW-VOC、REQ-OPS-002）：结论、几张表、确认过的说法、遮蔽后的原话。只照数据渲染，不带跟进状态和操作。
// 表格的对齐与窄屏排法在 share-view.css 的 voc-page-table。
import { useId } from "react";
import type { VocPageShare, VocTone } from "@/contracts/voc-pages";
import { Badge } from "@/components/ui/badge";
import { QuoteList } from "./spike-report-content";

const TONE: Record<VocTone, string | undefined> = {
  good: "bg-(--semantic-color-feedback-success-soft) text-(--console-text-success)",
  warn: "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)",
  bad: undefined,
};

function Card({ title, note, className, children }: { title: string; note?: string | null; className: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={className}>
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {note && <p className="mt-1 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground tabular-nums">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function PageShareContent({ page, panel }: { page: VocPageShare; panel: string }) {
  return (
    <>
      <Card title="先看这几条" className={panel}>
        {page.findings.length === 0 ? (
          <p className="text-sm text-muted-foreground">这段时间的会话还不够下结论，下面是已有的数字。</p>
        ) : (
          <ol className="grid gap-5">
            {page.findings.map((f, i) => (
              <li key={i} className="grid justify-items-start gap-1.5 print:break-inside-avoid">
                <Badge variant={f.tone === "bad" ? "destructive" : undefined} className={TONE[f.tone]}>
                  {f.tag}
                </Badge>
                <h3 className="text-base leading-snug font-semibold text-balance [overflow-wrap:anywhere]">{f.title}</h3>
                <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums [overflow-wrap:anywhere]">{f.proof}</p>
                <p className="text-sm text-pretty">
                  <span className="font-medium">建议：</span>
                  {f.act}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>
      {page.says.length > 0 && (
        <Card title="可以直接用的说法" note="市场确认过的。" className={panel}>
          <ul className="grid gap-5">
            {page.says.map((s) => (
              <li key={s.scene} className="grid gap-1.5 text-sm print:break-inside-avoid">
                <p className="text-xs text-muted-foreground">{s.scene}</p>
                <p className="text-base font-semibold text-balance [overflow-wrap:anywhere]">{s.title}</p>
                <p className="[overflow-wrap:anywhere]">
                  <span className="font-medium">首图：</span>
                  {s.image}
                </p>
                <p className="[overflow-wrap:anywhere]">
                  <span className="font-medium">短视频：</span>
                  {s.video}
                </p>
                {s.avoid.length > 0 && (
                  <p className="[overflow-wrap:anywhere]">
                    <span className="font-medium text-destructive">不能写：</span>
                    {s.avoid.join("；")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {page.sections.map((s) => (
        <Card key={s.title} title={s.title} note={s.note} className={panel}>
          <div className="voc-stack-wrap">
            <table role="table" aria-label={s.title} className="voc-table voc-page-table">
              <thead role="rowgroup">
                <tr role="row">
                  {s.columns.map((c, i) => (
                    <th key={c} role="columnheader" scope="col" data-text={s.numeric.includes(i) ? undefined : ""}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {s.rows.map((r, i) => (
                  <tr key={i} role="row">
                    <th role="rowheader" scope="row">
                      <span className="voc-name">{r[0]}</span>
                    </th>
                    {r.slice(1).map((v, j) => (
                      <td key={j} role="cell" data-label={s.columns[j + 1]} data-text={s.numeric.includes(j + 1) ? undefined : ""} className={v === "—" ? "voc-none" : undefined}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
      {page.quotes.length > 0 && (
        <Card title="买家原话" className={panel}>
          <QuoteList quotes={page.quotes} />
        </Card>
      )}
    </>
  );
}
