"use client";

// 工单与订单的统计、筛选和导出共用同一套窄屏布局。
import { ArrowUpRightIcon, ChevronDownIcon, CircleAlertIcon, DownloadIcon, SlidersHorizontalIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Figure = {
  label: string;
  /** 统计还没返回时不传：标签照常显示，数字和说明用占位条，返回后各行高度不变 */
  value?: number;
  note?: React.ReactNode;
  tone?: "warn" | "error";
  href?: string;
  /** 链接的去向，作为描述读出；名称来自卡内的标题、数字和说明，这里不重复它们 */
  linkLabel?: string;
};

/** 要人处理的数字：数字与说明同色，说明行首带图形，不只靠颜色区分 */
const TONE = {
  warn: { text: "text-(--console-text-warning)", Mark: TriangleAlertIcon },
  error: { text: "text-(--semantic-color-feedback-error)", Mark: CircleAlertIcon },
} as const;
const BAR = "animate-none rounded-sm bg-muted motion-safe:animate-pulse";

/** 筛选下拉的外观：选了具体值时浅蓝底加蓝字，回到「全部」恢复原样 */
export function filterClass(active: boolean) {
  return cn("max-md:min-h-11", active && "bg-(--aui-info-soft) font-medium text-(--console-text-info)");
}

export function ListSummary({ label, unit, figures }: { label: string; unit: string; figures: Figure[] }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <section aria-label={label} aria-busy={figures.some((f) => f.value === undefined) || undefined} className="@container relative rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
      {/* 窄屏右侧留出开关的位置：开关绝对定位在首行，展开成两列时不随内容下移。容器不足 20rem 时四格放不下数字和单位，未展开也排两列 */}
      <div id={id} className={cn("grid pr-11 pl-1.5 md:grid-cols-4 md:px-0", expanded ? "grid-cols-2" : "grid-cols-4 @max-xs:grid-cols-2")}>
        {figures.map(({ label, value, note, tone, href, linkLabel }, i) => {
          const hintId = linkLabel ? `${id}-hint-${i}` : undefined;
          const ready = value !== undefined;
          const Mark = tone && TONE[tone].Mark;
          const content = (
            <>
              <span className="text-xs text-balance text-muted-foreground md:text-[13px] md:leading-5">{label}</span>
              <span className={cn("flex flex-wrap items-baseline gap-x-1 text-xl font-semibold tabular-nums md:text-[1.75rem] md:leading-9 md:tracking-[-0.02em]", tone && TONE[tone].text)}>
                {ready ? (
                  <>
                    {value}
                    {/* 窄屏四个数排一行时不带单位，展开成两列后再写 */}
                    <span className={cn("text-xs font-normal tracking-normal text-muted-foreground", !expanded && "max-md:hidden")}>{unit}</span>
                    {href && <ArrowUpRightIcon className="size-3.5 self-center text-(--semantic-color-text-link)" aria-hidden />}
                  </>
                ) : (
                  <Skeleton className={cn(BAR, "my-1 h-5 w-9 md:my-1.5 md:h-6")} />
                )}
              </span>
              <span className={cn("flex items-start gap-1 text-xs text-pretty [overflow-wrap:anywhere]", !expanded && "max-md:hidden", tone ? TONE[tone].text : "text-muted-foreground")}>
                {ready ? (
                  <>
                    {Mark && <Mark aria-hidden className="mt-px size-3.5 shrink-0" />}
                    <span className="min-w-0">{note}</span>
                  </>
                ) : (
                  <Skeleton className={cn(BAR, "my-0.5 h-3 w-24 max-w-full")} />
                )}
              </span>
            </>
          );
          // 同排共享标题、数字、注释三行。窄屏标题换行时，整排数字仍在同一条基线上。
          const cell = "relative row-span-3 grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_1fr] gap-y-0.5 px-1.5 py-2 supports-[grid-template-rows:subgrid]:grid-rows-subgrid md:gap-y-0.5 md:px-5 md:py-4 md:before:absolute md:before:inset-y-4 md:before:left-0 md:before:border-l md:before:border-border md:first:before:hidden";
          return href && ready ? (
            <Fragment key={label}>
              <Link href={href} aria-describedby={hintId} className={cn(cell, "state-layer focus-ring rounded-(--semantic-radius-md)")}>
                {content}
              </Link>
              {/* 放在链接外：不进链接的名称，也不占统计格的三行 */}
              {hintId && <span id={hintId} hidden>{linkLabel}</span>}
            </Fragment>
          ) : (
            <div key={label} className={cell}>{content}</div>
          );
        })}
      </div>
      <Button type="button" variant="ghost" size="icon" className="absolute top-1.5 right-0.5 size-11 aria-expanded:bg-muted md:hidden" aria-label="统计明细" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
        <ChevronDownIcon className={cn("transition-transform duration-(--semantic-motion-duration-fast) motion-reduce:transition-none", expanded && "rotate-180")} />
      </Button>
    </section>
  );
}

export function ListTools({ primary, active, clear, exportHref, children }: {
  primary: React.ReactNode;
  active: string[];
  clear?: () => void;
  exportHref: string;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 md:gap-y-2 md:px-4 md:py-2.5">
      {primary}
      <Button type="button" size="sm" variant="outline" className="min-h-11 aria-expanded:bg-accent md:hidden" aria-label="筛选" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontalIcon />
        筛选{active.length > 0 && <span className="font-semibold text-(--semantic-color-text-link) tabular-nums">{active.length}</span>}
      </Button>
      <div id={id} className={cn("flex-wrap items-center gap-2 max-md:order-last max-md:basis-full md:contents", expanded ? "flex" : "hidden")}>
        {children}
      </div>
      {clear && (
        <div className="flex min-w-0 items-center justify-between gap-2 max-md:order-last max-md:basis-full">
          <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere] md:hidden">{active.join(" · ")}</span>
          <Button variant="ghost" size="sm" className="text-muted-foreground max-md:min-h-11" onClick={clear}>
            <XIcon />
            清除筛选
          </Button>
        </div>
      )}
      <Button asChild variant="ghost" size="sm" className="ml-auto text-muted-foreground max-md:size-11">
        <a href={exportHref} download>
          <DownloadIcon />
          <span className="max-md:sr-only">导出</span>
        </a>
      </Button>
    </div>
  );
}
