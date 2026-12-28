"use client";

// 一件事的处理记录（voc2 方案 §5.3 ⑦、§7.5）：发现、又达到、认领、转交、备注、出专题、分享、解决、回看结论，按时间从早到晚排成一条线。
// 每条前面的图标按类型给，时间按商户时区；谁做的写在前面，系统自动记的（发现、又达到、回看、提醒）不写人。
import {
  BanIcon,
  BellIcon,
  CheckCheckIcon,
  CheckIcon,
  ChevronsUpIcon,
  FileTextIcon,
  MessageSquareIcon,
  MinusIcon,
  RadarIcon,
  RotateCcwIcon,
  RotateCwIcon,
  Share2Icon,
  TrendingUpIcon,
  UserCheckIcon,
  UserPlusIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import type { VocItem, VocItemEvent } from "@/contracts/voc-v2";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { basisText } from "./voc-fmt";

const ICON: Record<VocItemEvent["type"], LucideIcon> = {
  detected: RadarIcon,
  hit: TrendingUpIcon,
  upgraded: ChevronsUpIcon,
  claimed: UserCheckIcon,
  assigned: UserPlusIcon,
  team: UsersIcon,
  note: MessageSquareIcon,
  report: FileTextIcon,
  shared: Share2Icon,
  resolved: CheckIcon,
  dismissed: BanIcon,
  reopened: RotateCcwIcon,
  reviewed: CheckCheckIcon,
  stale: BellIcon,
};

/** 处理记录：发现、认领、备注、出专题、分享、解决、回看结论，按时间从早到晚 */
export function ItemTimeline({ events, tz }: { events: VocItemEvent[]; tz: string }) {
  if (events.length === 0) return <p className="text-sm text-muted-foreground">还没有处理记录。</p>;
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <ol className="flex flex-col" aria-label="处理记录">
      {sorted.map((e, i) => {
        const Icon = ICON[e.type] ?? MessageSquareIcon;
        return (
          <li key={e.id} className="relative flex gap-3 pb-4 last:pb-0">
            {/* 连到下一条的竖线：从图标下缘画到这一条的底 */}
            {i < sorted.length - 1 && <span aria-hidden className="absolute top-7 bottom-0 left-3 w-px -translate-x-1/2 bg-line" />}
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-well text-(--semantic-color-text-secondary)">
              <Icon aria-hidden className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-sm text-pretty [overflow-wrap:anywhere]">
                {e.by && <span className="font-medium">{e.by} </span>}
                {e.text}
              </p>
              <time dateTime={e.at} className="text-xs text-muted-foreground tabular-nums">
                {inTz(e.at, tz, "yyyy-MM-dd HH:mm")}
              </time>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** 场景、需求这类没有突增线的事，回看说的是同一个数处理前后变没变 */
export const reviewText = (item: Pick<VocItem, "review" | "kind">) => (item.review ? (["spike", "high", "manual"].includes(item.kind) ? REVIEW_TEXT : PLAIN_TEXT)[item.review.result] : "");
/** 回看结论（解决满 2 个整周后自动算）的三种说法 */
const REVIEW_TEXT = { effective: "处理后回到了平时水平", relapsed: "处理后又升了", unclear: "变化不明显" } as const;
const PLAIN_TEXT = { effective: "处理后有改善", relapsed: "处理后又升了", unclear: "没有明显变化" } as const;
const REVIEW_STYLE = {
  effective: { icon: CheckCheckIcon, className: "text-(--console-text-success)" },
  relapsed: { icon: RotateCwIcon, className: "text-(--console-text-error)" },
  unclear: { icon: MinusIcon, className: "text-muted-foreground" },
} as const;

/** 回看结论：一句话，下面是处理前后两个数和平时；这件事还没回看时不渲染 */
export function ReviewResult({ item, className }: { item: Pick<VocItem, "review" | "found" | "kind">; className?: string }) {
  const r = item.review;
  if (!r) return null;
  const s = REVIEW_STYLE[r.result];
  const basis = item.found.basis;
  return (
    <span className={cn("flex flex-col gap-0.5", className)}>
      <span className="inline-flex items-center gap-1 text-sm">
        <s.icon aria-hidden className={cn("size-3.5 shrink-0", s.className)} />
        {reviewText(item)}
      </span>
      {(r.before !== null || r.after !== null) && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {basisText(r.before, basis)} → {basisText(r.after, basis)}
          {r.base !== null && `，平时 ${basisText(r.base, basis)}`}
        </span>
      )}
    </span>
  );
}
