"use client";

// 今日看板「我的指标」（员工的带考核进度与质检结果）与共用的「显示项」菜单。显示项存浏览器本地（REQ-DASH-004，FLOW-TODAY S4），不进服务端。
import { CircleCheckIcon, RotateCcwIcon, Settings2Icon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MIN_SAMPLE } from "@/contracts/dashboard";
import { todayMetricsStorageKey, type AssessmentMetric, type AssessmentPlatform, type AssessmentProgress, type TodayLead, type TodayMetric, type TodayMetricKey, type TodayQuality, type TodayResponse } from "@/contracts/today";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Block, Insufficient, STACK_BELOW_LG, UnitValue, stackLabels } from "../dashboard/board-parts";
import { num, replyTime } from "../dashboard/dashboard-lib";
import { Figure, cny, originals } from "./today-panels";

/** 存过的显示项；没存过或读不出来时为 null（按默认） */
function readChoice(storageKey: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : null;
  } catch {
    return null;
  }
}

function writeChoice(storageKey: string, keys: string[] | null) {
  try {
    if (keys) window.localStorage.setItem(storageKey, JSON.stringify(keys));
    else window.localStorage.removeItem(storageKey);
  } catch {
    // 隐私模式等存不进时，只在这次打开里生效
  }
}

type DisplayItem = { key: string; label: string; defaultVisible: boolean };

/** 显示项：哪些项要显示，存在浏览器本地；menu 放进面板的操作区 */
export function useDisplayItems<T extends DisplayItem>(storageKey: string, items: readonly T[]) {
  const [chosen, setChosen] = useState<string[] | null>(() => readChoice(storageKey));
  const shown = items.filter((m) => (chosen ? chosen.includes(m.key) : m.defaultVisible));
  const update = (keys: string[] | null) => {
    setChosen(keys);
    writeChoice(storageKey, keys);
  };
  const reset = () => update(null);
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <Settings2Icon />
          显示项
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>选择要显示的指标</DropdownMenuLabel>
        {items.map((m) => (
          <DropdownMenuCheckboxItem
            key={m.key}
            checked={shown.includes(m)}
            onCheckedChange={(on) => update(items.filter((x) => (x.key === m.key ? on === true : shown.includes(x))).map((x) => x.key))}
            onSelect={(e) => e.preventDefault()}
          >
            {m.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={chosen === null} onSelect={reset}>
          <RotateCcwIcon />
          恢复默认
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return { shown, menu, reset };
}

/** 比率与目标线百分数保留一位小数（95.5%） */
const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

function metricValue(m: TodayMetric): React.ReactNode {
  if (m.value === null) return m.unit === "ratio" ? <Insufficient /> : "—";
  if (m.unit === "ratio") return percent(m.value);
  if (m.unit === "seconds") return replyTime(m.value);
  if (m.unit === "money") return cny(m.value);
  return num(m.value);
}

function metricSample(m: TodayMetric): string | null {
  if (m.sample === null || m.unit === "count") return null;
  if (m.unit === "money") return `${num(m.sample)} 单`;
  return m.unit === "seconds" ? `样本 ${num(m.sample)} 段` : `样本 ${num(m.sample)}`;
}

function metricDelta(m: TodayMetric, prev: string): string | null {
  if (m.value === null) return null;
  if (m.previous === null) return `${prev}没有可比数据`;
  const diff = m.value - m.previous;
  if (m.unit === "ratio") {
    const pts = Math.round(diff * 1000) / 10;
    return pts === 0 ? `与${prev}持平` : `较${prev} ${pts > 0 ? "+" : "−"}${Math.abs(pts)} 个百分点`;
  }
  if (m.unit === "seconds") {
    const s = Math.round(diff);
    return s === 0 ? `与${prev}持平` : `较${prev}${s < 0 ? "快" : "慢"} ${replyTime(Math.abs(s))}`;
  }
  if (m.unit === "money") return diff === 0 ? `与${prev}持平` : `较${prev} ${diff > 0 ? "+" : "−"}${cny(Math.abs(diff))}`;
  return diff === 0 ? `与${prev}持平` : `较${prev} ${diff > 0 ? "+" : "−"}${num(Math.abs(diff))}`;
}

const SALES_HINT: Partial<Record<TodayMetricKey, string>> = {
  gmv: "买家下单前 7 天内，最后一位人工回复他的客服算这一单，一单只算一个人。只算付过款的单，按参考汇率折成人民币，是估算，不计入考核。",
  net_gmv: "引导 GMV 去掉已取消的单和已退的金额。退款会晚几天到几周才发生，近期的数之后还会降。",
};

export function MetricsPanel({ d }: { d: TodayResponse }) {
  const { shown, menu, reset } = useDisplayItems(todayMetricsStorageKey(d.role), d.metrics);
  const staff = d.role === "agent";
  const prev = staff ? "上月" : "前 7 天";

  return (
    <Block
      title={staff ? "我的指标" : "团队指标"}
      description={staff ? "本月本人数据，对比上月" : "近 7 天（含今天），对比再前 7 天"}
      hint={`比率的样本满 ${MIN_SAMPLE} 才计算，不满时写「数据不足」。`}
      className="@container"
      actions={menu}
    >
      {shown.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">
          没有选择要显示的指标。
          <Button variant="link" className="h-auto p-0 align-baseline" onClick={reset}>
            恢复默认
          </Button>
        </p>
      ) : (
        // 宽屏一排排满：6 项以内一排，再多分成两排等数，不让最后一项单独落到第二排
        <dl
          className="grid grid-cols-2 gap-x-6 gap-y-5 @xl:grid-cols-3 @5xl:grid-cols-[repeat(var(--cols),minmax(0,1fr))]"
          style={{ "--cols": shown.length <= 6 ? shown.length : Math.ceil(shown.length / 2) } as React.CSSProperties}
        >
          {shown.map((m) => {
            const sample = metricSample(m);
            const delta = metricDelta(m, prev);
            return (
              <Figure
                key={m.key}
                size="xl"
                label={m.label}
                value={metricValue(m)}
                hint={SALES_HINT[m.key] && `${SALES_HINT[m.key]}${m.money ? originals(m.money) : ""}`}
                note={
                  (sample || delta) && (
                    <>
                      {sample}
                      {sample && delta && <br />}
                      {delta}
                    </>
                  )
                }
              />
            );
          })}
        </dl>
      )}
      {d.assessmentProgress && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="text-sm leading-6 font-semibold">我的考核进度</h3>
          <p className="text-xs leading-5 text-balance text-muted-foreground">本月本人数据，对照考核目标线</p>
          <AssessmentProgressTable items={d.assessmentProgress} />
        </div>
      )}
      {d.quality?.kind === "mine" && <MyQuality q={d.quality} />}
    </Block>
  );
}

// ---------- 考核进度（REQ-DASH-006）：员工在「我的指标」里，组长单独一块，管理员看每位组长 ----------

export const PLATFORM_NAME: Record<AssessmentPlatform, string> = { shopee: "Shopee", tiktok: "TikTok Shop" };
export const PROGRESS_LABEL: Record<AssessmentMetric, string> = { first_reply_avg_sec: "人工首响平均", replied_12h_rate: "12 小时回复率", ai_resolution_rate: "AI 独立解决率" };

function targetText(p: AssessmentProgress) {
  if (p.target === null) return <span className="text-muted-foreground">未设目标</span>;
  return <UnitValue text={p.metric === "first_reply_avg_sec" ? `不超过 ${replyTime(p.target)}` : `不低于 ${percent(p.target)}`} />;
}

function actualText(p: AssessmentProgress) {
  if (p.actual === null) return <span className="text-muted-foreground">{p.status === "insufficient" ? "数据不足" : "—"}</span>;
  return p.metric === "first_reply_avg_sec" ? <UnitValue text={replyTime(p.actual)} /> : percent(p.actual);
}

function ProgressStatus({ status }: { status: AssessmentProgress["status"] }) {
  if (status === "met")
    return (
      <span className="inline-flex items-center gap-1 font-medium text-(--console-text-success)">
        <CircleCheckIcon className="size-4 text-(--semantic-color-feedback-success)" aria-hidden />
        达标
      </span>
    );
  if (status === "missed")
    return (
      <span className="inline-flex items-center gap-1 font-medium text-(--console-text-warning)">
        <TriangleAlertIcon className="size-4 text-(--semantic-color-feedback-warning)" aria-hidden />
        未达标
      </span>
    );
  return <span className="text-muted-foreground">{status === "no_target" ? "未设目标" : `数据不足（满 ${MIN_SAMPLE} 才判定）`}</span>;
}

const PROGRESS_COLS = ["考核项", "目标线", "本月实际", "样本", "结果"] as const;

function AssessmentProgressTable({ items }: { items: AssessmentProgress[] }) {
  return (
    <div className="@container -mx-2 mt-2">
      <Table className={STACK_BELOW_LG} style={stackLabels(PROGRESS_COLS)}>
        <TableCaption className="sr-only">我的考核进度：按平台对照考核目标线</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">平台</TableHead>
            <TableHead scope="col">考核项</TableHead>
            <TableHead scope="col" numeric>
              目标线
            </TableHead>
            <TableHead scope="col" numeric>
              本月实际
            </TableHead>
            <TableHead scope="col" numeric>
              样本
            </TableHead>
            <TableHead scope="col">结果</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((p) => (
            <TableRow key={`${p.platform}-${p.metric}`}>
              <TableCell>{PLATFORM_NAME[p.platform]}</TableCell>
              <TableCell>{PROGRESS_LABEL[p.metric]}</TableCell>
              <TableCell numeric>{targetText(p)}</TableCell>
              <TableCell numeric>{actualText(p)}</TableCell>
              <TableCell numeric>{num(p.sample)}</TableCell>
              <TableCell className="whitespace-normal">
                <ProgressStatus status={p.status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const LEAD_HINT = `负责店铺里已结束的 AI 接待会话中，全程没有人工参与就结束的占比，两个平台分开算，样本满 ${MIN_SAMPLE} 才判定。目标线由管理员设。`;

/** 组长「我的考核」 */
export function LeadAssessmentPanel({ items }: { items: AssessmentProgress[] }) {
  return (
    <Block title="我的考核" description="本月负责店铺的 AI 独立解决率，对照考核目标线" hint={LEAD_HINT}>
      <AssessmentProgressTable items={items} />
    </Block>
  );
}

const LEAD_COLS = ["平台", "目标线", "本月实际", "样本", "结果"] as const;

/** 管理员「组长考核」：每位组长每个平台一行 */
export function LeadsPanel({ leads }: { leads: TodayLead[] }) {
  return (
    <Block title="组长考核" description="本月各组长负责店铺的 AI 独立解决率" hint={LEAD_HINT}>
      {leads.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">还没有负责店铺的组长。</p>
      ) : (
        <div className="@container -mx-2">
          <Table className={STACK_BELOW_LG} style={stackLabels(LEAD_COLS)}>
            <TableCaption className="sr-only">组长考核：按组长和平台对照 AI 独立解决率目标线</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">组长</TableHead>
                {LEAD_COLS.map((c) => (
                  <TableHead key={c} scope="col" numeric={c === "目标线" || c === "本月实际" || c === "样本"}>
                    {c}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.flatMap((l) =>
                l.assessment.map((p) => (
                  <TableRow key={`${l.membershipId}-${p.platform}`}>
                    <TableCell>{l.name}</TableCell>
                    <TableCell>{PLATFORM_NAME[p.platform]}</TableCell>
                    <TableCell numeric>{targetText(p)}</TableCell>
                    <TableCell numeric>{actualText(p)}</TableCell>
                    <TableCell numeric>{num(p.sample)}</TableCell>
                    <TableCell className="whitespace-normal">
                      <ProgressStatus status={p.status} />
                    </TableCell>
                  </TableRow>
                )),
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
}

// ---------- 员工的质检结果 ----------

function MyQuality({ q }: { q: Extract<TodayQuality, { kind: "mine" }> }) {
  const judged = q.correct + q.incorrect;
  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-sm leading-6 font-semibold">我的质检</h3>
          <p className="text-xs leading-5 text-pretty text-muted-foreground">近 {q.weeks} 周，不计入考核，只有你和组长、管理员看得到</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/quality">{q.unread > 0 ? `看 ${num(q.unread)} 条没看过的结果` : "去质检"}</Link>
        </Button>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-5 @xl:grid-cols-3">
        <Figure size="xl" label="抽到" value={`${num(q.sampled)} 段`} note={`已复核 ${num(q.reviewed)} 段`} />
        <Figure size="xl" label="答对" value={judged ? `${num(q.correct)} / ${num(judged)}` : "—"} hint="复核过、有依据能判的里答对的。" />
        <Figure size="xl" label="平台规则命中" value={`${num(q.ruleHits)} 次`} hint="站外引导、索要好评、不当用语、12 小时未回复。" />
      </dl>
    </div>
  );
}
