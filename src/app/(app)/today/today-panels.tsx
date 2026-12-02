"use client";

// 今日看板的待处理队列、店铺卡与「AI 做了什么」：只接 API-DASH-008 的响应渲染。
import { CircleAlertIcon, InboxIcon, StoreIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { PlatformBadge } from "@/components/common/platform-badge";
import { EmptyState, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MIN_SAMPLE, type Ratio } from "@/contracts/dashboard";
import { SAVED_MINUTES_PER_SEGMENT, type TodayAiAction, type TodayAiSummary, type TodayQueueItem, type TodayResponse, type TodayShop } from "@/contracts/today";
import { duration, inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num, pct, replyTime } from "../dashboard/dashboard-lib";

/** 比率；样本不足时写「数据不足」，不写 0% 或 100% */
export function RatioValue({ r }: { r: Ratio }) {
  const p = pct(r);
  return p === null ? <span className="text-muted-foreground">数据不足</span> : <>{p}%</>;
}

export const sampleNote = (den: number, sufficient: boolean) => (sufficient ? `样本 ${num(den)}` : `样本 ${num(den)}，满 ${MIN_SAMPLE} 才计算`);

/** 标签 + 数值 + 一行说明；放在 <dl> 里 */
export function Figure({ label, value, note, size = "lg" }: { label: string; value: React.ReactNode; note?: React.ReactNode; size?: "lg" | "xl" }) {
  return (
    <div className="min-w-0">
      <dt className={size === "xl" ? "text-sm text-muted-foreground" : "text-xs text-muted-foreground"}>{label}</dt>
      <dd className={cn("mt-0.5 font-semibold tracking-tight tabular-nums", size === "xl" ? "text-2xl" : "text-lg")}>{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-muted-foreground tabular-nums">{note}</dd>}
    </div>
  );
}

// ---------- 员工待处理队列（FLOW-TODAY S3） ----------

export function QueuePanel({ id, items, generatedAt, wbHref }: { id: string; items: TodayQueueItem[]; generatedAt: string; wbHref?: string }) {
  // 窄屏上队列在简报下面、可能在视口外：展开后滚到能看见
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [id]);
  const at = new Date(generatedAt).getTime();
  return (
    <Panel id={id} className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-(--semantic-motion-duration-base)">
      <PanelHeader title="待处理队列" description="等你回复的会话，按截止时间排：最早一条没回的买家消息之后 12 小时">
        {wbHref && (
          <Link href={wbHref} className="focus-ring rounded-sm text-sm font-medium text-(--semantic-color-text-link)">
            在工作台查看
          </Link>
        )}
      </PanelHeader>
      {items.length === 0 ? (
        <EmptyState icon={InboxIcon} title="没有等你回复的会话" description="你处理中的会话里买家发来新消息后，会按截止时间排在这里。" />
      ) : (
        <Table>
          <TableCaption className="sr-only">待处理队列，按截止时间排序</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">买家</TableHead>
              <TableHead scope="col">剩余时间 · 最久等待</TableHead>
              <TableHead scope="col">AI 草稿</TableHead>
              <TableHead scope="col">店铺</TableHead>
              <TableHead scope="col" className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((q) => {
              const late = q.remainingSec < 0;
              return (
                <TableRow key={q.conversationId}>
                  <TableCell className="font-medium">{q.buyerName}</TableCell>
                  <TableCell className="tabular-nums">
                    <span className={cn("block", late && "font-medium text-destructive")}>{late ? `已超时 ${duration(-q.remainingSec)}` : `剩 ${duration(q.remainingSec)}`}</span>
                    <span className="block text-xs text-muted-foreground">最久等待 {duration((at - new Date(q.oldestUnrepliedAt).getTime()) / 1000)}</span>
                  </TableCell>
                  <TableCell className={q.hasDraft ? undefined : "text-muted-foreground"}>{q.hasDraft ? "有草稿" : "无"}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <PlatformBadge platform={q.platform} />
                      {q.shopName}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <Link href={q.href} aria-label={`去回复 ${q.buyerName}`} className="focus-ring rounded-sm font-medium text-(--semantic-color-text-link)">
                      去回复
                    </Link>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

// ---------- 店铺卡 ----------

function ShopStatus({ s }: { s: TodayShop }) {
  if (s.status === "ok") return null;
  const expiring = s.status === "expiring";
  const Icon = expiring ? TriangleAlertIcon : CircleAlertIcon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap", expiring ? "text-(--semantic-color-feedback-warning)" : "text-destructive")}>
      <Icon className="size-3.5" aria-hidden />
      {expiring ? "授权快过期" : "同步失败"}
    </span>
  );
}

function ShopCard({ s }: { s: TodayShop }) {
  return (
    <Panel as="div" className="flex h-full flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold break-words">{s.name}</p>
            <PlatformBadge platform={s.platform} market={s.market} className="mt-1" />
          </div>
          <ShopStatus s={s} />
        </div>
        {s.status !== "ok" && s.statusDetail && <p className="text-xs text-muted-foreground">{s.statusDetail}</p>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Figure label="会话段" value={num(s.segments)} />
        <Figure label="等待回复" value={num(s.waiting)} />
        <Figure label="AI 独立解决" value={num(s.aiResolved)} />
        <Figure label="转人工" value={num(s.handedOff)} />
        <Figure label="人工首响平均" value={replyTime(s.firstReplyAvgSec)} note={s.firstReplyAvgSec === null ? "今天还没有人工首响" : undefined} />
        <Figure label="12 小时回复率" value={<RatioValue r={s.replied12h} />} note={sampleNote(s.replied12h.den, s.replied12h.rate !== null)} />
      </dl>
    </Panel>
  );
}

export function ShopsSection({ d, canConnect }: { d: TodayResponse; canConnect: boolean }) {
  return (
    <section aria-labelledby="today-shops" className="flex flex-col gap-3">
      <div className="pt-2">
        <h2 id="today-shops" className="text-lg font-semibold">
          店铺
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">今天 0 点到现在 · {d.scopeLabel}</p>
      </div>
      {d.shops.length === 0 ? (
        <Panel as="div">
          <EmptyState
            icon={StoreIcon}
            title={canConnect ? "还没有接入店铺" : "还没有你负责的店铺"}
            description={canConnect ? "接入 Shopee 或 TikTok Shop 店铺后，每家店今天的会话进展会显示在这里。" : "管理员给你分配负责店铺后，这里显示每家店今天的会话进展。"}
            action={
              canConnect && (
                <Button asChild>
                  <Link href="/shops/connect">去接入店铺</Link>
                </Button>
              )
            }
          />
        </Panel>
      ) : (
        <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {d.shops.map((s) => (
            <li key={s.shopId}>
              <ShopCard s={s} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- AI 做了什么 / AI 帮我 ----------

const ACTION_LABEL: Record<TodayAiAction["kind"], string> = { sent: "AI 回复", handoff: "转人工", draft: "辅助草稿", ticket: "建工单", agent: "Agent" };

function savedTime(min: number) {
  if (min < 60) return `${num(min)} 分钟`;
  const rest = min % 60;
  return `${num(Math.floor(min / 60))} 小时${rest ? ` ${rest} 分钟` : ""}`;
}

function MonthValue({ v }: { v: NonNullable<TodayAiSummary["monthValue"]> }) {
  return (
    <div className="mb-6 rounded-md bg-(--semantic-color-surface-warm) p-4">
      <h3 className="text-sm font-semibold">本月价值摘要</h3>
      <dl className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Figure size="xl" label="AI 接待段" value={num(v.aiSegments)} note={v.aiShare.rate === null ? sampleNote(v.aiShare.den, false) : `占全部会话段 ${pct(v.aiShare)}%（共 ${num(v.aiShare.den)} 段）`} />
        <Figure size="xl" label="AI 独立解决" value={`${num(v.aiResolved)} 段`} note="未经人工即结束" />
        <Figure size="xl" label="节省人工时长" value={savedTime(v.savedMinutes)} note={`AI 独立解决段 × 每段 ${SAVED_MINUTES_PER_SEGMENT} 分钟`} />
      </dl>
    </div>
  );
}

function HandoffTop({ items }: { items: TodayAiSummary["handoffTop"] }) {
  const max = Math.max(1, ...items.map((h) => h.count));
  return (
    <div>
      <h3 className="text-sm font-semibold">转人工原因前三</h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">今天还没有转人工的会话段。</p>
      ) : (
        <ol className="mt-3 flex flex-col gap-3">
          {items.map((h) => (
            <li key={h.reason}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 break-words">{h.label}</span>
                <span className="shrink-0 font-medium tabular-nums">{num(h.count)} 段</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden>
                <div className="h-full rounded-full bg-(--semantic-color-text-link)" style={{ width: `${(h.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function RecentActions({ items, tz }: { items: TodayAiAction[]; tz: string }) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold">最近 AI 动作</h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">今天 AI 还没有接待或起草。</p>
      ) : (
        <ol className="mt-2 flex flex-col divide-y divide-border">
          {items.map((r, i) => (
            <li key={`${r.at}-${i}`} className="flex items-baseline gap-3 py-2 text-sm">
              <time dateTime={r.at} className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">
                {inTz(r.at, tz, "HH:mm")}
              </time>
              <span className="inline-flex h-5 shrink-0 items-center rounded-sm border border-border px-1.5 text-xs whitespace-nowrap text-muted-foreground">{ACTION_LABEL[r.kind]}</span>
              <span className="min-w-0 flex-1 break-words">
                {r.href ? (
                  <Link href={r.href} className="focus-ring rounded-sm text-(--semantic-color-text-link)">
                    {r.label}
                  </Link>
                ) : (
                  r.label
                )}
                {r.shopName && <span className="text-muted-foreground"> · {r.shopName}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function AiPanel({ d, tz }: { d: TodayResponse; tz: string }) {
  const a = d.aiSummary;
  if (d.role === "agent") {
    return (
      <Panel>
        <PanelHeader title="AI 帮我" description="本月你发出的 AI 辅助草稿" />
        <dl className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          <Figure size="xl" label="发出的 AI 草稿" value={`${num(a.draftsSent + a.draftsEditedSent)} 张`} />
          <Figure size="xl" label="原样发送" value={`${num(a.draftsSent)} 张`} />
          <Figure size="xl" label="改后发送" value={`${num(a.draftsEditedSent)} 张`} />
        </dl>
      </Panel>
    );
  }
  return (
    <Panel>
      <PanelHeader title="AI 做了什么" description="今天 0 点到现在" />
      {a.monthValue && <MonthValue v={a.monthValue} />}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex flex-col gap-6">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5">
            <Figure
              size="xl"
              label="AI 接待占比"
              value={<RatioValue r={a.aiShare} />}
              note={a.aiShare.rate === null ? sampleNote(a.aiShare.den, false) : `AI 接待 ${num(a.aiShare.num)} / 全部 ${num(a.aiShare.den)} 段`}
            />
            <Figure size="xl" label="AI 独立解决" value={`${num(a.aiResolved)} 段`} />
            <Figure size="xl" label="转人工" value={`${num(a.handedOff)} 段`} />
            <Figure size="xl" label="Agent 完成任务" value={`${num(a.agentRuns)} 个`} />
          </dl>
          <HandoffTop items={a.handoffTop} />
        </div>
        <RecentActions items={a.recent} tz={tz} />
      </div>
    </Panel>
  );
}
