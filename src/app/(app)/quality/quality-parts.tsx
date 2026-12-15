"use client";

// 质检页（/quality，FLOW-QUALITY、REQ-OPS-001）共用的部件：地址栏参数、查询键与取数、标签、会话原文、骨架。
// 首版用于辅导，不计入考核；没初判、没有依据的样本只标状态，不显示成合格。
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  FACT_VERDICT_LABEL,
  REPLY_SOURCE_LABEL,
  REVIEW_FACT_LABEL,
  REVIEW_RULE_LABEL,
  type QualityFactStatus,
  type QualityFactVerdict,
  type QualityMessage,
  type QualityReview,
  type QualitySampleDetail,
} from "@/contracts/quality";
import { Panel } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";

export type QualityTab = "review" | "overview" | "mine" | "rules";
export type QualityView = "todo" | "done";
export type QualityDays = 7 | 30;

const TABS: QualityTab[] = ["review", "overview", "mine", "rules"];

/** 页签、待复核/已复核、时间范围、打开的样本都进地址栏（INT-020）：刷新、分享、前进后退一致 */
export function useQualityParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // 连续两次改参数时，第二次要叠在第一次之上，不能读还没更新的地址栏
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (params.toString() === pending.current) pending.current = null;
  }, [params]);
  const update = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const next = new URLSearchParams(pending.current ?? window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    pending.current = qs;
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (mode === "push") router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  };
  const rawTab = params.get("tab");
  const tab: QualityTab = TABS.includes(rawTab as QualityTab) ? (rawTab as QualityTab) : "review";
  const view: QualityView = params.get("view") === "done" ? "done" : "todo";
  const days: QualityDays = params.get("days") === "30" ? 30 : 7;
  return { tab, view, days, sample: params.get("sample"), update };
}

export const qualityKey = ["quality"] as const;
export const sampleKey = (id: string) => ["quality", "sample", id] as const;

export function useSampleDetail(id: string) {
  return useQuery({ queryKey: sampleKey(id), queryFn: () => api.get<QualitySampleDetail>(`/api/v1/quality/samples/${encodeURIComponent(id)}`) });
}

export const pct = (r: number) => `${Math.round(r * 100)}%`;

/** 小标签：规则命中、初判状态、复核结论 */
export function Tag({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: "neutral" | "error" | "warn" | "success"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-(--semantic-radius-pill) border px-2 text-xs font-medium whitespace-nowrap",
        tone === "neutral" && "border-border text-(--semantic-color-text-secondary)",
        tone === "error" && "border-transparent bg-destructive/10 text-destructive",
        tone === "warn" && "border-transparent bg-(--semantic-color-feedback-warning)/12 text-(--semantic-color-feedback-warning)",
        tone === "success" && "border-transparent bg-(--semantic-color-feedback-success)/12 text-(--semantic-color-feedback-success)",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** AI 初判状态：没初判、初判失败、没有依据都不显示成合格 */
export function FactTag({ status, verdict }: { status: QualityFactStatus; verdict: QualityFactVerdict | null }) {
  if (status === "pending") return <Tag>AI 未检</Tag>;
  if (status === "failed") return <Tag tone="warn">AI 检查失败</Tag>;
  if (status === "no_basis") return <Tag>没有依据</Tag>;
  if (!verdict) return <Tag>AI 未检</Tag>;
  const tone = verdict === "fail" ? "error" : verdict === "unsure" ? "warn" : "success";
  return <Tag tone={tone}>AI 初判{FACT_VERDICT_LABEL[verdict]}</Tag>;
}

/** 复核结论标签：事实一枚，有规则结论再加一枚 */
export function ReviewTags({ review }: { review: QualityReview }) {
  const factTone = review.fact === "incorrect" ? "error" : review.fact === "correct" ? "success" : "neutral";
  return (
    <>
      <Tag tone={factTone}>复核：{REVIEW_FACT_LABEL[review.fact]}</Tag>
      {review.rule && <Tag tone={review.rule === "confirmed" ? "error" : "neutral"}>{REVIEW_RULE_LABEL[review.rule]}</Tag>}
    </>
  );
}

/** 近 7 天 / 近 30 天 */
export function DaysToggle({ days, onChange }: { days: QualityDays; onChange: (d: QualityDays) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={String(days)} onValueChange={(v) => v && onChange(v === "30" ? 30 : 7)} aria-label="时间范围">
      <ToggleGroupItem value="7">近 7 天</ToggleGroupItem>
      <ToggleGroupItem value="30">近 30 天</ToggleGroupItem>
    </ToggleGroup>
  );
}

const TYPE_TEXT: Record<string, string> = {
  image: "[图片]",
  video: "[视频]",
  sticker: "[表情]",
  product_card: "[商品卡片]",
  order_card: "[订单卡片]",
  logistics_card: "[物流卡片]",
  return_card: "[退货卡片]",
  coupon_card: "[优惠券]",
};

const msgText = (m: QualityMessage) => m.text?.trim() || TYPE_TEXT[m.type] || "[其他消息]";

function senderLabel(m: QualityMessage, buyerName: string) {
  switch (m.from) {
    case "buyer":
      return buyerName;
    case "agent":
      return m.senderName ?? "客服";
    case "ai":
      return "AI";
    case "platform_human":
      return m.senderName ?? "平台后台";
    case "platform_bot":
      return "平台机器人";
    default:
      return "系统";
  }
}

/** 会话原文：买家在左，本方在右并标来源；marks 里的那几条（规则命中、初判指出）加框并写明原因 */
export function Transcript({ messages, buyerName, tz, marks }: { messages: QualityMessage[]; buyerName: string; tz: string; marks?: Map<string, string> }) {
  if (messages.length === 0) return <p className="text-sm text-muted-foreground">这段会话没有可显示的消息。</p>;
  return (
    <ol className="grid gap-3" aria-label="会话原文">
      {messages.map((m) => {
        const at = inTz(m.at, tz, "MM-dd HH:mm");
        if (m.from === "system") {
          return (
            <li key={m.id} className="flex flex-wrap justify-center gap-x-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              <span>{msgText(m)}</span>
              <span className="tabular-nums">{at}</span>
            </li>
          );
        }
        const ours = m.from !== "buyer";
        const mark = marks?.get(m.id);
        return (
          <li key={m.id} className={cn("flex min-w-0 flex-col gap-1", ours ? "items-end" : "items-start")}>
            <span className={cn("flex max-w-full flex-wrap items-center gap-x-2 text-xs text-muted-foreground [overflow-wrap:anywhere]", ours && "justify-end")}>
              <span>{senderLabel(m, buyerName)}</span>
              {m.source && <span>{REPLY_SOURCE_LABEL[m.source]}</span>}
              <span className="tabular-nums">{at}</span>
              {mark && <span className="font-medium text-(--semantic-color-text-link)">{mark}</span>}
            </span>
            <div
              className={cn(
                "max-w-[min(32rem,90%)] min-w-0 rounded-lg px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]",
                ours ? "rounded-tr-sm bg-accent" : "rounded-tl-sm bg-muted",
                mark && "outline-2 outline-offset-2 outline-(--semantic-color-text-link)",
              )}
            >
              <p>{msgText(m)}</p>
              {m.translation && <p className="mt-1 text-xs text-(--semantic-color-text-secondary)">{m.translation}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const bar = "animate-none bg-muted motion-safe:animate-pulse";

/** 会话原文的骨架：左右交替的气泡 */
export function TranscriptSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid gap-3" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("flex flex-col gap-1", i % 2 ? "items-end" : "items-start")}>
          <Skeleton className={cn(bar, "h-3.5 w-32")} />
          <Skeleton className={cn(bar, "h-12 w-3/5")} />
        </div>
      ))}
    </div>
  );
}

/** 一屏 Stat 格的骨架，和 Stat 的版面对位 */
export function StatSkeletons({ n }: { n: number }) {
  return Array.from({ length: n }, (_, i) => (
    <Panel as="div" key={i} className="flex flex-col gap-2">
      <Skeleton className={cn(bar, "h-5 w-24")} />
      <Skeleton className={cn(bar, "h-9 w-20")} />
      <Skeleton className={cn(bar, "h-4 w-36")} />
    </Panel>
  ));
}

export const skeletonBar = bar;
