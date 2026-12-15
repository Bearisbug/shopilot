"use client";

// 工单与订单的统计、筛选和导出共用同一套窄屏布局。
import { ArrowUpRightIcon, ChevronDownIcon, DownloadIcon, SlidersHorizontalIcon, XIcon, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Figure = {
  label: string;
  value: number;
  icon: LucideIcon;
  hue: "blue" | "teal" | "orange" | "purple" | "pink" | "green";
  note: React.ReactNode;
  tone?: "warn" | "error";
  href?: string;
  linkLabel?: string;
};

const TONE = { warn: "text-(--semantic-color-feedback-warning)", error: "text-(--semantic-color-feedback-error)" } as const;

export function ListSummary({ label, unit, figures }: { label: string; unit: string; figures: Figure[] }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <section aria-label={label} className="flex items-start rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
      <div id={id} className={cn("grid min-w-0 flex-1 md:grid-cols-4", expanded ? "grid-cols-2" : "grid-cols-4")}>
        {figures.map(({ label, value, icon: Icon, hue, note, tone, href, linkLabel }) => {
          const color = `--semantic-color-dashboard-${hue}`;
          const content = (
            <>
              <span className="flex items-center justify-center gap-2 text-xs text-balance text-muted-foreground md:justify-start md:text-[13px] md:font-medium">
                <Icon
                  aria-hidden
                  className="hidden size-6 shrink-0 rounded-sm p-1 md:block"
                  style={{ color: `var(${color}-text)`, backgroundColor: `var(${color}-soft)` }}
                />
                {label}
              </span>
              <span className={cn("flex flex-wrap items-baseline justify-center gap-1 text-xl font-semibold tabular-nums md:justify-start md:text-2xl", tone && TONE[tone])}>
                {value}
                <span className="text-xs font-normal text-muted-foreground">{unit}</span>
                {href && <ArrowUpRightIcon className="size-3.5 self-center text-(--semantic-color-text-link)" aria-hidden />}
              </span>
              <span className={cn("mt-1 text-xs text-pretty [overflow-wrap:anywhere] md:block", !expanded && "hidden", tone ? TONE[tone] : "text-muted-foreground")}>{note}</span>
            </>
          );
          // 同排共享标题、数字、注释三行。窄屏标题换行时，整排数字仍在同一条基线上。
          const cell = "relative row-span-3 grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_1fr] gap-y-0.5 px-0.5 py-2 text-center supports-[grid-template-rows:subgrid]:grid-rows-subgrid md:px-4 md:text-left md:before:absolute md:before:inset-y-4 md:before:left-0 md:before:border-l md:first:before:hidden";
          return href ? (
            <Link key={label} href={href} aria-label={linkLabel} className={cn(cell, "state-layer focus-ring rounded-(--semantic-radius-md)")}>
              {content}
            </Link>
          ) : (
            <div key={label} className={cell}>{content}</div>
          );
        })}
      </div>
      <Button type="button" variant="ghost" size="icon" className="my-2 size-11 self-center md:hidden" aria-label="统计明细" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
        <ChevronDownIcon className={cn(expanded && "rotate-180")} />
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
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 md:gap-y-2 md:py-3">
      {primary}
      <Button type="button" size="sm" variant="outline" className="min-h-11 md:hidden" aria-label="筛选" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontalIcon />
        筛选{active.length > 0 && <span className="text-(--semantic-color-text-link) tabular-nums">{active.length}</span>}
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
      <Button asChild variant="outline" size="sm" className="ml-auto max-md:size-11">
        <a href={exportHref} download>
          <DownloadIcon />
          <span className="max-md:sr-only">导出</span>
        </a>
      </Button>
    </div>
  );
}
