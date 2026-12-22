"use client";

// 今日看板组长的「团队现在」与三种角色的质检一块：只接 API-DASH-008 的响应渲染。
import { TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MIN_SAMPLE } from "@/contracts/dashboard";
import type { TodayPerson, TodayQuality } from "@/contracts/today";
import { Block, STACK_BELOW_SM, UnitValue, stackLabels } from "../dashboard/board-parts";
import { num, replyTime } from "../dashboard/dashboard-lib";
import { Bars, Figure, RatioValue } from "./today-panels";

const PEOPLE_COLS = ["等回复", "今天会话段", "人工首响平均", "12 小时回复率"] as const;

export function PeopleNowPanel({ people }: { people: TodayPerson[] }) {
  return (
    <Block title="团队现在" description="谁手上压着没回的，压得多的排前面" hint={`超时指买家等了超过 12 小时。首响与回复率只算今天；回复率的样本满 ${MIN_SAMPLE} 才计算。`} actions={<Link href="/wb?view=team" className="focus-ring rounded-sm text-sm font-medium text-(--semantic-color-text-link)">去改派</Link>}>
      {people.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">你负责的店铺还没有分配客服。</p>
      ) : (
        <div className="@container -mx-2">
          <Table className={STACK_BELOW_SM} style={stackLabels(PEOPLE_COLS)}>
            <TableCaption className="sr-only">团队现在，按手上等回复的会话从多到少</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">客服</TableHead>
                {PEOPLE_COLS.map((c) => (
                  <TableHead key={c} scope="col" numeric>
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((p) => (
                <TableRow key={p.membershipId}>
                  <TableCell className="font-medium whitespace-normal [overflow-wrap:anywhere]">{p.name}</TableCell>
                  <TableCell numeric>
                    <span className="block font-medium">{num(p.waiting)}</span>
                    {p.late + p.soon > 0 && (
                      <span className="block text-xs">
                        {p.late > 0 && <span className="font-medium whitespace-nowrap text-destructive">已超时 {p.late}</span>}
                        {p.late > 0 && p.soon > 0 && " · "}
                        {p.soon > 0 && <span className="whitespace-nowrap text-(--console-text-warning)">快超时 {p.soon}</span>}
                      </span>
                    )}
                  </TableCell>
                  <TableCell numeric>{num(p.segments)}</TableCell>
                  <TableCell numeric>
                    <UnitValue text={replyTime(p.firstReplyAvgSec)} />
                  </TableCell>
                  <TableCell numeric>
                    <RatioValue r={p.replied12h} />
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

/** 样本少时写「4 / 5」，满 MIN_SAMPLE 才写百分比 */
function rate({ pass, total }: { pass: number; total: number }) {
  if (total === 0) return "—";
  return total < MIN_SAMPLE ? `${pass} / ${total}` : `${Math.round((pass / total) * 100)}%`;
}

export function QualityPanel({ q, className }: { q: TodayQuality; className?: string }) {
  const go = (
    <Button asChild variant="outline" size="sm">
      <Link href="/quality">去质检</Link>
    </Button>
  );
  if (q.kind === "mine") {
    return (
      <Block title="我的质检" description={`近 ${q.weeks} 周，只有你和组长、管理员看得到，不排名`} className={className} actions={go}>
        <dl className="grid grid-cols-3 gap-x-6 gap-y-4">
          <Figure size="xl" label="抽到" value={`${num(q.sampled)} 段`} note={`已复核 ${num(q.reviewed)} 段`} />
          <Figure size="xl" label="答对" value={q.correct + q.incorrect ? `${num(q.correct)} / ${num(q.correct + q.incorrect)}` : "—"} hint="复核过、有依据能判的里答对的。" />
          <Figure size="xl" label="平台规则命中" value={`${num(q.ruleHits)} 次`} hint="站外引导、索要好评、不当用语、12 小时未回复。" />
        </dl>
        {q.unread > 0 && (
          <p className="mt-4 flex items-center gap-1.5 text-sm leading-6">
            <TriangleAlertIcon className="size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
            有 {num(q.unread)} 条结果你还没看，附了正确答案。
          </p>
        )}
      </Block>
    );
  }
  return (
    <Block title="质检" description={`${q.week.start} 至 ${q.week.end} 抽的样本`} hint={`答对率取近 ${q.weeks} 周随机抽样，重点抽查的不算；样本不足 ${MIN_SAMPLE} 时写答对数和总数。`} className={className} actions={go}>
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
