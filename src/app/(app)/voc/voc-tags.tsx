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
/** 不带底色的写法：行首、表格列里的标签只留图标和字，字和这一块的左边线对齐 */
const PLAIN = "inline-flex items-center gap-1 text-xs leading-5 font-medium whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0";
const INK = { danger: "text-destructive", warn: "text-(--console-text-warning)", ok: "text-(--console-text-success)", info: "text-(--console-text-blue)", quiet: "text-muted-foreground" };

export type VocState = NonNullable<VocItem["state"]>;
export const STATE_LABEL: Record<VocState, string> = { confirm: "确认突增", observe: "观察中", high: "持续偏高", chance: "机会" };
const STATE_STYLE: Record<VocState, { icon: LucideIcon; ink: string; className?: string; variant?: "destructive" | "secondary" }> = {
  confirm: { icon: TrendingUpIcon, ink: INK.danger, variant: "destructive" },
  observe: { icon: EyeIcon, ink: INK.warn, className: WARN },
  high: { icon: ChevronsUpIcon, ink: INK.warn, className: WARN },
  chance: { icon: LightbulbIcon, ink: INK.quiet, variant: "secondary" },
};

/** 判定标签：确认突增、观察中、持续偏高、机会 */
export function StateTag({ state, className, plain }: { state: VocState; className?: string; plain?: boolean }) {
  const s = STATE_STYLE[state];
  if (plain)
    return (
      <span className={cn(PLAIN, s.ink, className)}>
        <s.icon aria-hidden />
        {STATE_LABEL[state]}
      </span>
    );
  return (
    <Badge variant={s.variant} className={cn(s.className, className)}>
      <s.icon aria-hidden />
      {STATE_LABEL[state]}
    </Badge>
  );
}

/** 附加标签：整列偏高（一半以上产品一起升）、又升了（解决后回看仍达到突增线）、处理过（同一个键之前处理过） */
export function ExtraTag({ kind, className, plain }: { kind: "column" | "relapsed" | "handled"; className?: string; plain?: boolean }) {
  const Icon = kind === "relapsed" ? RotateCwIcon : kind === "column" ? Columns3Icon : HistoryIcon;
  const text = kind === "relapsed" ? "又升了" : kind === "column" ? "整列偏高" : "处理过";
  if (plain)
    return (
      <span className={cn(PLAIN, kind === "relapsed" ? INK.danger : INK.quiet, className)}>
        <Icon aria-hidden />
        {text}
      </span>
    );
  if (kind === "relapsed")
    return (
      <Badge variant="destructive" className={className}>
        <Icon aria-hidden />
        {text}
      </Badge>
    );
  return (
    <Badge variant="secondary" className={className}>
      <Icon aria-hidden />
      {text}
    </Badge>
  );
}

const STATUS_STYLE: Record<VocItemStatus, { icon: LucideIcon; ink: string; className?: string; variant?: "secondary" | "outline" }> = {
  new: { icon: CircleDashedIcon, ink: INK.warn, className: WARN },
  doing: { icon: LoaderIcon, ink: INK.info, className: INFO },
  resolved: { icon: CheckIcon, ink: INK.ok, className: OK },
  reviewed: { icon: CheckCheckIcon, ink: INK.quiet, variant: "secondary" },
  dismissed: { icon: BanIcon, ink: INK.quiet, variant: "secondary" },
};

/** 处理状态：待认领、处理中、已解决、已复盘、不处理 */
export function StatusTag({ status, className, plain }: { status: VocItemStatus; className?: string; plain?: boolean }) {
  const s = STATUS_STYLE[status];
  if (plain)
    return (
      <span className={cn(PLAIN, s.ink, className)}>
        <s.icon aria-hidden />
        {VOC_ITEM_STATUS_LABEL[status]}
      </span>
    );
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
    <span className={cn("text-xs font-normal whitespace-nowrap text-muted-foreground", why && "focus-ring hint-underline cursor-help rounded-sm", className)} tabIndex={why ? 0 : undefined}>
      样本少
    </span>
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
