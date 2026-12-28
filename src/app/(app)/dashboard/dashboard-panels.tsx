"use client";

// 看板各面板：只接 API-DASH-001 的响应渲染，口径说明写在面板上。
import { ArrowRightIcon, CircleCheckIcon, ClipboardCheckIcon, HeadsetIcon, MessagesSquareIcon, PencilLineIcon, StoreIcon, TriangleAlertIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { HintIcon } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MIN_SAMPLE, type DashboardPlatformMetric, type DashboardResponse, type Ratio } from "@/contracts/dashboard";
import { SHOPEE_KPIS } from "@/contracts/shops";
import { duration, inTz, kpiTarget, kpiValue, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Block, Insufficient, Kpi, KpiStrip, KpiStripSkeleton, Legend, STACK_BELOW_LG, STACK_BELOW_SM, SeriesSwatch, Vacant, stackLabels } from "./board-parts";
import { axes, num, pct, replyTime } from "./dashboard-lib";

export { Legend };

/** 面板里的单个指标（放在 <dl> 里）：标签、数字、说明三行 */
export function Metric({ label, value, note, className }: { label: React.ReactNode; value: React.ReactNode; note?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[13px] leading-5 font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl leading-8 font-semibold tracking-tight tabular-nums">{value}</dd>
      {note && <dd className="mt-1 text-xs leading-5 text-balance text-muted-foreground tabular-nums">{note}</dd>}
    </div>
  );
}

/** 比率；样本不足时写「数据不足」，不写 0% 或 100% */
function RateValue({ r }: { r: Ratio }) {
  const p = pct(r);
  return p === null ? <Insufficient /> : <>{p}%</>;
}

const insufficient = (r: Ratio) => `样本 ${r.den}，满 ${MIN_SAMPLE} 才计算`;

/** 摘要条的列数按自身宽度定：手机一列或两列，平板两列，桌面一行四格 */
const KPI_COLS = "grid-cols-1 @[22rem]:grid-cols-2 @4xl:grid-cols-4";

// ---------- 会话指标摘要 ----------

/** 会话指标条的列数：按外框宽度一列、两列、四列，每行排满 */
const SUMMARY_COLS = "grid-cols-1 @[22rem]:grid-cols-2 @4xl:grid-cols-4";

export function KpiSummarySkeleton() {
  return <KpiStripSkeleton cells={4} className={SUMMARY_COLS} />;
}

export function KpiSummary({ d }: { d: DashboardResponse }) {
  const k = d.kpis;
  const top = d.handoffReasons[0];
  return (
    <KpiStrip label="会话指标" className={SUMMARY_COLS}>
      <Kpi
        label="AI 独立解决"
        value={<RateValue r={k.aiResolved} />}
        note={k.aiResolved.rate === null ? insufficient(k.aiResolved) : `${num(k.aiResolved.num)} / ${num(k.aiResolved.den)} 段未经人工即结束`}
        hint={`分母是已结束的 AI 接待段（本期 ${num(k.aiResolved.den)} 段），未经人工即结束的算独立解决。`}
      />
      <Kpi
        label="人工首响平均"
        value={replyTime(k.firstReplyAvgSec)}
        note={`样本 ${num(k.firstReplySamples)} 段`}
        hint="买家等人工到首次人工回复，含平台后台回复；只累计工作时段。"
      />
      <Kpi
        label="12 小时回复率"
        value={<RateValue r={k.replied12h} />}
        note={k.replied12h.rate === null ? insufficient(k.replied12h) : `${num(k.replied12h.num)} / ${num(k.replied12h.den)} 段 12 小时内回复`}
        hint="买家首条消息后 12 小时内有回复的会话段占比；人工、AI 与平台后台回复都算。"
      />
      <Kpi
        label="转人工"
        value={`${num(k.handoffRate.num)} 段`}
        note={
          <>
            <span className="block">{k.handoffRate.rate === null ? insufficient(k.handoffRate) : `占 AI 接待段 ${pct(k.handoffRate)}%`}</span>
            {top && (
              <span className="block">
                最多：{top.label} {top.count} 段
              </span>
            )}
          </>
        }
      />
    </KpiStrip>
  );
}

// ---------- 会话段去向 ----------

const TREND_SERIES = [
  { key: "aiResolved", label: "AI 独立解决" },
  { key: "handedOff", label: "转人工" },
  { key: "shopilot", label: "Shopilot 回复" },
  { key: "platform", label: "平台后台回复" },
  { key: "pending", label: "未回复或进行中" },
] as const;

/**
 * 去向图的空态占图表的位置：面板被同排的会话指标撑高时（xl 并排），灰底跟着长满，
 * 图标与文字仍靠左、作为一组在其中垂直居中；面板没被撑高时就是一条矮空态。
 * 长满后面积大，底色减到六成，暗色下不成一整块深色。
 */
const TREND_VACANT = "grow xl:grid xl:grid-cols-[auto_minmax(0,1fr)] xl:content-center xl:bg-muted/60";

export function TrendPanel({ d, canConnect }: { d: DashboardResponse; canConnect: boolean }) {
  const colors = useBrandColors();
  const k = d.kpis;
  const perDay = k.segments / Math.max(1, d.period.days);
  return (
    <Block
      title="每日会话段去向"
      description="按会话段开始的日期"
      hint="每段只归一种去向，依次按 AI 独立解决、转人工、Shopilot 回复、平台后台回复判定。"
      className="flex flex-col"
    >
      {d.shopCount === 0 ? (
        <Vacant
          icon={StoreIcon}
          className={TREND_VACANT}
          title="还没有接入店铺"
          description="接入 Shopee 或 TikTok Shop 店铺后，买家消息开始计入数据。"
          action={
            canConnect && (
              <Button asChild variant="outline" size="sm">
                <Link href="/shops/connect">去接入店铺</Link>
              </Button>
            )
          }
        />
      ) : k.segments === 0 ? (
        <Vacant className={TREND_VACANT} icon={MessagesSquareIcon} title="这个范围内没有会话段" description="买家发来消息后开始一个会话段；接入时回补的历史会话不计入数据。" />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
              <span className="text-2xl leading-8 font-semibold tracking-tight">{num(k.segments)}</span>
              <span className="text-sm">会话段</span>
              <span className="ms-1 text-xs text-muted-foreground">日均 {perDay >= 10 || perDay === 0 ? num(Math.round(perDay)) : perDay.toFixed(1)}</span>
            </p>
            <Legend items={TREND_SERIES.map((s) => s.label)} />
          </div>
          {colors && (
            <BrandChart
              type="bar"
              height={300}
              label={`每日会话段按去向堆叠：${d.trend.filter((t) => t.segments > 0).map((t) => `${t.date} 共 ${t.segments} 段，${TREND_SERIES.map((s) => `${s.label} ${t[s.key]}`).join("，")}`).join("；")}`}
              data={{
                labels: d.trend.map((t) => inTz(`${t.date}T12:00:00Z`, "UTC", "MM-dd")),
                datasets: TREND_SERIES.map((s, i) => ({
                  label: s.label,
                  data: d.trend.map((t) => t[s.key]),
                  backgroundColor: i === 0 ? stripes(colors.series[0], colors.surface) : colors.series[i],
                  borderRadius: 4,
                  stack: "s",
                })),
              }}
              options={{
                interaction: { mode: "index", intersect: false },
                scales: axes(colors, { stacked: true }),
                plugins: { tooltip: { callbacks: { title: (items) => `${d.trend[items[0].dataIndex].date} · 共 ${d.trend[items[0].dataIndex].segments} 段` } } },
              }}
            />
          )}
        </>
      )}
    </Block>
  );
}

// ---------- 草稿处置 ----------

/**
 * 草稿处置的栅格，按面板自身宽度切，等待骨架共用：窄面板环图在上、图例在下、比率在后；
 * 够宽时环图与图例并排，两项比率在下；整行宽时三栏并排，比率一栏用竖线隔开。
 */
export const DRAFTS_COLS = "grid grid-cols-1 items-center gap-x-6 gap-y-4 @sm:grid-cols-[9rem_minmax(0,1fr)] @3xl:grid-cols-[9rem_minmax(0,16rem)_minmax(0,1fr)]";

export function DraftsPanel({ d, className }: { d: DashboardResponse; className?: string }) {
  const colors = useBrandColors();
  const dr = d.drafts;
  const slices = [
    { label: "原样发送", value: dr.sent },
    { label: "改后发送", value: dr.editedSent },
    { label: "忽略", value: dr.ignored },
    { label: "过期未处理", value: dr.expired },
  ];
  const adopted = dr.sent + dr.editedSent;
  const disposed = slices.reduce((n, x) => n + x.value, 0);
  // 图上没算进去的草稿，只在画了图时说明
  const uncharted = dr.generated > 0 && disposed > 0 && dr.other > 0;
  return (
    <Block title="辅助草稿处置" description={`${num(dr.generated)} 张辅助草稿，按生成日期统计`} className={cn("@container", className)}>
      {dr.generated === 0 ? (
        <Vacant icon={PencilLineIcon} title="这个范围内没有辅助草稿" description="接待模式为辅助草稿的店铺，AI 为买家消息起草回复，员工发送或忽略后计入这里。" />
      ) : disposed === 0 ? (
        <Vacant icon={PencilLineIcon} title="草稿都还没有处置" description={`${num(dr.other)} 张草稿还未处置、被新消息替代或发送失败；员工发送、忽略或草稿过期后计入这里。`} />
      ) : (
        <div className={DRAFTS_COLS}>
          {colors && (
            <BrandChart
              type="doughnut"
              height={144}
              label={`草稿处置：${slices.map((s) => `${s.label} ${s.value}`).join("，")}`}
              data={{
                labels: slices.map((s) => s.label),
                datasets: [{ data: slices.map((s) => s.value), backgroundColor: slices.map((_, i) => (i === 0 ? stripes(colors.series[0], colors.surface) : colors.series[i])), borderWidth: 2, borderColor: colors.raised }],
              }}
              options={{ cutout: "62%" }}
            />
          )}
          {/* 图例栏封顶 16rem：环图与图例并排的两栏版式里，数字不被推到离标签很远的右端 */}
          <ul aria-label="图例" className="flex flex-col gap-2 text-sm @sm:max-w-64">
            {slices.map((s, i) => (
              <li key={s.label} className="flex items-center gap-2">
                <SeriesSwatch index={i} />
                <span className="min-w-0 flex-1">{s.label}</span>
                <span className="font-medium tabular-nums">{num(s.value)}</span>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-t border-border pt-4 @sm:col-span-2 @lg:grid-cols-2 @3xl:col-span-1 @3xl:grid-cols-1 @3xl:content-center @3xl:self-stretch @3xl:border-t-0 @3xl:border-s @3xl:ps-6 @3xl:pt-0 @5xl:grid-cols-2">
            <div className="min-w-0">
              <dt className="flex items-center gap-1.5 text-[13px] leading-5 font-medium text-muted-foreground">
                采纳率
                <HintIcon label="采纳率的算法">采纳率 =（原样 + 改后）/（原样 + 改后 + 忽略）</HintIcon>
              </dt>
              <dd className="text-lg leading-7 font-semibold tabular-nums">
                <RateValue r={dr.adoptionRate} />
              </dd>
              <dd className="type-note text-balance tabular-nums">
                {num(adopted)} / {num(dr.adoptionRate.den)} 张{dr.adoptionRate.rate === null && `，${insufficient(dr.adoptionRate)}`}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="flex items-center gap-1.5 text-[13px] leading-5 font-medium text-muted-foreground">
                被改写率
                <HintIcon label="被改写率的算法">被改写率 = 改后 /（原样 + 改后）</HintIcon>
              </dt>
              <dd className="text-lg leading-7 font-semibold tabular-nums">
                <RateValue r={dr.editRate} />
              </dd>
              <dd className="type-note text-balance tabular-nums">
                {num(dr.editedSent)} / {num(adopted)} 张{dr.editRate.rate === null && `，${insufficient(dr.editRate)}`}
              </dd>
            </div>
          </dl>
        </div>
      )}
      {/* 口径脚注收成一组：贴在图或空态下面，两条之间只隔 2px，读作同一段补充说明 */}
      {(uncharted || dr.shadow > 0) && (
        <div className="mt-3 flex flex-col gap-0.5 text-xs leading-5 text-balance text-muted-foreground tabular-nums">
          {uncharted && <p>另有 {num(dr.other)} 张还未处置、被新消息替代或发送失败，不计入上图。</p>}
          {dr.shadow > 0 && <p>影子回复 {num(dr.shadow)} 份：只给管理员、组长看，不发送，不计入采纳率</p>}
        </div>
      )}
    </Block>
  );
}

// ---------- 平台口径 ----------

const fmtRate = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Number(v.toFixed(2))}%`);

function MetricStatus({ m }: { m: DashboardPlatformMetric }) {
  if (m.status === "met")
    return (
      <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-(--console-text-success)">
        <CircleCheckIcon className="size-3.5 text-(--semantic-color-feedback-success)" aria-hidden="true" />
        达标
      </span>
    );
  if (m.status === "below")
    return (
      <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-(--console-text-warning)">
        <TriangleAlertIcon className="size-3.5 text-(--semantic-color-feedback-warning)" aria-hidden="true" />
        低于目标
      </span>
    );
  return <span className="text-xs whitespace-nowrap text-muted-foreground">{m.status === "not_returned" ? "接口未返回" : m.status === "no_data" ? "无数据" : "—"}</span>;
}

const PLATFORM_COLS = { shopee: ["回复率", "目标", "状态"], tiktok: ["回复率", "响应", "满意", "会话", "转化", "客服成交"] } as const;

type PlatformRows = Pick<DashboardResponse, "platformMetrics">;

/** 一个平台的回复表现：说明、口径与表格，外框由调用方给 */
export function platformBlock(d: PlatformRows, platform: "shopee" | "tiktok", tz: string) {
  const rows = d.platformMetrics.filter((m) => m.platform === platform);
  const basis = rows.find((r) => r.basis)?.basis;
  const times = rows.map((r) => r.metricsAt).filter((t): t is string => !!t);
  const latest = times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
  const shopee = platform === "shopee";
  const cols: readonly string[] = shopee ? PLATFORM_COLS.shopee : PLATFORM_COLS.tiktok;
  return {
    description: rows.length > 0 ? (latest ? `更新于 ${inTz(latest, tz)}，每小时刷新` : "还没有取到平台数据，每小时刷新") : undefined,
    hint: shopee ? `回复率取${basis ?? "账户健康当期值，不随周期变化"}；目标由平台按店给出。` : `回复率 = ${basis ?? "24 小时内首次响应的会话占比"}。转化率是平台算的潜在买家里成交的占比；客服成交是买家在客服回复后 7 天内下单的成交额。`,
    children:
      rows.length === 0 ? (
        <Vacant icon={StoreIcon} title={`范围内没有 ${shopee ? "Shopee" : "TikTok Shop"} 店铺`} />
      ) : (
        <div className="@container -mx-2">
          <Table className={STACK_BELOW_SM} style={stackLabels(cols)}>
            <TableHeader>
              <TableRow>
                <TableHead>店铺</TableHead>
                {cols.map((c) => (
                  <TableHead key={c} numeric={c !== "状态"}>
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.shopId} className="h-11">
                  <TableCell className="max-w-56 whitespace-normal [overflow-wrap:anywhere]">{m.shopName}</TableCell>
                  <TableCell numeric>{fmtRate(m.value)}</TableCell>
                  {shopee ? (
                    <>
                      <TableCell numeric>{typeof m.target === "number" ? `≥ ${m.target}%` : "—"}</TableCell>
                      <TableCell>
                        <MetricStatus m={m} />
                      </TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell numeric>{m.responseTimeMins === null || m.responseTimeMins === undefined ? "—" : `${m.responseTimeMins} 分`}</TableCell>
                      <TableCell numeric>{fmtRate(m.satisfaction)}</TableCell>
                      <TableCell numeric>{m.sessions === null || m.sessions === undefined ? "—" : num(m.sessions)}</TableCell>
                      <TableCell numeric>{fmtRate(m.conversionRate)}</TableCell>
                      <TableCell numeric>{m.csGuidedGmv === null || m.csGuidedGmv === undefined ? "—" : m.currency ? money(m.csGuidedGmv, m.currency) : num(m.csGuidedGmv)}</TableCell>
                    </>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ),
  };
}

export function PlatformPanel({ d, platform, tz }: { d: PlatformRows; platform: "shopee" | "tiktok"; tz: string }) {
  return <Block title={platform === "shopee" ? "Shopee · 平台口径" : "TikTok Shop · 平台口径"} {...platformBlock(d, platform, tz)} />;
}

const KPI_COLS_SHOPEE = SHOPEE_KPIS.map((k) => k.label);

/** Shopee 店铺表现：同一次账户健康返回里的店铺评分、迟发率等，每格当期值 + 平台目标，没达标的标警示色 */
export function shopeeKpiBlock(d: PlatformRows) {
  const rows = d.platformMetrics.filter((m) => m.platform === "shopee");
  const fetched = rows.some((m) => Object.keys(m.kpis ?? {}).length > 0);
  const failed = rows.reduce((n, m) => n + SHOPEE_KPIS.filter((k) => m.kpis?.[k.key]?.met === false).length, 0);
  return {
    description: !fetched ? "还没有取到店铺表现，每小时刷新" : failed > 0 ? `${failed} 项低于平台目标` : "没有低于平台目标的项",
    hint: "取自 Shopee 账户健康的当期值，与平台回复率同一次同步；目标由平台按店给出，低于目标的标警示色。严重违规商品是禁售、仿冒侵权、垃圾商品的件数。",
    children: (
      <div className="@container -mx-2">
        <Table className={STACK_BELOW_LG} style={stackLabels(KPI_COLS_SHOPEE)}>
          <TableHeader>
            <TableRow>
              <TableHead>店铺</TableHead>
              {KPI_COLS_SHOPEE.map((c) => (
                <TableHead key={c} numeric>
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.shopId}>
                <TableCell className="max-w-56 whitespace-normal [overflow-wrap:anywhere]">{m.shopName}</TableCell>
                {SHOPEE_KPIS.map(({ key }) => {
                  const k = m.kpis?.[key];
                  const target = kpiTarget(k);
                  return (
                    <TableCell key={key} numeric>
                      <span className={cn("inline-flex items-center gap-1 font-medium", k?.met === false && "text-(--console-text-warning)")}>
                        {k?.met === false && <TriangleAlertIcon className="size-3.5 text-(--semantic-color-feedback-warning)" aria-hidden="true" />}
                        {kpiValue(k)}
                        {k?.met === false && <span className="sr-only">，低于目标</span>}
                      </span>
                      {target && <span className="block text-xs text-muted-foreground">目标 {target}</span>}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    ),
  };
}

export function ShopeeKpiPanel({ d }: { d: PlatformRows }) {
  return d.platformMetrics.some((m) => m.platform === "shopee") ? <Block title="Shopee · 店铺表现" {...shopeeKpiBlock(d)} /> : null;
}

// ---------- 转人工原因 ----------

/** 转人工的 AI 接待段按原因（每段取最后一次转人工的原因），在「问题与转人工原因」面板的「转人工的」视图里显示 */
export function HandoffReasonsChart({ rows }: { rows: DashboardResponse["handoffReasons"] }) {
  const colors = useBrandColors();
  const total = rows.reduce((s, r) => s + r.count, 0);
  if (total === 0) return <Vacant icon={HeadsetIcon} title="这个范围内没有转人工的会话段" description="AI 接待中的会话因关键词、置信度低、买家要求人工等原因交给人工时计入。" />;
  return (
    colors && (
      <BrandChart
        type="bar"
        height={Math.max(140, rows.length * 36 + 40)}
        label={`转人工原因：${rows.map((r) => `${r.label} ${r.count} 段`).join("，")}`}
        data={{
          labels: rows.map((r) => r.label),
          datasets: [{ label: "会话段", data: rows.map((r) => r.count), backgroundColor: colors.series[0], barPercentage: 0.7 }],
        }}
        options={{ indexAxis: "y", scales: axes(colors, { horizontal: true }) }}
      />
    )
  );
}

// ---------- 按人统计 ----------

function RateCell({ r }: { r: Ratio }) {
  if (r.den === 0) return <span className="text-muted-foreground">—</span>;
  const p = pct(r);
  return p === null ? <span className="text-xs text-muted-foreground">数据不足</span> : <>{p}%</>;
}

const PEOPLE_COLS = ["会话段", "首响平均", "12 小时回复", "转交率", "工单按时"] as const;

export function PeoplePanel({ d, canSeeTeam }: { d: DashboardResponse; canSeeTeam: boolean }) {
  return (
    <Block
      level={3}
      title="按人统计"
      description="按会话段首个认领人统计"
      hint={`首响与 12 小时回复率只算本人在 Shopilot 的回复，平台接口不暴露子账号。首响只累计工作时段，工作时间外开始、上班前已回复的段不计入；比率的分母不足 ${MIN_SAMPLE} 时显示「数据不足」。`}
      actions={
        canSeeTeam && (
          <Button asChild variant="outline" size="sm">
            <Link href="/team">
              <ArrowRightIcon />
              团队与权限
            </Link>
          </Button>
        )
      }
    >
      {d.people.length === 0 ? (
        <Vacant icon={UsersIcon} title="这个范围内还没有人工处理" description="成员认领会话、转交会话或解决工单后出现在这里。" />
      ) : (
        <div className="@container -mx-2">
            <Table className={STACK_BELOW_LG} style={stackLabels(PEOPLE_COLS)}>
              <TableHeader>
                <TableRow>
                  <TableHead>客服</TableHead>
                  {PEOPLE_COLS.map((c) => (
                    <TableHead key={c} numeric>
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.people.map((p) => (
                  <TableRow key={p.membershipId} className="h-12">
                    <TableCell className="whitespace-normal">
                      <span className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--semantic-color-dashboard-purple-soft) text-xs font-semibold text-(--semantic-color-dashboard-purple-text)"
                        >
                          {Array.from(p.name)[0]}
                        </span>
                        <span className="min-w-0 max-w-56 [overflow-wrap:anywhere]">{p.name}</span>
                      </span>
                    </TableCell>
                    <TableCell numeric>{num(p.segments)}</TableCell>
                    <TableCell numeric>{replyTime(p.firstReplyAvgSec)}</TableCell>
                    <TableCell numeric>
                      <RateCell r={p.replied12h} />
                    </TableCell>
                    <TableCell numeric>
                      <RateCell r={p.transferRate} />
                    </TableCell>
                    <TableCell numeric>
                      <RateCell r={p.ticketsOnTimeRate} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
        </div>
      )}
    </Block>
  );
}

// ---------- 工单 ----------

export function TicketStats({ d }: { d: DashboardResponse }) {
  const t = d.tickets;
  const noDue = t.noDue > 0 ? `；无时限 ${num(t.noDue)} 张不计` : "";
  return (
    <KpiStrip label="工单指标" className={KPI_COLS}>
      <Kpi label="未结" value={`${num(t.open)} 张`} note={`6 小时内到期 ${t.due6h} · 已超时 ${t.overdue}`} />
      <Kpi
        label="按时完成率"
        value={<RateValue r={t.onTimeRate} />}
        note={t.onTimeRate.rate === null ? `已解决 ${num(t.resolved)} 张，${insufficient(t.onTimeRate)}${noDue}` : `已解决 ${num(t.resolved)} 张，按时 ${num(t.onTimeRate.num)} 张${noDue}`}
      />
      <Kpi label="解决时长中位" value={t.resolveMedianSec === null ? "—" : duration(t.resolveMedianSec)} hint="从建单到已解决。" />
      <Kpi label="超时后被平台自动处理" value={`${num(t.platformAutoHandled)} 次`} hint="Shopilot 推断：截止后由平台事件解决。" />
    </KpiStrip>
  );
}

const TYPE_SERIES = [
  { key: "onTime", label: "按时" },
  { key: "lateMerchant", label: "超商户时限" },
  { key: "latePlatform", label: "超平台截止" },
  { key: "noDue", label: "无时限" },
] as const;

export function TicketTypesPanel({ d }: { d: DashboardResponse }) {
  const colors = useBrandColors();
  const rows = d.tickets.byType;
  return (
    <Block
      level={3}
      title="按类型的时限达成"
      description={`已解决 ${num(d.tickets.resolved)} 张`}
      hint="平台类型按平台截止算，手动类型按商户时限算，没有截止时间的单列。"
      actions={rows.length > 0 && <Legend items={TYPE_SERIES.map((s) => s.label)} />}
    >
      {rows.length === 0 ? (
        <Vacant icon={ClipboardCheckIcon} title="这个范围内没有解决的工单" description="工单改为已解决后，按类型统计是否在时限内完成。" />
      ) : (
        colors && (
          <BrandChart
            type="bar"
            height={Math.max(140, rows.length * 40 + 40)}
            label={`已解决工单按类型的时限达成：${rows.map((r) => `${r.label} 按时 ${r.onTime}，超商户时限 ${r.lateMerchant}，超平台截止 ${r.latePlatform}，无时限 ${r.noDue}`).join("；")}`}
            data={{
              labels: rows.map((r) => r.label),
              datasets: TYPE_SERIES.map((s, i) => ({
                label: s.label,
                data: rows.map((r) => r[s.key]),
                backgroundColor: i === 0 ? stripes(colors.series[0], colors.surface) : colors.series[i],
                borderRadius: 4,
                barPercentage: 0.7,
                stack: "s",
              })),
            }}
            options={{ indexAxis: "y", interaction: { mode: "index", intersect: false }, scales: axes(colors, { horizontal: true, stacked: true }) }}
          />
        )
      )}
    </Block>
  );
}
