"use client";

// 质检页（/quality，FLOW-QUALITY、REQ-OPS-001）共用的部件：地址栏参数、查询键与取数、标签、会话原文、骨架。
// 首版用于辅导，不计入考核；没初判、没有依据的样本只标状态，不显示成合格。
import { useQuery } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  ImageIcon,
  LanguagesIcon,
  PackageIcon,
  PaperclipIcon,
  ReceiptTextIcon,
  SmileIcon,
  TicketPercentIcon,
  TriangleAlertIcon,
  TruckIcon,
  Undo2Icon,
  VideoIcon,
  type LucideIcon,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  FACT_VERDICT_LABEL,
  FOCUS_REASON_LABEL,
  REPLY_SOURCE_LABEL,
  REVIEW_FACT_LABEL,
  REVIEW_RULE_LABEL,
  type QualityFactStatus,
  type QualityFactVerdict,
  type QualityMessage,
  type QualityReview,
  type QualitySampleDetail,
  type QualitySampleItem,
  type QualitySummary,
} from "@/contracts/quality";
import { HintIcon } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";

export type QualityTab = "review" | "hits" | "overview" | "mine" | "rules";
export type QualityView = "todo" | "done";
export type QualityWeeks = 1 | 4;

const TABS: QualityTab[] = ["review", "hits", "overview", "mine", "rules"];

/** 页签、待复核/已复核、时间范围、打开的样本都进地址栏（INT-020）：刷新、分享、前进后退一致。
 *  这一页只在浏览器里取数，改的又只是查询参数，所以直接写 history：Next 会同步 useSearchParams，
 *  不向服务端要页面载荷，页签和选中项在点下的那一帧就换。 */
export function useQualityParams() {
  const params = useSearchParams();
  const pathname = usePathname();
  const update = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (mode === "push") window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  };
  const rawTab = params.get("tab");
  const tab: QualityTab = TABS.includes(rawTab as QualityTab) ? (rawTab as QualityTab) : "review";
  const view: QualityView = params.get("view") === "done" ? "done" : "todo";
  const weeks: QualityWeeks = params.get("weeks") === "4" ? 4 : 1;
  return { tab, view, weeks, week: params.get("week"), hitStatus: params.get("hits") === "all" ? ("all" as const) : ("open" as const), sample: params.get("sample"), update };
}

export const qualityKey = ["quality"] as const;
export const sampleKey = (id: string) => ["quality", "sample", id] as const;

export const summaryKey = ["quality", "summary"] as const;

/** 页签上的待复核数与未关闭命中数 */
export function useQualitySummary(enabled: boolean) {
  return useQuery({ queryKey: summaryKey, queryFn: () => api.get<QualitySummary>("/api/v1/quality/summary"), enabled });
}

export function useSampleDetail(id: string) {
  return useQuery({ queryKey: sampleKey(id), queryFn: () => api.get<QualitySampleDetail>(`/api/v1/quality/samples/${encodeURIComponent(id)}`) });
}

export const pct = (r: number) => `${Math.round(r * 100)}%`;

/** 面板表面：白底、大圆角、Clean 的卡片投影 */
export const SURFACE = "rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)";

export type Hue = "green" | "orange" | "red" | "blue" | "purple";

/** 线形图标配同色相浅底；不给色相时用中性底 */
export function IconChip({ icon: Icon, hue }: { icon: LucideIcon; hue?: Hue }) {
  return (
    <Icon
      aria-hidden
      className={cn("size-6 shrink-0 rounded-sm p-1", !hue && "bg-muted text-muted-foreground")}
      style={hue && { color: `var(--semantic-color-dashboard-${hue}-text)`, backgroundColor: `var(--semantic-color-dashboard-${hue}-soft)` }}
    />
  );
}

/** 区块标题：图标、标题、一行说明，右侧放这一块的操作或状态；低频的口径解释放 hint，以标题旁「i」的悬停提示给出 */
export function SectionHeader({
  icon,
  hue,
  title,
  description,
  hint,
  level = 2,
  children,
}: {
  icon?: LucideIcon;
  hue?: Hue;
  title: string;
  description?: string;
  hint?: React.ReactNode;
  level?: 2 | 3;
  children?: React.ReactNode;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-start gap-2.5">
        {icon && <IconChip icon={icon} hue={hue} />}
        <div className="min-w-0">
          <Heading className="type-section-title flex items-center gap-1.5 leading-6">
            {title}
            {hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>}
          </Heading>
          {description && <p className="mt-0.5 text-xs text-pretty text-muted-foreground">{description}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

export type StatItem = { label: string; value: React.ReactNode; note: React.ReactNode; tone?: "warn" | "error"; icon: LucideIcon; hue?: Hue };

const STAT_CELL = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 bg-card px-4 py-3 sm:grid-cols-[minmax(0,1fr)] sm:content-start sm:gap-y-1 sm:py-4 md:px-5";

/** 同一组数字放在一块面板里，格子之间只留一条细线。手机上每项一行：名称和说明在左，数字在右；宽屏按列排。
 *  细线是容器底色从 1px 间隙里透出来的，className 给的列数要能被项数整除，否则空格子会露出底色。 */
export function StatStrip({ label, items, className }: { label: string; items: StatItem[]; className?: string }) {
  return (
    <div role="group" aria-label={label}>
      <dl className={cn(SURFACE, "grid grid-cols-[minmax(0,1fr)] gap-px overflow-hidden bg-border", className)}>
        {items.map(({ label, value, note, tone, icon, hue }) => (
          <div key={label} className={STAT_CELL}>
            <dt className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
              <IconChip icon={icon} hue={hue} />
              {label}
            </dt>
            <dd className="col-start-2 row-span-2 row-start-1 self-center text-2xl font-semibold tabular-nums sm:col-start-1 sm:row-span-1 sm:row-start-auto sm:self-auto">{value}</dd>
            <dd className={cn("text-xs text-pretty", tone === "warn" ? "text-(--semantic-color-feedback-warning)" : tone === "error" ? "text-destructive" : "text-muted-foreground")}>{note}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const TAG_ICON = { error: CircleAlertIcon, warn: TriangleAlertIcon, success: CircleCheckIcon } as const;

/** 小标签：规则命中、初判状态、复核结论。有问题、待留意、通过三类除了底色还各带一个图形。
 *  三种彩色标签的字都是语义色混入 15% 正文色：浅底是半透明的，会透出行的悬停层和选中底，字用语义色原值时对比度不到 4.5∶1 */
export function Tag({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: "neutral" | "error" | "warn" | "success"; className?: string }) {
  const Icon = tone === "neutral" ? null : TAG_ICON[tone];
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-medium whitespace-nowrap",
        tone === "neutral" && "bg-well text-muted-foreground forced-colors:outline",
        tone === "error" && "bg-(--semantic-color-feedback-error-soft) text-(--console-text-error)",
        tone === "warn" && "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)",
        tone === "success" && "bg-(--semantic-color-feedback-success-soft) text-(--console-text-success)",
        className,
      )}
    >
      {Icon && <Icon aria-hidden className="size-3" />}
      {children}
    </span>
  );
}

/** AI 初判状态：没初判、初判失败、没有依据都不显示成合格；有置信度时跟在结论后面 */
export function FactTag({ status, verdict, confidence }: { status: QualityFactStatus; verdict: QualityFactVerdict | null; confidence?: number | null }) {
  if (status === "pending") return <Tag>AI 未检</Tag>;
  if (status === "failed") return <Tag tone="warn">AI 检查失败</Tag>;
  if (status === "no_basis") return <Tag>没有依据</Tag>;
  if (!verdict) return <Tag>AI 未检</Tag>;
  const tone = verdict === "fail" ? "error" : verdict === "unsure" ? "warn" : "success";
  return (
    <Tag tone={tone}>
      AI 初判{FACT_VERDICT_LABEL[verdict]}
      {confidence != null && <span className="tabular-nums opacity-80">{pctConfidence(confidence)}</span>}
    </Tag>
  );
}

/** 置信度写成百分比 */
export const pctConfidence = (c: number) => `${Math.round(c * 100)}%`;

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

/** 触屏上切换钮加高到 44px，鼠标下保持紧凑 */
export const TOUCH_TOGGLE = "pointer-coarse:min-h-11 pointer-coarse:px-3";

/** 近 1 周 / 近 4 周 */
export function WeeksToggle({ weeks, onChange }: { weeks: QualityWeeks; onChange: (w: QualityWeeks) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={String(weeks)} onValueChange={(v) => v && onChange(v === "4" ? 4 : 1)} aria-label="时间范围">
      <ToggleGroupItem value="1" className={TOUCH_TOGGLE}>
        近 1 周
      </ToggleGroupItem>
      <ToggleGroupItem value="4" className={TOUCH_TOGGLE}>
        近 4 周
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** 抽样来源：随机抽样不标，重点抽查写原因 */
export function SourceTag({ item }: { item: Pick<QualitySampleItem, "source" | "focusReason"> }) {
  if (item.source !== "focus") return null;
  return <Tag tone="warn">重点抽查{item.focusReason ? ` · ${FOCUS_REASON_LABEL[item.focusReason]}` : ""}</Tag>;
}

/** 被抽对象的称呼：成员名，被抽的是 AI 时写「AI · 店铺」 */
export const subjectName = (item: Pick<QualitySampleItem, "subject" | "memberName">) => (item.subject === "ai" ? "AI 自动回复" : (item.memberName ?? "成员已不在团队"));

/** 页签名后的数字：0 不显示 */
export function TabCount({ n, label }: { n: number | undefined; label: string }) {
  if (!n) return null;
  return (
    <span className="ml-1 rounded-full bg-accent px-1.5 text-xs text-(--semantic-color-text-link) tabular-nums" aria-label={`${n} ${label}`}>
      {n}
    </span>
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

// 没有文字的消息在占位字前配一个图形，表里没有的类型用回形针
const TYPE_ICON: Record<string, LucideIcon> = {
  image: ImageIcon,
  video: VideoIcon,
  sticker: SmileIcon,
  product_card: PackageIcon,
  order_card: ReceiptTextIcon,
  logistics_card: TruckIcon,
  return_card: Undo2Icon,
  coupon_card: TicketPercentIcon,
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

// 超过这个字数的名字算超长。详情里它在消息头只写身份：买家和被抽客服的全名在详情头部，不在每条消息上再排一遍
const LONG_NAME = 40;
const SENDER_ROLE: Partial<Record<QualityMessage["from"], string>> = { buyer: "买家", agent: "客服", platform_human: "平台后台" };

// 本方气泡按发送方分底色：客服浅蓝，AI 浅紫，平台后台和平台机器人用中性底
const OURS_BUBBLE: Record<string, string> = {
  agent: "bg-(--semantic-color-dashboard-blue-soft) inset-ring-(--semantic-color-dashboard-blue-strong)",
  ai: "bg-(--semantic-color-dashboard-purple-soft) inset-ring-(--semantic-color-dashboard-purple-strong)",
};

// 系统消息：居中的一行小字，两侧各一条细线
const SYSTEM_LINE =
  "flex items-center gap-3 text-xs text-muted-foreground before:h-px before:min-w-4 before:flex-1 before:bg-border after:h-px after:min-w-4 after:flex-1 after:bg-border";

/** 会话原文：买家在左，本方在右并标来源；marks 里的那几条（规则命中、初判指出）加框并写明原因。
 *  同一方连着发的几条靠近排，名字只显示在第一条上，读屏仍逐条读到；没有文字的消息显示图形和占位字，译文在原文下方隔一条细线。
 *  roleForLongNames 由详情传：超长的名字在消息头换成身份（买家、客服、平台后台） */
export function Transcript({
  messages,
  buyerName,
  tz,
  marks,
  roleForLongNames,
}: {
  messages: QualityMessage[];
  buyerName: string;
  tz: string;
  marks?: Map<string, string>;
  roleForLongNames?: boolean;
}) {
  if (messages.length === 0) return <p className="text-sm text-muted-foreground">这段会话没有可显示的消息。</p>;
  return (
    <ol className="grid gap-3" aria-label="会话原文">
      {messages.map((m, i) => {
        const at = inTz(m.at, tz, "MM-dd HH:mm");
        if (m.from === "system") {
          return (
            <li key={m.id} className={SYSTEM_LINE}>
              <span className="flex min-w-0 flex-wrap justify-center gap-x-2 [overflow-wrap:anywhere]">
                <span>{msgText(m)}</span>
                <span className="tabular-nums">{at}</span>
              </span>
            </li>
          );
        }
        const ours = m.from !== "buyer";
        const mark = marks?.get(m.id);
        const name = senderLabel(m, buyerName);
        const prev = messages[i - 1];
        const sameSender = !!prev && prev.from === m.from && senderLabel(prev, buyerName) === name;
        // 换成身份只改显示的字；是不是同一方仍按全名比，换了人照样再写一次
        const label = roleForLongNames && name.length > LONG_NAME ? (SENDER_ROLE[m.from] ?? name) : name;
        const AttachmentIcon = m.text?.trim() ? null : (TYPE_ICON[m.type] ?? PaperclipIcon);
        return (
          // li 是定位元素，藏起来的名字才跟着这一条滚
          <li key={m.id} className={cn("relative flex min-w-0 flex-col gap-1", ours ? "items-end" : "items-start", sameSender && "-mt-1.5")}>
            <span className={cn("flex max-w-full flex-wrap items-center gap-x-2 text-xs text-muted-foreground [overflow-wrap:anywhere]", ours && "justify-end")}>
              <span className={sameSender ? "sr-only" : "font-medium text-foreground"}>{label}</span>
              {m.source && <span>{REPLY_SOURCE_LABEL[m.source]}</span>}
              <span className="tabular-nums">{at}</span>
              {mark && <span className="font-medium text-(--semantic-color-text-link)">{mark}</span>}
            </span>
            <div
              className={cn(
                "max-w-[min(32rem,86%)] min-w-0 rounded-lg px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]",
                // 买家气泡是面板白底加细投影；本方气泡是浅彩底，边界用同色相深一档的内描边
                ours ? cn("rounded-tr-sm inset-ring", OURS_BUBBLE[m.from] ?? "bg-accent inset-ring-border") : "rounded-tl-sm bg-card shadow-field",
                // 强制配色下投影和内描边都画不出来，没加框的气泡补一圈系统色轮廓
                mark ? "outline-2 outline-offset-2 outline-(--semantic-color-text-link)" : "forced-colors:outline",
              )}
            >
              {AttachmentIcon ? (
                <p className="flex items-center gap-1.5 text-muted-foreground">
                  <AttachmentIcon aria-hidden className="size-4 shrink-0" />
                  {msgText(m)}
                </p>
              ) : (
                <p>{msgText(m)}</p>
              )}
              {m.translation && (
                <p className="mt-1.5 flex gap-1.5 pt-1.5 text-xs text-muted-foreground shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)]">
                  <LanguagesIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  <span className="min-w-0">{m.translation}</span>
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const bar = "animate-none bg-muted motion-safe:animate-pulse";

/** 会话原文的骨架：左右交替的气泡，高度和圆角同一行字的真实气泡 */
export function TranscriptSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid gap-3" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("flex flex-col gap-1", i % 2 ? "items-end" : "items-start")}>
          <Skeleton className={cn(bar, "h-4 w-28 bg-border")} />
          <Skeleton className={cn(bar, "h-10 rounded-lg bg-border", i % 2 ? "w-2/5 rounded-tr-sm" : "w-3/5 rounded-tl-sm")} />
        </div>
      ))}
    </div>
  );
}

/** 数字面板的骨架：格子、列数与 StatStrip 对位 */
export function StatStripSkeleton({ n, className }: { n: number; className?: string }) {
  return (
    <div className={cn(SURFACE, "grid grid-cols-[minmax(0,1fr)] gap-px overflow-hidden bg-border", className)} aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={STAT_CELL}>
          <Skeleton className={cn(bar, "h-6 w-28")} />
          <Skeleton className={cn(bar, "col-start-2 row-span-2 row-start-1 h-8 w-12 self-center sm:col-start-1 sm:row-span-1 sm:row-start-auto sm:self-auto")} />
          <Skeleton className={cn(bar, "h-4 w-36 max-w-full")} />
        </div>
      ))}
    </div>
  );
}

export const skeletonBar = bar;
