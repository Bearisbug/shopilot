"use client";

// 「概览」页签（FLOW-QUALITY、REQ-OPS-001）：按会话段结束的那一周看，默认最近抽过的一周，可换别的周（?week=）。
// 四个数：合格率（只算随机抽样）、待复核（随机与重点分开）、平台规则命中（客服、AI、没人回复分开）、没抽到的不合格初判（点开跳到下方列表）；
// 再往下是复核进度（按每段 1.5 分钟估工时）、AI 对人工（近 4 周随机抽样，带 95% 区间）、该谁改的归属分布、近 4 周、按人（按姓名排、不排名）、
// 没抽到的不合格初判（列表与本月初判用量）、AI 问题清单。
// 合格率 = 答对 /（答对 + 答错）；没复核、没初判、没有依据、重点抽查的样本都不进；还没有可算的样本时显示「—」。
// 表格行多时只在自己的包裹层里纵向滚，列头吸顶、第一列吸左（RESP-033）。
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { BotIcon, CalendarRangeIcon, CheckIcon, CircleCheckIcon, CircleHelpIcon, ClipboardListIcon, ScaleIcon, TimerIcon, TriangleAlertIcon, UsersIcon, WrenchIcon } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { toast } from "sonner";
import {
  ATTRIBUTIONS,
  ATTRIBUTION_LABEL,
  REPLY_SOURCE_LABEL,
  type QualityAiIssue,
  type QualityAiIssueList,
  type QualityJudgementList,
  type QualityMemberRow,
  type QualityOverview,
  type QualityRateBand,
} from "@/contracts/quality";
import { Facts } from "@/components/common/facts";
import { Prop, PropGrid } from "@/components/common/prop-grid";
import { EmptyState, ErrorState, HintIcon, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorText, newKey } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SURFACE, SectionHeader, StatStrip, StatStripSkeleton, pct, pctConfidence, qualityKey, skeletonBar, useQualityParams } from "./quality-parts";

const weekText = (week: string) => `${format(parseISO(week), "M 月 d 日")}这周`;
const rangeText = (from: string, to: string) => `${format(parseISO(from), "M 月 d 日")} 至 ${format(parseISO(to), "M 月 d 日")}`;

const STATS = "sm:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(4,minmax(0,1fr))]";
const PAIR = "grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[repeat(2,minmax(0,1fr))]";
const PANEL = "grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:p-5";

export function OverviewTab() {
  const { week, update } = useQualityParams();
  const q = useQuery({
    queryKey: ["quality", "overview", week],
    queryFn: () => api.get<QualityOverview>(`/api/v1/quality/overview${week ? `?week=${encodeURIComponent(week)}` : ""}`),
    placeholderData: keepPreviousData,
  });
  const d = q.data;
  const weeks = d ? [...new Set([d.week, ...d.weeksAvailable])].sort((a, b) => b.localeCompare(a)) : [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="flex min-h-8 min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {d && <span className="text-foreground">{d.scopeLabel}</span>}
          {d && <span className="text-foreground tabular-nums">{rangeText(d.week, d.weekEnd)}</span>}
          <HintIcon label="统计口径">按会话段结束的那一周算；合格率只算随机抽样，重点抽查只用来找问题</HintIcon>
        </p>
        {d && weeks.length > 1 && (
          <Select value={d.week} onValueChange={(v) => update({ week: v === weeks[0] ? null : v })}>
            <SelectTrigger size="sm" aria-label="看哪一周" className="pointer-coarse:min-h-11">
              <CalendarRangeIcon aria-hidden />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {weeks.map((w) => (
                <SelectItem key={w} value={w}>
                  {weekText(w)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {q.isError && !d ? (
        <div className={cn(SURFACE, "p-4 md:p-5")}>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </div>
      ) : !d ? (
        <SkeletonFade>
          <OverviewSkeleton />
        </SkeletonFade>
      ) : (
        // 换周时旧数字留在原位、压淡，新数据到了直接换；后台刷新不动透明度
        <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", q.isPlaceholderData && "opacity-60")} aria-busy={q.isPlaceholderData}>
          <StatStrip
            label="质检概览"
            className={STATS}
            items={[
              {
                label: "事实正确合格率",
                icon: CircleCheckIcon,
                hue: "green",
                value: d.correctRate === null ? "—" : pct(d.correctRate),
                note:
                  (d.correctRate === null ? "还没有复核过有依据的随机样本" : `随机抽样答对 ${d.totals.correct} / 有依据 ${d.totals.correct + d.totals.incorrect} 段`) +
                  (d.totals.noBasis ? `；没有依据 ${d.totals.noBasis} 段` : ""),
              },
              {
                label: "待复核",
                icon: ClipboardListIcon,
                hue: "orange",
                value: d.totals.pending,
                tone: d.totals.pending > 0 ? "warn" : undefined,
                note: `随机 ${d.totals.pendingRandom} 段 · 重点抽查 ${d.totals.pendingFocus} 段`,
              },
              {
                label: "平台规则命中",
                icon: TriangleAlertIcon,
                hue: "red",
                value: d.totals.ruleHits,
                tone: d.totals.ruleHits > 0 ? "error" : undefined,
                note: `客服 ${d.totals.ruleHitsAgent} · AI ${d.totals.ruleHitsAi} · 没人回复 ${d.totals.ruleHitsNone}；未关闭 ${d.totals.ruleHitsOpen}`,
              },
              {
                label: "没抽到的不合格初判",
                icon: CircleHelpIcon,
                value: d.unsampledFails,
                note: (
                  <>
                    只统计趋势，不通知人、不进合格率。
                    {d.unsampledFails > 0 && (
                      <a href={`#${UNSAMPLED_ID}`} className="focus-ring rounded-sm font-medium text-(--semantic-color-text-link) underline-offset-2 hover:underline">
                        看是哪几段
                      </a>
                    )}
                  </>
                ),
              },
            ]}
          />

          <div className={PAIR}>
            <ProgressPanel d={d} />
            <ComparePanel d={d.aiVsHuman} />
          </div>
          <div className={PAIR}>
            <AttributionPanel counts={d.attribution} />
            <WeeklyPanel rows={d.weekly} />
          </div>
          {d.members.length > 0 && <MembersPanel rows={d.members} />}
          <UnsampledPanel week={d.week} count={d.unsampledFails} />
          <AiIssuesPanel open={d.aiIssuesOpen} />
        </div>
      )}
    </div>
  );
}

function ProgressPanel({ d }: { d: QualityOverview }) {
  const { sampled, reviewed, cap, minutes } = d.progress;
  const s = d.sampling;
  return (
    <section className={cn(SURFACE, PANEL)}>
      <SectionHeader
        icon={TimerIcon}
        hue="blue"
        title="复核进度"
        hint={`每周一中午抽好上一周：每名客服 ${s.perPerson} 段、每家店的 AI ${s.aiPerShop} 段随机抽；重点抽查在复核上限内补进来。工时按一段 1.5 分钟估。`}
      />
      {sampled === 0 ? (
        <p className="text-sm text-muted-foreground">
          这一周没有抽到会话。每名客服、每家店的 AI 每周各抽 {s.perPerson} 段；一周结束满 {s.settleHours} 小时后才抽。
        </p>
      ) : (
        <>
          <p className="text-[1.875rem] leading-tight font-semibold tabular-nums">
            {reviewed} <span className="text-base font-normal text-muted-foreground">/ 抽中 {sampled} 段</span>
          </p>
          <div className="h-2 overflow-hidden rounded-(--semantic-radius-pill) bg-muted" role="progressbar" aria-label="复核进度" aria-valuemin={0} aria-valuemax={sampled} aria-valuenow={reviewed}>
            <div className="h-full rounded-(--semantic-radius-pill) bg-(--semantic-color-action-primary)" style={{ width: `${Math.min(100, (reviewed / sampled) * 100)}%` }} />
          </div>
          <PropGrid cols={3}>
            <Prop label="这周复核上限" numeric>
              {cap} 段
            </Prop>
            <Prop label="每位复核人" numeric>
              {s.reviewerCap} 段
            </Prop>
            <Prop label="预计工时" numeric>
              约 {Math.round((minutes / 60) * 10) / 10} 小时
            </Prop>
          </PropGrid>
        </>
      )}
    </section>
  );
}

function BandRow({ name, icon: Icon, band }: { name: string; icon: typeof BotIcon; band: QualityRateBand }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3">
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <Icon aria-hidden className="size-3.5 text-muted-foreground" />
        {name}
      </span>
      <div className="relative h-2 rounded-(--semantic-radius-pill) bg-muted" aria-hidden>
        {band.total > 0 && (
          <>
            <div className="absolute inset-y-0 rounded-(--semantic-radius-pill) bg-(--semantic-color-action-primary)/35" style={{ left: `${band.low * 100}%`, right: `${100 - band.high * 100}%` }} />
            <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-(--semantic-color-action-primary)" style={{ left: `${(band.rate ?? 0) * 100}%` }} />
          </>
        )}
      </div>
      <span className="text-sm tabular-nums">
        {band.rate === null ? "—" : pct(band.rate)}
        <span className="ms-1 text-xs text-muted-foreground">
          {band.pass}/{band.total}
        </span>
        {band.total > 0 && <span className="sr-only">，95% 区间 {pct(band.low)} 至 {pct(band.high)}</span>}
      </span>
    </div>
  );
}

function ComparePanel({ d }: { d: QualityOverview["aiVsHuman"] }) {
  const verdict =
    d.ai.total === 0 || d.human.total === 0
      ? "有一边还没有复核过的随机样本，先不比。"
      : d.overlap
        ? "两边的可信区间重叠，样本还不够分出高低。"
        : (d.ai.rate ?? 0) > (d.human.rate ?? 0)
          ? "AI 比人工答得准，两边区间不重叠。"
          : "AI 不如人工，两边区间不重叠。";
  return (
    <section className={cn(SURFACE, PANEL)}>
      <SectionHeader icon={ScaleIcon} hue="purple" title="AI 对人工" description={`近 ${d.weeks} 周的事实正确率，只用随机抽样`} hint="AI 含客服原样发出的 AI 草稿，改后发出的不进对比。浅色条是 95% 可信区间，样本越少越宽。" />
      <div className="grid gap-3">
        <BandRow name="AI" icon={BotIcon} band={d.ai} />
        <BandRow name="人工" icon={UsersIcon} band={d.human} />
      </div>
      <p className="text-sm text-pretty text-muted-foreground">{verdict}</p>
    </section>
  );
}

function AttributionPanel({ counts }: { counts: QualityOverview["attribution"] }) {
  const total = ATTRIBUTIONS.reduce((n, a) => n + counts[a], 0);
  return (
    <section className={cn(SURFACE, PANEL)}>
      <SectionHeader icon={WrenchIcon} hue="orange" title="确认的问题该谁改" description={`这一周复核为答错 ${total} 段（含重点抽查）`} />
      <ul className="grid gap-2.5">
        {ATTRIBUTIONS.map((a) => (
          <li key={a} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_2rem] items-center gap-3 text-sm">
            <span className="truncate">{ATTRIBUTION_LABEL[a]}</span>
            <div className="h-2 rounded-(--semantic-radius-pill) bg-muted" aria-hidden>
              <div className="h-full rounded-(--semantic-radius-pill) bg-(--semantic-color-action-primary)" style={{ width: total ? `${(counts[a] / total) * 100}%` : 0 }} />
            </div>
            <span className="text-right tabular-nums">{counts[a]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// 吸顶的列头与吸左的行头要不透明，滚过去的数字才不会透出来
const stickyHead = "sticky top-0 z-1 bg-card";
const stickyLeft = "sticky left-0 bg-card";

/** 表格包裹层（RESP-033）：限高，只在这里滚；能 Tab 到并用方向键滚动，读屏按表题读出区域名。
 *  单元格之间用 separate 边框，吸住的列头、行头才带着自己的下边线 */
function TableRegion({ caption, className, children }: { caption: string; className?: string; children: React.ReactNode }) {
  const captionId = useId();
  return (
    <div role="region" tabIndex={0} aria-labelledby={captionId} className={cn("scroll-y focus-ring max-h-[min(28rem,70dvh)] max-w-full overflow-x-auto rounded-sm", className)}>
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm [&_tbody_tr:last-child>*]:border-b-0 [&_td]:border-b [&_th]:border-b">
        <TableCaption id={captionId} className="sr-only">
          {caption}
        </TableCaption>
        {children}
      </table>
    </div>
  );
}

function WeeklyPanel({ rows }: { rows: QualityOverview["weekly"] }) {
  const sorted = [...rows].sort((a, b) => b.week.localeCompare(a.week));
  return (
    <section className={cn(SURFACE, PANEL)}>
      <SectionHeader icon={CalendarRangeIcon} hue="green" title="近 4 周" hint="按会话段结束的那一周算；合格率只算随机抽样" />
      <TableRegion caption="近 4 周每周的平台规则命中、事实正确合格率与没抽到的不合格初判，新的在前">
        <TableHeader className={stickyHead}>
          <TableRow>
            <TableHead scope="col" className={stickyLeft}>
              周
            </TableHead>
            <TableHead scope="col" numeric>
              平台规则命中
            </TableHead>
            <TableHead scope="col" numeric>
              事实正确合格率
            </TableHead>
            <TableHead scope="col" numeric>
              没抽到的不合格初判
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r) => (
            <TableRow key={r.week}>
              <TableHead scope="row" className={cn(stickyLeft, "text-foreground tabular-nums")}>
                {weekText(r.week)}
              </TableHead>
              <TableCell numeric>{r.ruleHits}</TableCell>
              <TableCell numeric>
                {r.judged ? pct(r.correct / r.judged) : "—"} <span className="text-xs text-muted-foreground">（{r.judged} 段）</span>
              </TableCell>
              <TableCell numeric>{r.unsampledFails}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableRegion>
    </section>
  );
}

const MEMBER_COLS: Array<{ key: Exclude<keyof QualityMemberRow, "memberId" | "name">; label: string; alert?: boolean }> = [
  { key: "sampled", label: "抽检" },
  { key: "reviewed", label: "已复核" },
  { key: "correct", label: "答对" },
  { key: "incorrect", label: "答错", alert: true },
  { key: "noBasis", label: "没有依据" },
  { key: "ruleHits", label: "规则命中", alert: true },
];

function MembersPanel({ rows }: { rows: QualityOverview["members"] }) {
  const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return (
    <section className={cn(SURFACE, PANEL, "@container")}>
      <SectionHeader icon={UsersIcon} hue="green" title="按人" description="这一周，按姓名排序，不排名" hint="只有你和本人看得到各自的结果；答对、答错只算随机抽样" />
      <TableRegion caption="按人统计的抽检、复核结果与平台规则命中，按姓名排序" className="@max-xl:hidden">
        <TableHeader className={stickyHead}>
          <TableRow>
            <TableHead scope="col" className={stickyLeft}>
              客服
            </TableHead>
            {MEMBER_COLS.map((c) => (
              <TableHead key={c.key} scope="col" numeric>
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((m) => (
            <TableRow key={m.memberId}>
              <TableHead scope="row" className={cn(stickyLeft, "font-medium text-foreground")}>
                {m.name}
              </TableHead>
              {MEMBER_COLS.map((c) => (
                <TableCell key={c.key} numeric className={cn(c.alert && m[c.key] > 0 && "text-destructive")}>
                  {m[c.key]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </TableRegion>
      {/* 面板不到 36rem 宽时七列排不下：每人一块，名字在上，六个数分三列、各带列名 */}
      <ul className="grid divide-y divide-border @xl:hidden" aria-label="按人统计的抽检、复核结果与平台规则命中，按姓名排序">
        {sorted.map((m) => (
          <li key={m.memberId} className="grid gap-2 py-3 first:pt-0 last:pb-0">
            <p className="text-sm font-medium [overflow-wrap:anywhere]">{m.name}</p>
            <dl className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-x-3 gap-y-2">
              {MEMBER_COLS.map((c) => (
                <div key={c.key} className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">{c.label}</dt>
                  <dd className={cn("text-sm tabular-nums", c.alert && m[c.key] > 0 && "text-destructive")}>{m[c.key]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

const UNSAMPLED_ID = "unsampled-fails";
const yuan = (n: number) => `¥${n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tokens = (n: number) => (n >= 10_000 ? `${(n / 10_000).toLocaleString("zh-CN", { maximumFractionDigits: 1 })} 万` : n.toLocaleString("zh-CN"));

/** 没抽到的不合格初判：AI 对每个结束的会话段都初判一次，这里列这一周判了不合格、没被抽中的段，只看趋势；底部是本月初判用量 */
function UnsampledPanel({ week, count }: { week: string; count: number }) {
  const q = useQuery({
    queryKey: ["quality", "judgements", week],
    queryFn: () => api.get<QualityJudgementList>(`/api/v1/quality/judgements?week=${encodeURIComponent(week)}`),
  });
  const u = q.data?.usage;
  return (
    <section id={UNSAMPLED_ID} className={cn(SURFACE, PANEL, "scroll-mt-4")}>
      <SectionHeader
        icon={CircleHelpIcon}
        hue="orange"
        title="没抽到的不合格初判"
        description={`这一周 ${count} 段`}
        hint="AI 对每个结束的会话段都初判一次；没被抽中的只看趋势，不通知人、不进合格率，要处理时打开会话看"
      />
      {q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className={cn(skeletonBar, "h-16 w-full")} />
      ) : q.data.items.length === 0 ? (
        <EmptyState icon={CheckIcon} title="这一周没有" description="没被抽中的会话段里，AI 初判都没有判出不合格。" />
      ) : (
        <ul className="grid divide-y divide-border" aria-label="没抽到的不合格初判">
          {q.data.items.map((i) => (
            // 四角：左上买家，右上置信度，左下店铺、被抽的人和时间，右下「打开会话」；回复与 AI 理由是长文本，各占一整行
            <li key={i.segmentId} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
              <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{i.buyerName}</p>
              <span className="text-xs text-muted-foreground tabular-nums">{i.confidence !== null && `置信度 ${pctConfidence(i.confidence)}`}</span>
              <span className="min-w-0 type-note [overflow-wrap:anywhere]">
                <Facts items={[i.shop.name, i.subject === "ai" ? "AI 自动回复" : (i.memberName ?? "已移除的成员"), format(parseISO(i.segmentEndedAt), "M 月 d 日 HH:mm")]} />
              </span>
              <Button asChild variant="ghost" size="sm" className="-me-2 pointer-coarse:min-h-11">
                <Link href={`/wb/${i.conversationId}`} target="_blank" rel="noopener">
                  打开会话
                </Link>
              </Button>
              {i.reply && <p className="col-span-full text-sm [overflow-wrap:anywhere]">回复：{i.reply}</p>}
              {i.reason && <p className="col-span-full text-sm text-muted-foreground [overflow-wrap:anywhere]">AI：{i.reason}</p>}
            </li>
          ))}
          {q.data.total > q.data.items.length && <li className="py-3 text-sm text-muted-foreground last:pb-0">只列最近的 {q.data.items.length} 段，共 {q.data.total} 段。</li>}
        </ul>
      )}
      {u && (
        <p className="border-t pt-3 text-xs text-pretty text-muted-foreground tabular-nums">
          本月初判 {u.judged.toLocaleString("zh-CN")} 段，调用模型 {u.modelCalls.toLocaleString("zh-CN")} 次；输入 {tokens(u.inputTokens)} token（命中缓存 {tokens(u.cacheHitTokens)}），输出 {tokens(u.outputTokens)} token；
          估算 {yuan(u.costIdle)}（全按闲时价）至 {yuan(u.costPeak)}（全按高峰价）。今天已判 {u.today.toLocaleString("zh-CN")} / 每天上限 {u.dailyCap.toLocaleString("zh-CN")} 段，超出的顺延到第二天。
        </p>
      )}
    </section>
  );
}

/** AI 问题清单：复核确认「AI 没按知识回答」记下的，管理员或组长处理后标已处理 */
function AiIssuesPanel({ open }: { open: number }) {
  const q = useQuery({ queryKey: ["quality", "ai-issues", "open"], queryFn: () => api.get<QualityAiIssueList>("/api/v1/quality/ai-issues?status=open") });
  return (
    <section className={cn(SURFACE, PANEL)}>
      <SectionHeader icon={BotIcon} hue="purple" title="AI 问题清单" description={`待处理 ${open} 条`} hint="复核确认「AI 没按知识回答」时自动记一条；改好接待设置或问答后标已处理" />
      {q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className={cn(skeletonBar, "h-16 w-full")} />
      ) : q.data.items.length === 0 ? (
        <EmptyState icon={CheckIcon} title="没有待处理的 AI 问题" description="复核时选「AI 没按知识回答」的会话会记在这里。" />
      ) : (
        <ul className="grid divide-y divide-border">
          {q.data.items.map((i) => (
            <li key={i.id} className="py-3 first:pt-0 last:pb-0">
              <IssueRow issue={i} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function IssueRow({ issue }: { issue: QualityAiIssue }) {
  const qc = useQueryClient();
  const resolve = useMutation({
    mutationFn: () => api.post<QualityAiIssue>(`/api/v1/quality/ai-issues/${encodeURIComponent(issue.id)}/resolve`, {}, newKey()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qualityKey });
      toast.success("已标成已处理");
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: qualityKey });
      toast.error("没有标上", { description: errorText(e) });
    },
  });
  return (
    <article className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5" aria-label={`${issue.shop.name} 的 AI 问题`}>
      <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{issue.buyerName}</p>
      <Button type="button" variant="outline" size="sm" className="row-span-2 self-center pointer-coarse:min-h-11" aria-disabled={resolve.isPending || undefined} onClick={() => !resolve.isPending && resolve.mutate()}>
        {resolve.isPending && <Spinner />}
        已处理
      </Button>
      <span className="min-w-0 type-note [overflow-wrap:anywhere]">
        <Facts items={[issue.shop.name, issue.replySource && REPLY_SOURCE_LABEL[issue.replySource]]} />
      </span>
      {issue.question && <p className="col-span-full text-sm text-muted-foreground [overflow-wrap:anywhere]">买家：{issue.question}</p>}
      {issue.reply && <p className="col-span-full text-sm [overflow-wrap:anywhere]">AI：{issue.reply}</p>}
      {issue.note && (
        <p className="col-span-full text-sm text-pretty [overflow-wrap:anywhere]">
          <span className="font-medium">{issue.createdByName} 的说明：</span>
          {issue.note}
        </p>
      )}
    </article>
  );
}

/** 概览加载态：四个数与两行面板，和真实版面对位 */
function OverviewSkeleton() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" aria-busy="true" aria-label="正在加载质检概览">
      <StatStripSkeleton n={4} className={STATS} />
      {[0, 1].map((row) => (
        <div key={row} className={PAIR} aria-hidden>
          {[0, 1].map((i) => (
            <div key={i} className={cn(SURFACE, PANEL)}>
              <Skeleton className={cn(skeletonBar, "h-6 w-32")} />
              <Skeleton className={cn(skeletonBar, "h-16 w-full")} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
