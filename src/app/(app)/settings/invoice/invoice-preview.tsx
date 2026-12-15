"use client";

import { format } from "date-fns";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { computeTotals, invoiceLayout, type InvoiceLayout, type ProfileFields } from "@/lib/invoice";
import { cn } from "@/lib/utils";

/** 示例订单按站点换币种；数值只为让预览像真的，不参与任何计算 */
const SAMPLE_CURRENCY: Record<string, { code: string; rate: number }> = {
  MY: { code: "MYR", rate: 1 },
  SG: { code: "SGD", rate: 0.3 },
  TH: { code: "THB", rate: 8 },
  PH: { code: "PHP", rate: 13 },
  VN: { code: "VND", rate: 5500 },
};

function sampleOrder(market: string) {
  const c = SAMPLE_CURRENCY[market] ?? SAMPLE_CURRENCY.MY;
  const price = (myr: number) => (c.code === "VND" ? Math.round((myr * c.rate) / 1000) * 1000 : Math.round(myr * c.rate * 100) / 100);
  const items = [
    { name: "Wireless Earbuds Pro", sku: "Black", qty: 1, unitPrice: price(129).toFixed(2) },
    { name: "Silicone Case", sku: "Mint", qty: 2, unitPrice: price(19.9).toFixed(2) },
  ];
  const shipping = price(8);
  const total = items.reduce((s, i) => s + Number(i.unitPrice) * i.qty, 0) + shipping - price(10);
  return { currency: c.code, items, shipping: shipping.toFixed(2), orderTotal: total.toFixed(2) };
}

export type InvoiceView = "screen" | "paper";
type ViewProps = { L: InvoiceLayout; logoUrl: string | null; addressMissing: boolean };

/** 纸面底色：发票印在白纸上，不随界面主题换色；深色界面里往画布色靠一点，整张纸和商户 Logo 的衬底不刺眼 */
export const PAPER = "bg-[color-mix(in_oklab,white_88%,var(--background))]";

/**
 * 发票预览，与 render.tsx 用同一份 invoiceLayout；示例订单带运费与折扣，没填的法定主体名称、地址与 Logo 以占位显示。
 * screen：内容按容器宽度排，字号和颜色跟界面主题；paper：A4 纸张版面，即下载和打印出来的样子。
 */
export function InvoicePreview({ seller, logoUrl, market, platform, kind, view = "screen" }: { seller: ProfileFields; logoUrl: string | null; market: string; platform: "shopee" | "tiktok"; kind: "invoice" | "receipt"; view?: InvoiceView }) {
  const L = useMemo(() => {
    const o = sampleOrder(market);
    const today = format(new Date(), "yyyy-MM-dd");
    return invoiceLayout({
      kind,
      number: kind === "receipt" ? "RCT-2026-000001" : "INV-2026-000001",
      issuedOn: today,
      paidOn: today,
      externalOrderId: "2510150A7K3M9Q",
      platform,
      market,
      seller,
      sellerFallback: null,
      buyer: { name: "Tan Mei Ling", address: "12 Jalan Bukit Bintang\n55100 Kuala Lumpur", email: "meiling@example.com" },
      items: o.items,
      currency: o.currency,
      totals: computeTotals({ items: o.items, orderTotal: o.orderTotal, shipping: o.shipping, paid: true, taxRate: seller.taxRate, taxInclusive: seller.pricesIncludeTax ?? true, currency: o.currency }),
      paymentMethod: platform === "shopee" ? "ShopeePay" : "Credit/Debit Card",
    });
  }, [seller, market, platform, kind]);
  const props = { L, logoUrl, addressMissing: !seller.address };
  return view === "paper" ? <PaperInvoice {...props} /> : <ScreenInvoice {...props} />;
}

// ---------- 屏幕版 ----------

/** 标签与取值两列对齐；标签列最宽占 45%，自定义的税务叫法再长也不挤掉取值 */
function Pairs({ rows, className }: { rows: Array<{ label: string; value: string }>; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-4 gap-y-1", className)}>
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className="tabular-nums [overflow-wrap:anywhere]">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

// 明细表：放得下时是表头与数据逐列对齐的表格。容器窄于 28rem（手机，或与表单并排的窄栏）时一行排不下五列，
// 每件商品改成两行：第一行品名与金额，对着表头的 Description 与 Amount；第二行是带列名的数量、单价、税率。金额不折行、不横向滚动
const TH = "py-2 font-normal whitespace-nowrap";
const TH_DETAIL = cn(TH, "pl-3 text-right @max-md:hidden");
const TD = "py-2.5 align-top @max-md:block @max-md:px-0 @max-md:py-0";
const TD_NUM = "pl-3 text-right whitespace-nowrap";
const TD_DETAIL = cn(TD, TD_NUM, "@max-md:order-4 @max-md:text-xs @max-md:text-muted-foreground @max-md:before:mr-1 @max-md:before:content-[attr(data-label)]");

function ScreenInvoice({ L, logoUrl, addressMissing }: ViewProps) {
  return (
    <div className="@container">
      <div className="flex flex-col gap-4 rounded-md border border-border bg-background p-4 text-sm @md:p-5">
        <div className="flex items-start justify-between gap-4">
          <p className="text-xl font-semibold tracking-tight">{L.title}</p>
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 商户上传的文件，走鉴权下载接口，不经图片优化
            <img src={logoUrl} alt="发票 Logo" className={cn("max-h-12 max-w-40 rounded-sm object-contain p-1", PAPER)} />
          ) : (
            <span className="flex h-12 w-28 shrink-0 items-center justify-center rounded-sm border border-dashed border-input text-xs text-muted-foreground">Logo</span>
          )}
        </div>
        <Pairs rows={L.meta} />

        <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 [overflow-wrap:anywhere] @sm:grid-cols-2">
          <div className="min-w-0">
            <p className={cn("font-semibold", !L.seller.name && "text-muted-foreground")}>{L.seller.name ?? "法定主体名称"}</p>
            {L.seller.lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
            {addressMissing && <p className="text-muted-foreground">地址</p>}
          </div>
          <div className="min-w-0">
            <p className="font-semibold">Bill to</p>
            <p>{L.billTo.name}</p>
            {L.billTo.lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <p className="text-lg font-semibold tabular-nums">{L.headline}</p>
          {L.notes.map((n, i) => (
            <p key={i} className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">
              {n}
            </p>
          ))}
        </div>

        <div>
          <table className="w-full border-collapse tabular-nums @max-md:block">
            <caption className="sr-only">Items</caption>
            <thead className="@max-md:block">
              <tr className="border-b border-input text-xs text-muted-foreground @max-md:flex @max-md:justify-between">
                <th scope="col" className={cn(TH, "text-left")}>
                  Description
                </th>
                <th scope="col" className={TH_DETAIL}>
                  Qty
                </th>
                <th scope="col" className={TH_DETAIL}>
                  Unit price
                </th>
                {L.taxColumn && (
                  <th scope="col" className={TH_DETAIL}>
                    Tax
                  </th>
                )}
                <th scope="col" className={cn(TH, "pl-3 text-right")}>
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="@max-md:block">
              {L.rows.map((r, i) => (
                <tr key={i} className="border-b border-border @max-md:flex @max-md:flex-wrap @max-md:items-baseline @max-md:gap-x-3 @max-md:py-2.5 @max-md:after:order-3 @max-md:after:basis-full @max-md:after:content-['']">
                  <td className={cn(TD, "[overflow-wrap:anywhere] @max-md:order-1 @max-md:min-w-0 @max-md:flex-1")}>
                    {r.description}
                    {r.detail && <span className="block text-xs text-muted-foreground">{r.detail}</span>}
                  </td>
                  <td data-label="Qty" className={TD_DETAIL}>
                    {r.qty}
                  </td>
                  <td data-label="Unit price" className={TD_DETAIL}>
                    {r.unitPrice}
                  </td>
                  {L.taxColumn && (
                    <td data-label="Tax" className={TD_DETAIL}>
                      {L.taxColumn}
                    </td>
                  )}
                  <td className={cn(TD, TD_NUM, "@max-md:order-2")}>{r.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto flex w-full max-w-xs flex-col tabular-nums">
            {L.totals.map((t, i) => (
              <div key={t.label} className={cn("flex justify-between gap-4 py-1.5", i > 0 && "border-t border-border", t.strong && "font-semibold")}>
                <dt className="min-w-0 [overflow-wrap:anywhere]">{t.label}</dt>
                <dd className="shrink-0 text-right whitespace-nowrap">{t.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {L.payments && (
          <div className="border-t border-border pt-4">
            <p className="font-semibold">Payment history</p>
            {L.payments.rows.map((p, i) => (
              <Pairs
                key={i}
                className={cn("mt-2", i > 0 && "border-t border-border pt-2")}
                rows={[
                  { label: "Payment method", value: p.method },
                  { label: "Date", value: p.date },
                  { label: "Amount paid", value: p.amount },
                  { label: L.payments!.refLabel, value: p.ref },
                ]}
              />
            ))}
          </div>
        )}

        <p className="border-t border-border pt-3 text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{L.footer}</p>
      </div>
    </div>
  );
}

// ---------- 纸张版 ----------

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;

/** 容器比纸窄（手机）时的放大倍数：纸上 9.5pt 的正文在屏幕上显示为 12px */
const MIN_ZOOM = 12 / 9.5;

/**
 * A4 版面的 HTML 复刻（1px = 1pt），字号、行高、列宽、留白照 server/invoices/render.tsx，改那边时这里一起改。
 * 整张纸只放大、不缩小：容器比纸宽时铺满，比纸窄时在这一块里横向滚动，不裁掉内容。
 */
function PaperInvoice({ L, logoUrl, addressMissing }: ViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // 容器放得下整张纸就铺满宽度（向下取到千分位，纸宽不因小数误差超出容器）；放不下时按 MIN_ZOOM 显示，横向滚动
    const ro = new ResizeObserver(([entry]) => {
      const fit = Math.floor((entry.contentRect.width / PAGE_WIDTH) * 1000) / 1000;
      setZoom(fit >= 1 ? fit : MIN_ZOOM);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const placeholder = "text-neutral-500";

  return (
    <div
      ref={box}
      role="region"
      aria-label="发票纸张版面"
      tabIndex={0}
      data-hscroll="intended"
      className="focus-ring w-full overflow-x-auto overscroll-x-contain rounded-sm [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]"
    >
      <div className={cn("relative px-[48px] pt-[40px] pb-[72px] font-sans text-[9.5px] leading-[1.35] text-neutral-900 inset-ring inset-ring-border", PAPER)} style={{ width: PAGE_WIDTH, minHeight: PAGE_HEIGHT, zoom }}>
        <div className="mb-[16px] flex items-start justify-between gap-[16px]">
          <p className="text-[24px] leading-[1.2] font-semibold">{L.title}</p>
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 商户上传的文件，走鉴权下载接口，不经图片优化
            <img src={logoUrl} alt="发票 Logo" className="max-h-[48px] max-w-[160px] object-contain" />
          ) : (
            <span className={`flex h-[48px] w-[160px] items-center justify-center border border-dashed border-neutral-400 ${placeholder}`}>Logo</span>
          )}
        </div>
        <dl className="grid grid-cols-[120px_minmax(0,1fr)]">
          {L.meta.map((r) => (
            <div key={r.label} className="contents">
              <dt className="pr-[8px] font-semibold [overflow-wrap:anywhere]">{r.label}</dt>
              <dd className="[overflow-wrap:anywhere]">{r.value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-[20px] grid grid-cols-2">
          <div className="min-w-0 pr-[16px] [overflow-wrap:anywhere]">
            <p className={L.seller.name ? "font-semibold" : `font-semibold ${placeholder}`}>{L.seller.name ?? "法定主体名称"}</p>
            {L.seller.lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
            {addressMissing && <p className={placeholder}>地址</p>}
          </div>
          <div className="min-w-0 pr-[16px] [overflow-wrap:anywhere]">
            <p className="font-semibold">Bill to</p>
            <p>{L.billTo.name}</p>
            {L.billTo.lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </div>
        </div>
        <p className="mt-[24px] text-[15px] leading-[1.3] font-semibold">{L.headline}</p>
        {L.notes.map((n, i) => (
          <p key={i} className="mt-[8px] whitespace-pre-line [overflow-wrap:anywhere]">
            {n}
          </p>
        ))}
        <table className="mt-[20px] w-full border-collapse tabular-nums">
          <caption className="sr-only">Items</caption>
          <thead>
            <tr className="border-b border-neutral-900 text-[8.5px] whitespace-nowrap text-neutral-600">
              <th scope="col" className="pb-[6px] text-left font-normal">Description</th>
              <th scope="col" className="w-[40px] pb-[6px] text-right font-normal">Qty</th>
              <th scope="col" className="w-[88px] pb-[6px] text-right font-normal">Unit price</th>
              {L.taxColumn && <th scope="col" className="w-[44px] pb-[6px] text-right font-normal">Tax</th>}
              <th scope="col" className="w-[96px] pb-[6px] text-right font-normal">Amount</th>
            </tr>
          </thead>
          <tbody>
            {L.rows.map((r, i) => (
              <tr key={i} className="border-b border-neutral-300 align-top">
                <td className="py-[6px] pr-[8px] [overflow-wrap:anywhere]">
                  {r.description}
                  {r.detail && <span className="block text-[8.5px] text-neutral-600">{r.detail}</span>}
                </td>
                <td className="py-[6px] text-right whitespace-nowrap">{r.qty}</td>
                <td className="py-[6px] text-right whitespace-nowrap">{r.unitPrice}</td>
                {L.taxColumn && <td className="py-[6px] text-right whitespace-nowrap">{L.taxColumn}</td>}
                <td className="py-[6px] text-right whitespace-nowrap">{r.amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto w-[55%] tabular-nums">
          {L.totals.map((t, i) => (
            <div key={t.label} className={cn("flex justify-between gap-[12px] py-[4px]", i === 0 ? "pt-[8px]" : "border-t border-neutral-300", t.strong && "font-semibold")}>
              <dt className="min-w-0 [overflow-wrap:anywhere]">{t.label}</dt>
              <dd className="shrink-0 whitespace-nowrap">{t.value}</dd>
            </div>
          ))}
        </dl>
        {L.payments && (
          <div className="mt-[24px]">
            <p className="mb-[8px] text-[12px] font-semibold">Payment history</p>
            <table className="w-full border-collapse tabular-nums">
              <caption className="sr-only">Payment history</caption>
              <thead>
                <tr className="border-b border-neutral-900 text-[8.5px] whitespace-nowrap text-neutral-600">
                  <th scope="col" className="pb-[6px] text-left font-normal">Payment method</th>
                  <th scope="col" className="w-[120px] pb-[6px] text-left font-normal">Date</th>
                  <th scope="col" className="w-[96px] pr-[16px] pb-[6px] text-right font-normal">Amount paid</th>
                  <th scope="col" className="w-[130px] pb-[6px] text-left font-normal">{L.payments.refLabel}</th>
                </tr>
              </thead>
              <tbody>
                {L.payments.rows.map((p, i) => (
                  <tr key={i} className="border-b border-neutral-300 align-top">
                    <td className="py-[6px] pr-[8px] [overflow-wrap:anywhere]">{p.method}</td>
                    <td className="py-[6px] pr-[8px] whitespace-nowrap">{p.date}</td>
                    <td className="py-[6px] pr-[16px] text-right whitespace-nowrap">{p.amount}</td>
                    <td className="py-[6px] [overflow-wrap:anywhere]">{p.ref}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="absolute inset-x-[48px] bottom-[32px] flex justify-between gap-[16px] border-t border-neutral-300 pt-[8px] text-[8px] text-neutral-600">
          <span className="min-w-0 [overflow-wrap:anywhere]">{L.footer}</span>
          <span className="shrink-0">Page 1 of 1</span>
        </div>
      </div>
    </div>
  );
}
