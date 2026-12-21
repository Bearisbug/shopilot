"use client";

// 突增专题与买家原话的展示（FLOW-VOC）：站内「专题与分享」和免登录分享网页共用，只照契约里的定稿快照渲染，不取数、不放内部链接。
// 结论按生成时的数字写成一段话：单品看同类目有没有一起升、转人工变化；整列偏高写「N 个产品里 M 个一起升」；发货量不够时按段数口径写。
import { BrandChart, useBrandColors } from "@/components/charts/chart";
import { Facts } from "@/components/common/facts";
import { cn } from "@/lib/utils";
import { VOC_HANDOFF_UP_PP, VOC_SHARE_TO_LABEL, VOC_SPIKE, VOC_TEAM_LABEL, ofName, type VocQuote, type VocReportSnapshot, type VocShareTo, type VocTeam, type VocTrendPoint } from "@/contracts/voc";

const num = (n: number) => n.toLocaleString("zh-CN");
/** 问题率（‰）一位小数 */
export const permille = (n: number) => n.toFixed(1);
/** 0–1 的比例写成百分数 */
export const percent = (n: number) => `${Math.round(n * 100)}%`;
export { ofName };
/** 团队与「发给谁」：契约给的是键时换成中文，已经是中文的原样显示 */
export const teamText = (x: string) => VOC_TEAM_LABEL[x as VocTeam] ?? x;
export const shareToText = (x: string) => VOC_SHARE_TO_LABEL[x as VocShareTo] ?? x;
export const PLATFORM_LABEL = { shopee: "Shopee", tiktok: "TikTok" } as const;
/** 发到店外的原话遮掉了哪些信息（和服务端遮蔽的范围一致） */
export const MASKED_TEXT = "原文已遮掉姓名、订单号、电话、地址、邮箱";

/** 专题标题：「专题分析：产品 的 类别」，全部产品那条写「全部产品」 */
export const reportTitle = (s: VocReportSnapshot) => `专题分析：${ofName(s.productName ?? "全部产品", s.categoryName)}`;

/** 结论：一段话写清这条突增有多大、是不是这个产品自己的问题、AI 接不接得住 */
export function conclusion(s: VocReportSnapshot): string {
  const sp = s.spike;
  const base = VOC_SPIKE.baseline;
  const times = sp.ratio === null ? `前 ${base} 周几乎没有这类问题` : `是 ${sp.ratio.toFixed(1)} 倍`;
  const level =
    sp.basis === "rate" && sp.rate !== null && sp.baseRate !== null
      ? `问题率 ${permille(sp.rate)}‰（每千单发货），前 ${base} 周平均 ${permille(sp.baseRate)}‰，${times}，共 ${num(sp.count)} 段会话。`
      : `这周 ${num(sp.count)} 段会话，前 ${base} 周平均 ${permille(sp.base)} 段，${times}；发货量不够算问题率，按段数判。`;
  const parts: string[] = [];
  if (sp.spread?.column) {
    parts.push(`${sp.spread.of} 个产品里 ${sp.spread.up} 个的「${s.categoryName}」一起升，合计${level}`);
    parts.push("整列一起升，多半是活动、物流商或平台规则变了，不是哪个产品的问题。");
  } else {
    parts.push(`${ofName(s.productName ?? "全部产品", `「${s.categoryName}」`)}${level}`);
    if (sp.productId === null && sp.spread) parts.push(`${sp.spread.of} 个产品里 ${sp.spread.up} 个这周也升了。`);
    if (sp.productId !== null && sp.peers)
      parts.push(
        sp.peers.up
          ? `同类目其他型号也升了（${permille(sp.peers.rate)}‰，前 ${base} 周 ${permille(sp.peers.base)}‰），不只是这个产品的问题。`
          : `同类目其他型号 ${permille(sp.peers.rate)}‰，没有一起升，是这个产品自己的问题。`,
      );
  }
  const ho = sp.handoff;
  if (ho && ho.base !== null) {
    const up = (ho.now - ho.base) * 100 >= VOC_HANDOFF_UP_PP;
    parts.push(ho.now > ho.base ? `转人工比例从 ${percent(ho.base)} 升到 ${percent(ho.now)}${up ? "，明显升了：AI 答不上来" : ""}。` : `转人工比例 ${percent(ho.now)}，前 ${base} 周 ${percent(ho.base)}。`);
  }
  return parts.join("");
}

function Line({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <svg viewBox="0 0 16 10" className="h-2.5 w-4 shrink-0" aria-hidden="true">
      <line x1="0" y1="5" x2="16" y2="5" stroke={color} strokeWidth="2" strokeDasharray={dashed ? "4 3" : undefined} />
    </svg>
  );
}

/** 近几周趋势：本品问题率、同类目其他型号平均、突增线（基线 × 倍数）；整段算不了问题率时改画段数 */
export function SpikeTrend({ trend, name }: { trend: VocTrendPoint[]; name: string }) {
  const colors = useBrandColors();
  const byRate = trend.some((p) => p.rate !== null);
  const hasPeers = byRate && trend.some((p) => p.peers !== null);
  const hasLine = byRate && trend.some((p) => p.line !== null);
  const unit = byRate ? "‰" : " 段";
  const value = (p: VocTrendPoint) => (byRate ? p.rate : p.count);
  const label = `${name} 近 ${trend.length} 周${byRate ? "问题率" : "段数"}：${trend.map((p) => `${p.start} 那周 ${value(p) === null ? "算不了" : `${byRate ? permille(value(p) ?? 0) : value(p)}${unit}`}`).join("，")}`;
  if (!trend.length) return null;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      {colors && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Line color={colors.series[0]} />
            {byRate ? name : `${name}（段数，发货量不够算问题率）`}
          </span>
          {hasPeers && (
            <span className="inline-flex items-center gap-1.5">
              <Line color={colors.muted} />
              同类目其他型号平均
            </span>
          )}
          {hasLine && (
            <span className="inline-flex items-center gap-1.5">
              <Line color={colors.error} dashed />
              突增线（{VOC_SPIKE.multiple} 倍基线）
            </span>
          )}
        </div>
      )}
      <BrandChart
        type="line"
        height={200}
        label={label}
        data={{
          labels: trend.map((p) => p.label),
          datasets: [
            { label: name, data: trend.map(value), borderColor: colors?.link, backgroundColor: colors?.link, borderWidth: 2, pointRadius: 3, tension: 0.25, spanGaps: false },
            ...(hasPeers ? [{ label: "同类目其他型号平均", data: trend.map((p) => p.peers), borderColor: colors?.muted, backgroundColor: colors?.muted, borderWidth: 1.5, pointRadius: 2, tension: 0.25, spanGaps: false }] : []),
            ...(hasLine ? [{ label: "突增线", data: trend.map((p) => p.line), borderColor: colors?.error, backgroundColor: colors?.error, borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0, tension: 0 }] : []),
          ],
        }}
        options={{
          interaction: { mode: "index", intersect: false },
          // 传了 scales 会整块替换默认坐标轴，这里照默认样式写全；问题率的刻度要能带小数
          scales: {
            x: { grid: { display: false }, border: { display: false }, ticks: { color: colors?.muted, font: { size: 12 } } },
            y: { beginAtZero: true, grid: { color: colors?.border }, border: { display: false }, ticks: { color: colors?.muted, font: { size: 12 }, precision: byRate ? undefined : 0 } },
          },
          plugins: { tooltip: { callbacks: { title: (items) => `${trend[items[0].dataIndex].start} 那周`, label: (c) => `${c.dataset.label}：${c.parsed.y === null ? "—" : `${byRate ? permille(c.parsed.y) : c.parsed.y}${unit}`}` } } },
        }}
      />
    </div>
  );
}

/** 一句买家原话：原文、译文，下面一行平台、市场、日期；不带会话链接 */
export function QuoteList({ quotes, empty = "这段时间没有能引用的原话。" }: { quotes: VocQuote[]; empty?: string }) {
  if (!quotes.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid divide-y divide-border">
      {quotes.map((q, i) => (
        <li key={i} className="grid gap-1.5 py-3 first:pt-0 last:pb-0 print:break-inside-avoid">
          <blockquote className="border-l-2 border-(--semantic-color-dashboard-pink-solid) pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
            <p>{q.text}</p>
            {q.translation && q.translation !== q.text && <p className="mt-1 text-muted-foreground">{q.translation}</p>}
          </blockquote>
          <p className="pl-3.5 text-xs text-muted-foreground tabular-nums">
            <Facts items={[PLATFORM_LABEL[q.platform], q.market, q.date]} />
          </p>
        </li>
      ))}
    </ul>
  );
}

function Block({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("grid min-w-0 content-start gap-2", className)}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** 建议的只读列表 */
export function AdviceList({ advice }: { advice: string[] }) {
  if (!advice.length) return <p className="text-sm text-muted-foreground">没有写建议。</p>;
  return (
    <ol className="grid list-decimal gap-1 pl-5 text-sm leading-relaxed marker:text-muted-foreground">
      {advice.map((a, i) => (
        <li key={i} className="[overflow-wrap:anywhere]">
          {a}
        </li>
      ))}
    </ol>
  );
}

/** 专题正文：结论 → 趋势或一起升的产品 → 集中在哪 → 买家原话 → 建议（建议由调用方给：站内可编辑，分享网页只读） */
export function SpikeReportContent({ snapshot: s, advice }: { snapshot: VocReportSnapshot; advice: React.ReactNode }) {
  const column = s.spike.productId === null && Boolean(s.products?.length);
  const base = VOC_SPIKE.baseline;
  return (
    <div className="grid gap-5">
      <Block title="结论">
        <p className="max-w-[84ch] text-sm leading-relaxed text-pretty tabular-nums">{conclusion(s)}</p>
      </Block>
      {column ? (
        <Block title="哪些产品一起升">
          <ul className="grid gap-1 text-sm tabular-nums">
            {s.products?.map((p, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-4">
                <span className={cn("min-w-0 [overflow-wrap:anywhere]", p.up && "font-medium")}>
                  {p.name}
                  {p.up && <span className="ml-2 text-xs font-normal text-(--console-text-warning)">一起升</span>}
                </span>
                <span className={p.up ? "font-medium" : "text-muted-foreground"}>
                  {p.rate === null ? "发货量不够，算不了" : `${permille(p.rate)}‰`}
                  {p.base !== null && `，前 ${base} 周 ${permille(p.base)}‰`}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      ) : (
        s.spike.trend.length > 0 && (
          <Block title={`近 ${s.spike.trend.length} 周`}>
            <SpikeTrend trend={s.spike.trend} name={s.productName ?? "全部产品"} />
          </Block>
        )
      )}
      {s.concentration && s.concentration.length > 0 && (
        <Block title="集中在哪">
          <p className="text-sm tabular-nums">
            {s.concentration.map((x) => `${x.name} ${num(x.count)} 段${x.usual === null ? "" : `（平时约 ${num(Math.round(x.usual))} 段）`}`).join("；")}。
          </p>
        </Block>
      )}
      <Block title="买家原话">
        <QuoteList quotes={s.quotes} />
      </Block>
      <Block title="建议">{advice}</Block>
    </div>
  );
}
