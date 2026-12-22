"use client";

// 今日看板「我的指标」与员工「我的考核进度」。显示项存浏览器本地（REQ-DASH-004，FLOW-TODAY S4），不进服务端。
import { CircleCheckIcon, RotateCcwIcon, Settings2Icon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { MIN_SAMPLE } from "@/contracts/dashboard";
import { todayMetricsStorageKey, type AssessmentMetric, type AssessmentPlatform, type AssessmentProgress, type TodayMetric, type TodayMetricKey, type TodayResponse } from "@/contracts/today";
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
import type { Role } from "@/lib/permissions";
import { Block, Insufficient, STACK_BELOW_LG, UnitValue, stackLabels } from "../dashboard/board-parts";
import { num, replyTime } from "../dashboard/dashboard-lib";
import { Figure } from "./today-panels";

/** 存过的显示项；没存过或读不出来时为 null（按 defaultVisible） */
function readChoice(role: Role): string[] | null {
  try {
    const raw = window.localStorage.getItem(todayMetricsStorageKey(role));
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : null;
  } catch {
    return null;
  }
}

function writeChoice(role: Role, keys: string[] | null) {
  try {
    if (keys) window.localStorage.setItem(todayMetricsStorageKey(role), JSON.stringify(keys));
    else window.localStorage.removeItem(todayMetricsStorageKey(role));
  } catch {
    // 隐私模式等存不进时，只在这次打开里生效
  }
}

/** 比率与目标线百分数保留一位小数（95.5%） */
const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

function metricValue(m: TodayMetric): React.ReactNode {
  if (m.value === null) return m.unit === "ratio" ? <Insufficient /> : "—";
  if (m.unit === "ratio") return percent(m.value);
  if (m.unit === "seconds") return replyTime(m.value);
  return num(m.value);
}

function metricSample(m: TodayMetric): string | null {
  if (m.sample === null || m.unit === "count") return null;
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
  return diff === 0 ? `与${prev}持平` : `较${prev} ${diff > 0 ? "+" : "−"}${num(Math.abs(diff))}`;
}

export function MetricsPanel({ d }: { d: TodayResponse }) {
  const [chosen, setChosen] = useState<string[] | null>(() => readChoice(d.role));
  const shown = d.metrics.filter((m) => (chosen ? chosen.includes(m.key) : m.defaultVisible));
  const shownKeys = new Set<TodayMetricKey>(shown.map((m) => m.key));
  const staff = d.role === "agent";
  const prev = staff ? "上月" : "前 7 天";

  const update = (keys: string[] | null) => {
    setChosen(keys);
    writeChoice(d.role, keys);
  };
  const toggle = (key: TodayMetricKey, on: boolean) => update(d.metrics.filter((m) => (m.key === key ? on : shownKeys.has(m.key))).map((m) => m.key));

  return (
    <Block
      title={staff ? "我的指标" : "团队指标"}
      description={staff ? "本月本人数据，对比上月" : "近 7 天（含今天），对比再前 7 天"}
      hint={`比率的样本满 ${MIN_SAMPLE} 才计算，不满时写「数据不足」。`}
      className="@container"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Settings2Icon />
              显示项
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>选择要显示的指标</DropdownMenuLabel>
            {d.metrics.map((m) => (
              <DropdownMenuCheckboxItem key={m.key} checked={shownKeys.has(m.key)} onCheckedChange={(on) => toggle(m.key, on === true)} onSelect={(e) => e.preventDefault()}>
                {m.label}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={chosen === null} onSelect={() => update(null)}>
              <RotateCcwIcon />
              恢复默认
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {shown.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">
          没有选择要显示的指标。
          <Button variant="link" className="h-auto p-0 align-baseline" onClick={() => update(null)}>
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
      {d.assessmentProgress && <AssessmentProgressTable items={d.assessmentProgress} />}
    </Block>
  );
}

// ---------- 员工「我的考核进度」（REQ-DASH-006） ----------

const PLATFORM_NAME: Record<AssessmentPlatform, string> = { shopee: "Shopee", tiktok: "TikTok Shop" };
const PROGRESS_LABEL: Record<AssessmentMetric, string> = { first_reply_avg_sec: "人工首响平均", replied_12h_rate: "12 小时回复率" };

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
    <div className="mt-5 border-t border-border pt-4">
      <h3 className="text-sm leading-6 font-semibold">我的考核进度</h3>
      <p className="text-xs leading-5 text-balance text-muted-foreground">本月本人数据，对照组长设的考核目标线</p>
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
    </div>
  );
}
