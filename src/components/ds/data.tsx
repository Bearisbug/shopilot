import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Tag } from "./display";
import { TipContent } from "./tip";

/** 标题块：36/40 标题加一行 13/18 说明，上 20 下 16；页面用 h1，页内大分区用 h2 */
export function TitleBlock({ as: Heading = "h2", title, children, className }: { as?: "h1" | "h2" | "h3"; title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("pt-5 pb-4", className)}>
      <Heading className="t-title">{title}</Heading>
      <p className="t-body mt-1 font-medium">{children}</p>
    </div>
  );
}

/** 指标格：大数字加单位，底下一行左右各一段说明；alert 是右上角的超时标签 */
export function Metric({ value, unit, left, right, alert, className }: { value: number; unit: string; left: string; right: string; alert?: string; className?: string }) {
  return (
    <div className={cn("relative flex min-h-41 flex-col justify-between px-8 pt-3 pb-4", className)}>
      <p className="flex items-baseline gap-2">
        <span className="t-metric tabular-nums">{value}</span>
        <span className="t-body relative -top-1 text-muted-foreground">{unit}</span>
      </p>
      {alert && (
        <Tag tone="overdue" className="self-start sm:absolute sm:top-5.5 sm:right-8">
          {alert}
        </Tag>
      )}
      <p className="t-body flex flex-wrap justify-between gap-x-4 font-medium">
        <span>{left}</span>
        <span>{right}</span>
      </p>
    </div>
  );
}

/** 进度节点：走过的黑底，正在处理的用模块主色，没到的只有描边；走过的连线是实线，没到的是点线。表格里用 s（高 19），详情里用 l（高 32） */
export function StatusSteps({ steps, current, size = "s", className }: { steps: readonly string[]; current: number; size?: "s" | "l"; className?: string }) {
  return (
    <ol className={cn("flex items-center whitespace-nowrap", size === "l" ? "text-base font-medium" : "text-xs font-semibold", className)}>
      {steps.map((s, i) => {
        const active = i === current && i > 0 && i < steps.length - 1;
        return (
          <li key={s} aria-current={i === current ? "step" : undefined} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className={cn(size === "l" ? "w-10 max-sm:w-4" : "w-4.5", "border-t border-(--ui-solid-line)", i > current && "border-dotted")} />}
            <span
              className={cn(
                "flex items-center border",
                size === "l" ? "h-8 rounded-lg px-4.25" : "h-4.75 rounded-md px-1.5",
                active ? "border-(--ui-primary-line) bg-primary text-primary-foreground" : "border-(--ui-solid-line)",
                !active && i <= current && "border-(--ui-solid) bg-(--ui-solid) text-background",
              )}
            >
              {s}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const BAR_TONE = { waiting: "bg-(--ui-solid)", active: "bg-primary", overdue: "bg-(--ui-overdue)" } as const;

/** 进度条：高 6，填充是已用掉的比例。没人处理黑色，处理中用模块主色，超时整条红 */
export function ProgressBar({ used, tone, className }: { used: number; tone: keyof typeof BAR_TONE; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("h-1.5 overflow-hidden rounded-full bg-(--ui-track)", className)}>
      <div className={cn("h-full rounded-full", BAR_TONE[tone])} style={{ width: `${tone === "overdue" ? 100 : used * 100}%` }} />
    </div>
  );
}

/** 时限条：宽 134 的进度条，下面一行说明 */
export function DeadlineBar({ used, tone, note }: { used: number; tone: keyof typeof BAR_TONE; note: readonly [string, string] }) {
  const overdue = tone === "overdue";
  return (
    <div className="w-33.5">
      <ProgressBar used={used} tone={tone} />
      <p className={cn("mt-3 font-medium whitespace-nowrap", overdue ? "text-xs" : "t-micro")}>{note.join(" · ")}</p>
    </div>
  );
}

/** 时间牌：时、分各一块 25 见方的黑底白字；不是今天的，前面加一颗描边日期胶囊。指到出提示，写完整时间 full */
export function TimeFlap({ date, time, full, className }: { date?: string; time: string; full: string; className?: string }) {
  const [hour, minute] = time.split(":");
  const flap = "grid size-6.25 place-items-center rounded-md bg-(--ui-solid) text-background";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time className={cn("inline-flex cursor-default items-center text-base leading-none font-semibold tabular-nums", className)}>
          <span className="sr-only">{full}</span>
          <span aria-hidden="true" className="flex items-center gap-0.5">
            {date && <span className="mr-0.5 flex h-6.25 items-center rounded-full border border-(--ui-solid-line) px-1.75">{date}</span>}
            <span className={flap}>{hour}</span>
            <span className={flap}>{minute}</span>
          </span>
        </time>
      </TooltipTrigger>
      <TipContent className="tabular-nums">{full}</TipContent>
    </Tooltip>
  );
}
