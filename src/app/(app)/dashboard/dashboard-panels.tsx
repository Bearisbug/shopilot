"use client";

// 看板各面板：只接 API-DASH-001 的响应渲染，口径说明写在面板上。
import {
  ArrowRightIcon,
  BotIcon,
  ChartColumn,
  CircleCheckIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  HeadsetIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  Music2Icon,
  PencilLineIcon,
  ShoppingBagIcon,
  StoreIcon,
  TimerIcon,
  TriangleAlertIcon,
  UsersIcon,
  ZapIcon,
} from "lucide-react";
import Link from "next/link";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MIN_SAMPLE, type DashboardPlatformMetric, type DashboardResponse, type Ratio } from "@/contracts/dashboard";
import { duration, inTz } from "@/lib/format";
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

/**
 * 会话指标的版式，摘要与它的等待骨架共用。xl 以下是通栏摘要条，列数按自身宽度一、二、四列；
 * xl 起排在去向图右侧、与它同高：
 * - cols：四列那一档只在 xl 以下生效，右栏再宽也是两列成 2×2；说明行吃掉剩余高度（auto auto 1fr 按排重复），
 *   上下两排等高，标签、数字、说明仍连在一起靠上；
 * - frame：外框成纵向 flex，栅格长满所在的行；
 * - cell：格内边距与面板一致（20px），标签行和去向图的标题行在同一条顶线上。
 */
const SUMMARY = {
  frame: "xl:flex xl:flex-col",
  cols: "grid-cols-1 @[22rem]:grid-cols-2 @4xl:max-xl:grid-cols-4 xl:grow xl:auto-rows-[auto_auto_1fr]",
  cell: "xl:p-5",
};

export function KpiSummarySkeleton({ className }: { className?: string }) {
  return <KpiStripSkeleton cells={4} frameClassName={cn(SUMMARY.frame, className)} className={SUMMARY.cols} cellClassName={SUMMARY.cell} />;
}

export function KpiSummary({ d, className }: { d: DashboardResponse; className?: string }) {
  const k = d.kpis;
  const top = d.handoffReasons[0];
  return (
    <KpiStrip label="会话指标" frameClassName={cn(SUMMARY.frame, className)} className={SUMMARY.cols}>
      <Kpi
        className={SUMMARY.cell}
        icon={BotIcon}
        hue="purple"
        label="AI 独立解决"
        value={<RateValue r={k.aiResolved} />}
        note={
          <>
            <span className="block">{k.aiResolved.rate === null ? insufficient(k.aiResolved) : `${num(k.aiResolved.num)} 段，未经人工即结束`}</span>
            <span className="block">分母：已结束的 AI 接待段 {num(k.aiResolved.den)}</span>
          </>
        }
      />
      <Kpi
        className={SUMMARY.cell}
        icon={TimerIcon}
        hue="blue"
        label="人工首响平均"
        value={replyTime(k.firstReplyAvgSec)}
        note={
          <>
            <span className="block">买家等人工到首次人工回复，含平台后台回复</span>
            <span className="block">只累计工作时段 · 样本 {num(k.firstReplySamples)} 段</span>
          </>
        }
      />
      <Kpi
        className={SUMMARY.cell}
        icon={MessageCircleIcon}
        hue="teal"
        label="12 小时回复率"
        value={<RateValue r={k.replied12h} />}
        note={
          <>
            <span className="block">{k.replied12h.rate === null ? insufficient(k.replied12h) : `${num(k.replied12h.num)} / ${num(k.replied12h.den)} 段在买家首条消息后 12 小时内回复`}</span>
            <span className="block">人工、AI 与平台后台回复都算</span>
          </>
        }
      />
      <Kpi
        className={SUMMARY.cell}
        icon={HeadsetIcon}
        hue="orange"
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

export function TrendPanel({ d, canConnect, className }: { d: DashboardResponse; canConnect: boolean; className?: string }) {
  const colors = useBrandColors();
  const k = d.kpis;
  const perDay = k.segments / Math.max(1, d.period.days);
  return (
    <Block
      icon={ChartColumn}
      title="每日会话段去向"
      description="按会话段开始的日期；依次按 AI 独立解决、转人工、Shopilot 回复、平台后台回复判定"
      className={cn("flex flex-col", className)}
    >
      {d.shopCount === 0 ? (
        <Vacant
          className={TREND_VACANT}
          icon={StoreIcon}
          title="还没有接入店铺"
          description="接入 Shopee 或 TikTok Shop 店铺后，买家消息开始计入看板。"
          action={
            canConnect && (
              <Button asChild variant="outline" size="sm">
                <Link href="/shops/connect">去接入店铺</Link>
              </Button>
            )
          }
        />
      ) : k.segments === 0 ? (
        <Vacant className={TREND_VACANT} icon={MessagesSquareIcon} title="这个范围内没有会话段" description="买家发来消息后开始一个会话段；接入时回补的历史会话不计入看板。" />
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
    <Block icon={PencilLineIcon} title="辅助草稿处置" description={`${num(dr.generated)} 张辅助草稿，按生成日期统计`} className={cn("@container", className)}>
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
              <dt className="text-[13px] leading-5 font-medium text-muted-foreground">采纳率</dt>
              <dd className="text-lg leading-7 font-semibold tabular-nums">
                <RateValue r={dr.adoptionRate} />
              </dd>
              <dd className="text-xs leading-5 text-balance text-muted-foreground tabular-nums">
                采纳率 =（原样 + 改后）/（原样 + 改后 + 忽略）= {num(adopted)} / {num(dr.adoptionRate.den)}
                {dr.adoptionRate.rate === null ? `，${insufficient(dr.adoptionRate)}` : ` = ${pct(dr.adoptionRate)}%`}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[13px] leading-5 font-medium text-muted-foreground">被改写率</dt>
              <dd className="text-lg leading-7 font-semibold tabular-nums">
                <RateValue r={dr.editRate} />
              </dd>
              <dd className="text-xs leading-5 text-balance text-muted-foreground tabular-nums">
                被改写率 = 改后 /（原样 + 改后）= {num(dr.editedSent)} / {num(adopted)}
                {dr.editRate.rate === null ? `，${insufficient(dr.editRate)}` : ` = ${pct(dr.editRate)}%`}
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

const PLATFORM_COLS = { shopee: ["回复率", "目标", "状态"], tiktok: ["回复率", "响应", "满意", "会话"] } as const;

export function PlatformPanel({ d, platform, tz }: { d: DashboardResponse; platform: "shopee" | "tiktok"; tz: string }) {
  const rows = d.platformMetrics.filter((m) => m.platform === platform);
  const basis = rows.find((r) => r.basis)?.basis;
  const times = rows.map((r) => r.metricsAt).filter((t): t is string => !!t);
  const latest = times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
  const shopee = platform === "shopee";
  const cols: readonly string[] = shopee ? PLATFORM_COLS.shopee : PLATFORM_COLS.tiktok;
  return (
    <Block
      icon={shopee ? ShoppingBagIcon : Music2Icon}
      hue={shopee ? "orange" : "cyan"}
      title={shopee ? "Shopee · 平台口径" : "TikTok Shop · 平台口径"}
      description={
        <>
          {shopee ? `${basis ?? "账户健康当期值，不随周期变化"}；目标由平台按店给出` : `回复率 = ${basis ?? "24 小时内首次响应的会话占比"}`}
          {rows.length > 0 && (
            <>
              <br />
              {latest ? `更新于 ${inTz(latest, tz)} · 每小时刷新` : "还没有取到平台数据 · 每小时刷新"}
            </>
          )}
        </>
      }
    >
      {rows.length === 0 ? (
        <Vacant icon={StoreIcon} title={`范围内没有 ${shopee ? "Shopee" : "TikTok Shop"} 店铺`} />
      ) : (
        <div className="@container -mx-2">
          <Table className={STACK_BELOW_SM} style={stackLabels(cols)}>
            <TableHeader>
              <TableRow>
                <TableHead>店铺</TableHead>
                {cols.map((c) => (
                  <TableHead key={c} className={c === "状态" ? undefined : "text-right"}>
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.shopId} className="h-11">
                  <TableCell className="max-w-56 whitespace-normal [overflow-wrap:anywhere]">{m.shopName}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtRate(m.value)}</TableCell>
                  {shopee ? (
                    <>
                      <TableCell className="text-right tabular-nums">{typeof m.target === "number" ? `≥ ${m.target}%` : "—"}</TableCell>
                      <TableCell>
                        <MetricStatus m={m} />
                      </TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell className="text-right tabular-nums">{m.responseTimeMins === null || m.responseTimeMins === undefined ? "—" : `${m.responseTimeMins} 分`}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtRate(m.satisfaction)}</TableCell>
                      <TableCell className="text-right tabular-nums">{m.sessions === null || m.sessions === undefined ? "—" : num(m.sessions)}</TableCell>
                    </>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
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
          datasets: [{ label: "会话段", data: rows.map((r) => r.count), backgroundColor: rows.map((_, i) => (i === 0 ? stripes(colors.link, colors.surface) : colors.link)), borderRadius: 4, barPercentage: 0.7 }],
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
      icon={UsersIcon}
      title="按人统计"
      description="按会话段首个认领人统计；首响与 12 小时回复率只算本人在 Shopilot 的回复，平台接口不暴露子账号"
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
        <>
          <div className="@container -mx-2">
            <Table className={STACK_BELOW_LG} style={stackLabels(PEOPLE_COLS)}>
              <TableHeader>
                <TableRow>
                  <TableHead>客服</TableHead>
                  {PEOPLE_COLS.map((c) => (
                    <TableHead key={c} className="text-right">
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
                    <TableCell className="text-right tabular-nums">{num(p.segments)}</TableCell>
                    <TableCell className="text-right tabular-nums">{replyTime(p.firstReplyAvgSec)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <RateCell r={p.replied12h} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <RateCell r={p.transferRate} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <RateCell r={p.ticketsOnTimeRate} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="mt-3 max-w-prose text-xs leading-5 text-pretty text-muted-foreground">首响只累计工作时段，工作时间外开始、上班前已回复的段不计入；比率的分母不足 {MIN_SAMPLE} 时显示「数据不足」。</p>
        </>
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
      <Kpi icon={ClipboardListIcon} hue="orange" label="未结" value={`${num(t.open)} 张`} note={`6 小时内到期 ${t.due6h} · 已超时 ${t.overdue}`} />
      <Kpi
        icon={CircleCheckIcon}
        hue="green"
        label="按时完成率"
        value={<RateValue r={t.onTimeRate} />}
        note={t.onTimeRate.rate === null ? `已解决 ${num(t.resolved)} 张，${insufficient(t.onTimeRate)}${noDue}` : `已解决 ${num(t.resolved)} 张，按时 ${num(t.onTimeRate.num)} 张${noDue}`}
      />
      <Kpi icon={TimerIcon} hue="blue" label="解决时长中位" value={t.resolveMedianSec === null ? "—" : duration(t.resolveMedianSec)} note="从建单到已解决" />
      <Kpi icon={ZapIcon} hue="purple" label="超时后被平台自动处理" value={`${num(t.platformAutoHandled)} 次`} note="Shopilot 推断：截止后由平台事件解决" />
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
      icon={ClipboardCheckIcon}
      title="按类型的时限达成"
      description={`已解决 ${num(d.tickets.resolved)} 张；平台类型按平台截止算，手动类型按商户时限算，没有截止时间的单列`}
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
