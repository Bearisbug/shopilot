"use client";

// 突增（PAGE-VOC，FLOW-VOC）：产品、市场、售后三页共用。左边列表（确认 / 观察、整列偏高、交给谁、问题率与倍数），右边选中那条的详情：
// 近 8 周趋势（本品、同类目其他型号平均、突增线）、同类目对比、主要集中的二级（API-VOC-023，突增那周）、转人工比例、「先确认 / 动作」和按钮（出专题分析、去问答库、看原文）。
// 选中项写在 URL 的 spike 参数里，三页共用，看板与推送的「去看」直达也用它；没选时选第一条。只读概览接口的数据，不另算口径。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookOpenIcon, FileTextIcon, QuoteIcon, TrendingUpIcon, type LucideIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { BrandChart, useBrandColors } from "@/components/charts/chart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { VOC_SPIKE, VOC_TEAMS, VOC_TEAM_ACTION, VOC_TEAM_LABEL, type VocCategoryRef, type VocOverview, type VocSpike, type VocSpikeReport, type VocTeam } from "@/contracts/voc";
import { ApiError, api, errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { topSubs, useCellSubs } from "./facets-lib";
import { PanelHead, SpikeTag, VocEmpty, VocPanel } from "./voc-parts";
import { cellName, fmtRate, handoffUp, pct, sortSpikes, useSpikeSelection, type Evidence, type VocNames } from "./voc-lib";
import { lastFullWeek, weekEnd } from "./voc-range";

type BoardProps = {
  d: VocOverview;
  names: VocNames;
  onEvidence: (e: Evidence) => void;
  /** 只列交给这个团队的突增；不传列全部 */
  team?: VocTeam;
  /** 管理员：详情里能改这个类别交给哪个团队 */
  canManage?: boolean;
};

/** 判突增的那周在 weeks 里的下标；所选时间里没有完整的一周时为 -1 */
export const spikeWeekIndex = (d: VocOverview) => d.spikeWeekIndex ?? lastFullWeek(d.weeks);

/** 判突增的那周写成「12-07 那周」；没有完整周时为 null */
function spikeWeekText(d: VocOverview): string | null {
  const i = spikeWeekIndex(d);
  const start = i >= 0 ? d.weeks[i].start : d.spikeWeek;
  return start ? `${start.slice(5)} 那周` : null;
}

/** 突增判法的说明，三页的面板说明共用 */
export function spikeRule(d: VocOverview): string {
  const i = spikeWeekIndex(d);
  const w = i >= 0 ? d.weeks[i] : null;
  const when = w ? (d.weeks.length > 1 ? `突增按周判，这里是这段时间最后一个完整周（${w.start} 至 ${weekEnd(w)}）的。` : "") : "突增只按完整的周判，所选时间里没有完整的一周。";
  return `${when}每周一判定上一周：问题率对前 ${VOC_SPIKE.baseline} 周均值达到 ${VOC_SPIKE.multiple} 倍、去重会话不少于 ${VOC_SPIKE.minCount} 段算突增，连续 ${VOC_SPIKE.confirm} 周升为「确认」；已判突增的周不算进基线。发货不够算问题率的格子按段数判。`;
}

const column = (s: VocSpike) => s.productId === null && Boolean(s.spread?.column);

/** 本期对前 4 周：按问题率判写 ‰，发货不够时写段数 */
function metric(s: VocSpike): string {
  return s.basis === "rate" && s.rate !== null && s.baseRate !== null
    ? `${fmtRate(s.rate)}‰，前 ${VOC_SPIKE.baseline} 周 ${fmtRate(s.baseRate)}‰`
    : `${num(s.count)} 段，前 ${VOC_SPIKE.baseline} 周平均 ${fmtRate(s.base)} 段`;
}

/** 列表里的一行数字：问题率、倍数、段数；按段数判的注明口径 */
function figures(s: VocSpike): string {
  const ratio = s.ratio === null ? "" : `，${fmtRate(s.ratio)} 倍`;
  return s.basis === "rate" && s.rate !== null ? `${metric(s)}${ratio}，${num(s.count)} 段` : `${metric(s)}${ratio}；发货不够算问题率，按段数判`;
}

/** 面板版：标题、说明、突增列表与详情；children 放在列表下面（售后页的问题率前几位） */
export function SpikePanel({ title, description, icon = TrendingUpIcon, children, ...board }: BoardProps & { title: string; description: React.ReactNode; icon?: LucideIcon; children?: React.ReactNode }) {
  return (
    <VocPanel className="@container">
      <PanelHead icon={icon} title={title} description={description} />
      <SpikeBoard {...board} />
      {children}
    </VocPanel>
  );
}

export function SpikeBoard({ d, names, onEvidence, team, canManage }: BoardProps) {
  const { spike, setSpike, openReport } = useSpikeSelection();
  const list = sortSpikes(team ? d.spikes.filter((s) => s.team === team) : d.spikes);
  const current = list.find((s) => s.key === spike) ?? list[0] ?? null;
  const week = spikeWeekText(d);
  const root = useRef<HTMLDivElement>(null);
  // 从看板、推送的「去看」直达（地址里带着这条突增）：打开时把这一块滚进视野
  const linked = useRef(list.some((s) => s.key === spike));
  useEffect(() => {
    if (linked.current) root.current?.scrollIntoView({ block: "start" });
  }, []);

  if (!week || list.length === 0) {
    const who = team ? `要交给${VOC_TEAM_LABEL[team]}的` : "";
    return (
      <VocEmpty
        icon={TrendingUpIcon}
        title={week ? `${week}没有${who}突增` : "所选时间里没有完整的一周"}
        description={week ? `问题率对前 ${VOC_SPIKE.baseline} 周均值达到 ${VOC_SPIKE.multiple} 倍、去重会话不少于 ${VOC_SPIKE.minCount} 段才算突增。` : "突增只按周一到周日都已过完的整周判，换一段包含完整周的时间再看。"}
      />
    );
  }
  return (
    <div ref={root} className="grid scroll-mt-4 grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="min-w-0">
        <h3 className="mb-2 text-sm font-semibold tabular-nums">
          {week}的突增 {list.length} 项
        </h3>
        <ul className="grid content-start gap-1" aria-label="突增">
          {list.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => setSpike(s.key)}
                aria-current={current?.key === s.key || undefined}
                className="state-layer focus-ring grid w-full gap-1 rounded-md px-3 py-2.5 text-left aria-current:bg-(--semantic-color-surface-selected)"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <SpikeTag state={s.state} />
                  {column(s) && <Badge variant="outline">整列偏高</Badge>}
                  <span className="min-w-0 flex-1 basis-32 text-sm font-medium [overflow-wrap:anywhere]">{cellName(names, s.categoryId, s.productId)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">交给{VOC_TEAM_LABEL[s.team]}</span>
                </span>
                <span className="text-xs text-pretty text-(--semantic-color-text-secondary) tabular-nums">{figures(s)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0">{current && <SpikeDetail key={current.key} s={current} d={d} names={names} onEvidence={onEvidence} onReport={openReport} canManage={canManage} />}</div>
    </div>
  );
}

function SpikeDetail({ s, d, names, onEvidence, onReport, canManage }: { s: VocSpike; d: VocOverview; names: VocNames; onEvidence: (e: Evidence) => void; onReport: (id: string) => void; canManage?: boolean }) {
  const qc = useQueryClient();
  const name = cellName(names, s.categoryId, s.productId);
  const category = d.filters.categories.find((c) => c.id === s.categoryId);
  const i = spikeWeekIndex(d);
  const evidence = () => onEvidence({ categoryId: s.categoryId, productId: s.productId ?? undefined, week: i >= 0 ? i : undefined });
  const ho = s.handoff;
  const hoUp = handoffUp(ho);
  // 主要集中的二级：只看突增那周、这一格（整列看全部产品），市场筛选跟着页面
  const market = useSearchParams().get("market");
  const weekStart = i >= 0 ? d.weeks[i].start : d.spikeWeek;
  const subs = useCellSubs(
    { weeks: 1, market: market && /^[A-Z]{2}$/.test(market) ? market : undefined },
    { categoryId: s.categoryId, productId: s.productId ?? undefined, dates: weekStart ? { from: weekStart, to: weekEnd({ start: weekStart }) } : undefined },
  );
  const top = topSubs(subs.data);
  const report = useMutation({
    mutationFn: () => api.post<VocSpikeReport>("/api/v1/voc/reports", { key: s.key }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["voc"] });
      onReport(r.id);
    },
    onError: (e) => {
      // 同一条突增同一周已经出过：直接去看那一份
      const existing = e instanceof ApiError && e.problem.code === "voc_report_exists" ? e.problem.extra?.reportId : undefined;
      if (typeof existing === "string") {
        qc.invalidateQueries({ queryKey: ["voc"] });
        onReport(existing);
      } else toast.error(errorText(e));
    },
  });

  const confirm = s.state === "confirm";
  const check = !confirm ? "样本量够不够" : column(s) ? "是不是活动、物流商或平台规则变了" : s.productId ? "同类目其他型号有没有一起升；读 3 条代表性原文" : "读 3 条代表性原文，看集中在哪些产品";
  const act = !confirm
    ? "观察：不推送、不加抽样，下周再升就转为「确认」"
    : `${VOC_TEAM_ACTION[s.team]}，附一份专题分析${column(s) ? "；组长核对问答库里的相关规则，必要时更新问答" : ""}${hoUp ? "；转人工也升了，组长从原文里挑消息提交会话学习，让 AI 学会怎么答" : ""}`;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{name}</h3>
        {category && <TeamSelect category={category} team={s.team} canManage={canManage} />}
      </div>
      {s.spread && s.productId === null && (
        <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">
          {s.spread.of} 个产品里 {s.spread.up} 个一起升，合计 {metric(s)}。
          {s.spread.column ? "整列都升，多半是活动、物流商或平台规则变了，不是哪个产品的问题。" : ""}
        </p>
      )}
      {!column(s) && s.trend.length > 0 && <TrendChart s={s} name={s.productId === null ? "全部产品" : names.product(s.productId)} />}
      <ul className="grid gap-1 text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">
        {s.productId !== null && (
          <li>
            {s.peers
              ? `同类目其他型号 ${fmtRate(s.peers.rate)}‰（前 ${VOC_SPIKE.baseline} 周 ${fmtRate(s.peers.base)}‰），${s.peers.up ? "也一起升了，可能是共性问题" : "没有一起升，是这个产品自己的问题"}。`
              : "同类目没有别的型号可比。"}
          </li>
        )}
        {top.length > 0 && (
          <li>
            主要集中在：
            {top.map((r) => `${r.name} ${num(r.now)} 段（前 ${VOC_SPIKE.baseline} 周平均每周 ${fmtRate(r.base)}）`).join("、")}。
          </li>
        )}
        {ho && (
          <li>
            转人工比例 {pct(ho.now)}（前几周 {ho.base === null ? "没有数据" : pct(ho.base)}）{hoUp ? "，明显升了：AI 答不上来" : ho.base === null ? "" : "，没明显变化"}。
          </li>
        )}
      </ul>
      <div className="grid gap-2 rounded-(--semantic-radius-md) bg-(--semantic-color-surface-sunken) p-3 text-sm">
        <p>
          <span className="font-medium">先确认：</span>
          {check}
        </p>
        <p>
          <span className="font-medium">动作：</span>
          {act}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {confirm &&
            (s.reportId ? (
              <Button size="sm" onClick={() => onReport(s.reportId as string)}>
                <FileTextIcon aria-hidden />
                看专题分析
              </Button>
            ) : (
              <Button size="sm" disabled={report.isPending} onClick={() => report.mutate()}>
                {report.isPending ? <Spinner /> : <FileTextIcon aria-hidden />}
                出专题分析
              </Button>
            ))}
          {confirm && (
            <Button asChild size="sm" variant="outline">
              <a href={`/knowledge?tab=qa&q=${encodeURIComponent(names.category(s.categoryId))}`} target="_blank" rel="noopener">
                <BookOpenIcon aria-hidden />
                去问答库
              </a>
            </Button>
          )}
          <Button size="sm" variant={confirm ? "outline" : "ghost"} onClick={evidence}>
            <QuoteIcon aria-hidden />
            {confirm && hoUp ? "挑原文提交学习" : "看原文"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 类别交给哪个团队：管理员是小下拉（改了以后这类问题的突增都交给新团队），组长只看 */
export function TeamSelect({ category, team, canManage, className }: { category: VocCategoryRef; team: VocTeam; canManage?: boolean; className?: string }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (next: VocTeam) => api.put<VocCategoryRef>("/api/v1/voc/teams", { categoryId: category.id, team: next }),
    onSuccess: (r) => {
      toast.success(`「${r.name}」的突增以后交给${VOC_TEAM_LABEL[r.team]}`);
      qc.invalidateQueries({ queryKey: ["voc"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  if (!canManage) return <span className={cn("text-xs text-muted-foreground", className)}>交给{VOC_TEAM_LABEL[team]}</span>;
  return (
    <Select value={save.isPending && save.variables ? save.variables : team} onValueChange={(v) => v !== team && save.mutate(v as VocTeam)} disabled={save.isPending}>
      <SelectTrigger size="sm" aria-label={`「${category.name}」的突增交给哪个团队`} className={className}>
        <span className="text-muted-foreground">交给</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {VOC_TEAMS.map((t) => (
          <SelectItem key={t} value={t}>
            {VOC_TEAM_LABEL[t]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 线条图例：实线或虚线色块 + 名称 */
function LegendLine({ color, dashed, children }: { color: string; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("inline-block w-4 border-t-2", dashed && "border-dashed")} style={{ borderColor: color }} />
      {children}
    </span>
  );
}

/** 近 8 周趋势：按问题率判时画本品、同类目其他型号平均、突增线（‰）；发货不够时只画段数 */
function TrendChart({ s, name }: { s: VocSpike; name: string }) {
  const colors = useBrandColors();
  const byRate = s.basis === "rate";
  const unit = byRate ? "‰" : " 段";
  const own = s.trend.map((p) => (byRate ? p.rate : p.count));
  const peers = byRate && s.trend.some((p) => p.peers !== null) ? s.trend.map((p) => p.peers) : null;
  const line = byRate && s.trend.some((p) => p.line !== null) ? s.trend.map((p) => p.line) : null;
  const label = `${name}近 ${s.trend.length} 周${byRate ? "问题率" : "段数"}：${s.trend.map((p, i) => `${p.start} 那周 ${own[i] === null ? "算不了" : `${own[i]}${unit}`}`).join("，")}`;
  const height = 200;
  if (!colors) return <div style={{ height }} className="rounded-md bg-muted motion-safe:animate-pulse" aria-hidden />;
  const tick = { color: colors.muted, font: { size: 12 } };
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <LegendLine color={colors.link}>
          {name}
          {byRate ? "" : "（段数）"}
        </LegendLine>
        {peers && <LegendLine color={colors.muted}>同类目其他型号平均</LegendLine>}
        {line && (
          <LegendLine color={colors.error} dashed>
            突增线（{VOC_SPIKE.multiple} 倍基线）
          </LegendLine>
        )}
      </div>
      <BrandChart
        type="line"
        height={height}
        label={label}
        data={{
          labels: s.trend.map((p) => p.label),
          datasets: [
            { label: name, data: own, borderColor: colors.link, backgroundColor: colors.link, borderWidth: 2, pointRadius: 3, tension: 0.25 },
            ...(peers ? [{ label: "同类目其他型号平均", data: peers, borderColor: colors.muted, backgroundColor: colors.muted, borderWidth: 1.5, pointRadius: 2, tension: 0.25 }] : []),
            ...(line ? [{ label: "突增线", data: line, borderColor: colors.error, backgroundColor: colors.error, borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0, tension: 0 }] : []),
          ],
        }}
        options={{
          interaction: { mode: "index", intersect: false },
          scales: {
            x: { grid: { display: false }, border: { display: false }, ticks: tick },
            y: { grid: { color: colors.border }, border: { display: false }, beginAtZero: true, ticks: { ...tick, precision: byRate ? undefined : 0, callback: (v) => `${v}${byRate ? "‰" : ""}` } },
          },
          plugins: {
            tooltip: {
              callbacks: {
                title: (items) => `${s.trend[items[0].dataIndex].start} 那周`,
                label: (c) => `${c.dataset.label}：${c.parsed.y === null ? "算不了" : `${byRate ? fmtRate(c.parsed.y) : num(c.parsed.y)}${unit}`}`,
              },
            },
          },
        }}
      />
    </div>
  );
}
