"use client";

// 今日看板组长的「团队」（现在与本月切换）与组长、管理员的质检一块：只接 API-DASH-008 的响应渲染。
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MIN_SAMPLE } from "@/contracts/dashboard";
import { todayTeamStorageKey, type PersonFigures, type TodayPerson, type TodayQuality } from "@/contracts/today";
import { Block, STACK_BELOW_LG, UnitValue, stackLabels } from "../dashboard/board-parts";
import { num, replyTime } from "../dashboard/dashboard-lib";
import { PLATFORM_NAME, PROGRESS_LABEL, useDisplayItems } from "./today-metrics";
import { Bars, CREDIT_STANDARD, Figure, RatioValue, cny } from "./today-panels";

type Column<T> = { key: string; label: string; defaultVisible: boolean; cell: (p: T) => React.ReactNode };

function Waiting({ p }: { p: TodayPerson }) {
  return (
    <>
      <span className="block font-medium">{num(p.waiting)}</span>
      {p.late + p.soon > 0 && (
        <span className="block text-xs">
          {p.late > 0 && <span className="font-medium whitespace-nowrap text-destructive">已超时 {p.late}</span>}
          {p.late > 0 && p.soon > 0 && " · "}
          {p.soon > 0 && <span className="whitespace-nowrap text-(--console-text-warning)">快超时 {p.soon}</span>}
        </span>
      )}
    </>
  );
}

/** 考核结果：达标几项，没达标的写出是哪一项 */
function Assessment({ p }: { p: PersonFigures }) {
  const items = p.assessment;
  if (!items) return <span className="text-muted-foreground">—</span>;
  const withTarget = items.filter((x) => x.status !== "no_target");
  if (!withTarget.length) return <span className="text-muted-foreground">未设目标</span>;
  const judged = withTarget.filter((x) => x.status !== "insufficient");
  if (!judged.length) return <span className="text-muted-foreground">数据不足</span>;
  const missed = judged.filter((x) => x.status === "missed");
  const unsure = withTarget.length - judged.length;
  const both = new Set(items.map((x) => x.platform)).size > 1;
  return (
    <>
      <span className={missed.length ? "inline-flex items-center gap-1 font-medium text-(--console-text-warning)" : "inline-flex items-center gap-1 font-medium text-(--console-text-success)"}>
        {missed.length ? <TriangleAlertIcon className="size-3.5 text-(--semantic-color-feedback-warning)" aria-hidden /> : <CircleCheckIcon className="size-3.5 text-(--semantic-color-feedback-success)" aria-hidden />}
        达标 {judged.length - missed.length} / {judged.length} 项
      </span>
      {missed.length > 0 && <span className="block text-xs whitespace-normal text-muted-foreground">没达标：{missed.map((x) => `${both ? `${PLATFORM_NAME[x.platform]} ` : ""}${PROGRESS_LABEL[x.metric]}`).join("、")}</span>}
      {unsure > 0 && <span className="block text-xs text-muted-foreground">另有 {unsure} 项数据不足</span>}
    </>
  );
}

function Sales({ p }: { p: PersonFigures }) {
  const s = p.sales;
  return (
    <>
      <span className="block">{cny(s.gmv.cny)}</span>
      {s.orders > 0 && <span className="block text-xs whitespace-nowrap text-muted-foreground">净 {cny(s.net.cny)} · {num(s.orders)} 单</span>}
    </>
  );
}

function Knowledge({ p }: { p: PersonFigures }) {
  const { qa, card } = p.knowledge;
  return (
    <>
      <span className="block">有效 {num(qa.valid + card.valid)} 条</span>
      <span className="block text-xs whitespace-nowrap text-muted-foreground">
        被 AI 用 {num(qa.used + card.used)} 次
      </span>
    </>
  );
}

/** 一个人在一段时间里的各项，数据页「按人统计」也用 */
export const FIGURE_COLUMNS: Array<Column<PersonFigures>> = [
  { key: "assessment", label: "考核结果", defaultVisible: true, cell: (p) => <Assessment p={p} /> },
  { key: "first_reply", label: "人工首响平均", defaultVisible: true, cell: (p) => <UnitValue text={replyTime(p.firstReplyAvgSec)} /> },
  { key: "replied_12h", label: "12 小时回复率", defaultVisible: true, cell: (p) => <RatioValue r={p.replied12h} /> },
  { key: "segments", label: "会话段", defaultVisible: true, cell: (p) => num(p.segments) },
  { key: "sales", label: "引导 GMV", defaultVisible: true, cell: (p) => <Sales p={p} /> },
  { key: "knowledge", label: "知识贡献", defaultVisible: true, cell: (p) => <Knowledge p={p} /> },
  { key: "quality", label: "质检答对", defaultVisible: true, cell: (p) => rate(p.quality) },
  { key: "tickets", label: "工单按时解决率", defaultVisible: false, cell: (p) => <RatioValue r={p.ticketsOnTimeRate} /> },
  { key: "transfer", label: "转交率", defaultVisible: false, cell: (p) => <RatioValue r={p.transferRate} /> },
];

const COLUMNS: Record<"now" | "month", Column<TodayPerson>[]> = {
  now: [
    { key: "waiting", label: "等回复", defaultVisible: true, cell: (p) => <Waiting p={p} /> },
    { key: "segments", label: "今天会话段", defaultVisible: true, cell: (p) => num(p.segments) },
    { key: "first_reply", label: "人工首响平均", defaultVisible: true, cell: (p) => <UnitValue text={replyTime(p.firstReplyAvgSec)} /> },
    { key: "replied_12h", label: "12 小时回复率", defaultVisible: true, cell: (p) => <RatioValue r={p.replied12h} /> },
  ],
  month: FIGURE_COLUMNS.map((c) => ({ ...c, cell: (p) => c.cell(p.month) })),
};

/** 本月按没达标的项数从多到少，好先看要帮谁；现在按服务端给的顺序（手上压得多的在前） */
const missedCount = (p: TodayPerson) => p.month.assessment?.filter((x) => x.status === "missed").length ?? -1;

export function TeamPanel({ people }: { people: TodayPerson[] }) {
  const [view, setView] = useState<"now" | "month">("now");
  const now = useDisplayItems(todayTeamStorageKey("now"), COLUMNS.now);
  const month = useDisplayItems(todayTeamStorageKey("month"), COLUMNS.month);
  const { shown, menu } = view === "now" ? now : month;
  const rows = view === "now" ? people : [...people].sort((a, b) => missedCount(b) - missedCount(a) || b.month.segments - a.month.segments);
  return (
    <Block
      title="团队"
      data-tour="board-team"
      description={view === "now" ? "谁手上压着没回的，压得多的排前面" : "本月 1 日到现在，没达标的排前面"}
      hint={
        view === "now"
          ? `超时指买家等了超过 12 小时。首响与回复率只算今天；回复率的样本满 ${MIN_SAMPLE} 才计算。`
          : `客服考核看人工首响平均与 12 小时回复率，组长看负责店铺的 AI 独立解决率，按平台对照考核目标线，样本满 ${MIN_SAMPLE} 才判定。其他列不计入考核。引导 GMV 是买家下单前 7 天内最后由这位客服人工回复的单，只算付过款的，折成人民币估算；净额去掉取消和已退的。${CREDIT_STANDARD}`
      }
      actions={
        <>
          <ToggleGroup type="single" variant="segment" size="sm" value={view} onValueChange={(v) => v && setView(v as "now" | "month")} aria-label="现在或本月">
            <ToggleGroupItem value="now">现在</ToggleGroupItem>
            <ToggleGroupItem value="month">本月</ToggleGroupItem>
          </ToggleGroup>
          {menu}
          <Button asChild variant="outline" size="sm">
            <Link href="/wb?view=team">去改派</Link>
          </Button>
        </>
      }
    >
      {people.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">你负责的店铺还没有分配客服。</p>
      ) : (
        <div className="@container -mx-2">
          <Table className={STACK_BELOW_LG} style={stackLabels(shown.map((c) => c.label))}>
            <TableCaption className="sr-only">{view === "now" ? "团队现在，按手上等回复的会话从多到少" : "团队本月，按没达标的考核项从多到少"}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">客服</TableHead>
                {shown.map((c) => (
                  <TableHead key={c.key} scope="col" numeric>
                    {c.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.membershipId}>
                  <TableCell className="font-medium whitespace-normal [overflow-wrap:anywhere]">{p.name}</TableCell>
                  {shown.map((c) => (
                    <TableCell key={c.key} numeric>
                      {c.cell(p)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
}

/** 样本少时写「4 / 5」，满 MIN_SAMPLE 才写百分比 */
function rate({ pass, total }: { pass: number; total: number }) {
  if (total === 0) return "—";
  return total < MIN_SAMPLE ? `${pass} / ${total}` : `${Math.round((pass / total) * 100)}%`;
}

export function QualityPanel({ q }: { q: Extract<TodayQuality, { kind: "team" }> }) {
  const go = (
    <Button asChild variant="outline" size="sm">
      <Link href="/quality">去质检</Link>
    </Button>
  );
  return (
    <Block title="质检" description={`${q.week.start} 至 ${q.week.end} 抽的样本`} hint={`答对率取近 ${q.weeks} 周随机抽样，重点抽查的不算；样本不足 ${MIN_SAMPLE} 时写答对数和总数。`} actions={go}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
        <Figure size="xl" label="AI 答对率" value={rate(q.ai)} note={`近 ${q.weeks} 周 ${num(q.ai.total)} 段`} />
        <Figure size="xl" label="客服答对率" value={rate(q.human)} note={`近 ${q.weeks} 周 ${num(q.human.total)} 段`} />
        <Figure size="xl" label="复核进度" value={`${num(q.reviewed)} / ${num(q.sampled)}`} />
        <Figure size="xl" label="平台规则命中" value={`${num(q.ruleHitsAgent + q.ruleHitsAi)} 次`} note={`客服 ${num(q.ruleHitsAgent)} · AI ${num(q.ruleHitsAi)}`} />
      </dl>
      <h3 className="mt-5 text-sm leading-6 font-semibold">答错的该谁改</h3>
      {q.attribution.length ? <Bars items={q.attribution} unit="条" /> : <p className="mt-1 text-sm leading-6 text-muted-foreground">这一周还没有确认答错的。</p>}
    </Block>
  );
}
