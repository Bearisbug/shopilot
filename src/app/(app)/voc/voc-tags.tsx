"use client";

// 买家之声的判定标签、处理状态、可靠程度（voc2 方案 §5.4）：状态色配图标和文字，不单靠颜色。
import { BanIcon, CheckCheckIcon, CheckIcon, ChevronsUpIcon, CircleDashedIcon, Columns3Icon, EyeIcon, HistoryIcon, LightbulbIcon, LoaderIcon, RotateCwIcon, TrendingUpIcon, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VOC_ITEM_STATUS_LABEL, type VocItem, type VocItemStatus, type VocMoney, type VocReliability } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import { currencyText, moneyText } from "./voc-fmt";

const WARN = "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)";
const OK = "bg-(--semantic-color-feedback-success-soft) text-(--console-text-success)";
const INFO = "bg-(--semantic-color-dashboard-blue-soft) text-(--console-text-blue)";

export type VocState = NonNullable<VocItem["state"]>;
export const STATE_LABEL: Record<VocState, string> = { confirm: "确认突增", observe: "观察中", high: "持续偏高", chance: "机会" };
const STATE_STYLE: Record<VocState, { icon: LucideIcon; className?: string; variant?: "destructive" | "secondary" }> = {
  confirm: { icon: TrendingUpIcon, variant: "destructive" },
  observe: { icon: EyeIcon, className: WARN },
  high: { icon: ChevronsUpIcon, className: WARN },
  chance: { icon: LightbulbIcon, variant: "secondary" },
};

/** 判定标签：确认突增、观察中、持续偏高、机会 */
export function StateTag({ state, className }: { state: VocState; className?: string }) {
  const s = STATE_STYLE[state];
  return (
    <Badge variant={s.variant} className={cn(s.className, className)}>
      <s.icon aria-hidden />
      {STATE_LABEL[state]}
    </Badge>
  );
}

/** 附加标签：整列偏高（一半以上产品一起升）、又升了（解决后回看仍达到突增线）、处理过（同一个键之前处理过） */
export function ExtraTag({ kind, className }: { kind: "column" | "relapsed" | "handled"; className?: string }) {
  if (kind === "relapsed")
    return (
      <Badge variant="destructive" className={className}>
        <RotateCwIcon aria-hidden />
        又升了
      </Badge>
    );
  const Icon = kind === "column" ? Columns3Icon : HistoryIcon;
  return (
    <Badge variant="secondary" className={className}>
      <Icon aria-hidden />
      {kind === "column" ? "整列偏高" : "处理过"}
    </Badge>
  );
}

const STATUS_STYLE: Record<VocItemStatus, { icon: LucideIcon; className?: string; variant?: "secondary" | "outline" }> = {
  new: { icon: CircleDashedIcon, className: WARN },
  doing: { icon: LoaderIcon, className: INFO },
  resolved: { icon: CheckIcon, className: OK },
  reviewed: { icon: CheckCheckIcon, variant: "secondary" },
  dismissed: { icon: BanIcon, variant: "secondary" },
};

/** 处理状态：待认领、处理中、已解决、已复盘、不处理 */
export function StatusTag({ status, className }: { status: VocItemStatus; className?: string }) {
  const s = STATUS_STYLE[status];
  return (
    <Badge variant={s.variant} className={cn(s.className, className)}>
      <s.icon aria-hidden />
      {VOC_ITEM_STATUS_LABEL[status]}
    </Badge>
  );
}

/** 样本少：数字变灰，旁边这个标签；why 是原因（「不到 10 段」），悬停给出 */
export function LowTag({ why, className }: { why?: string | null; className?: string }) {
  const tag = (
    <Badge variant="outline" className={cn("text-muted-foreground", className)} tabIndex={why ? 0 : undefined}>
      样本少
    </Badge>
  );
  if (!why) return tag;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{tag}</TooltipTrigger>
      <TooltipContent>{why}</TooltipContent>
    </Tooltip>
  );
}

/** 可靠程度决定数字的墨色：样本少变灰，算不了更浅 */
export const reliabilityInk = (r: VocReliability) => (r === "ok" ? undefined : "text-muted-foreground");

/** 金额：「约 ¥12,400」，悬停列出各币种原值 */
export function Money({ value, className }: { value: VocMoney; className?: string }) {
  const detail = currencyText(value);
  const text = <span className={cn("tabular-nums", className)}>{moneyText(value)}</span>;
  if (!detail) return text;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("focus-ring rounded-sm tabular-nums", className)}>
          {moneyText(value)}
        </span>
      </TooltipTrigger>
      <TooltipContent className="tabular-nums">各币种原值：{detail}。按参考汇率折成人民币，是估算。</TooltipContent>
    </Tooltip>
  );
}
