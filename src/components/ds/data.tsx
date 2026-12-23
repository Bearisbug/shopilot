import { cn } from "@/lib/utils";
import { Tag } from "./display";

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

/** 进度节点：走过的黑底，正在处理的用模块主色，没到的只有描边；走过的连线是实线，没到的是点线 */
export function StatusSteps({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <ol className="flex items-center text-xs font-semibold whitespace-nowrap">
      {steps.map((s, i) => {
        const active = i === current && i > 0 && i < steps.length - 1;
        return (
          <li key={s} aria-current={i === current ? "step" : undefined} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className={cn("w-4.5 border-t border-foreground", i > current && "border-dotted")} />}
            <span
              className={cn(
                "flex h-4.75 items-center rounded-md border px-1.5",
                active ? "border-(--ui-primary-line) bg-primary text-primary-foreground" : "border-foreground",
                !active && i <= current && "bg-foreground text-background",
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

const BAR_TONE = { waiting: "bg-foreground", active: "bg-primary", overdue: "bg-(--ui-overdue)" } as const;

/** 时限条：宽 134、高 6，填充是已用掉的比例。没人处理黑色，处理中用模块主色，超时整条红 */
export function DeadlineBar({ used, tone, note }: { used: number; tone: keyof typeof BAR_TONE; note: readonly [string, string] }) {
  const overdue = tone === "overdue";
  return (
    <div className="w-33.5">
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-(--ui-track)">
        <div className={cn("h-full rounded-full", BAR_TONE[tone])} style={{ width: `${overdue ? 100 : used * 100}%` }} />
      </div>
      <p className={cn("mt-3 font-medium whitespace-nowrap", overdue ? "text-xs" : "t-micro")}>{note.join(" · ")}</p>
    </div>
  );
}

/** 时间牌：时、分各一块 25 见方的黑底白字；不是今天的，前面加一颗描边日期胶囊 */
export function TimeFlap({ date, time, className }: { date?: string; time: string; className?: string }) {
  const [hour, minute] = time.split(":");
  const flap = "grid size-6.25 place-items-center rounded-md bg-foreground text-background";
  return (
    <time className={cn("inline-flex items-center gap-0.5 text-base leading-none font-semibold tabular-nums", className)}>
      {date && <span className="mr-0.5 flex h-6.25 items-center rounded-full border border-foreground px-1.75">{date}</span>}
      <span className={flap}>{hour}</span>
      <span className="sr-only">:</span>
      <span className={flap}>{minute}</span>
    </time>
  );
}

/** 环形图：内径是外径的四成，从 3 点钟方向顺时针排，颜色依次取 --ui-chart-1 到 5；图例写全了数字，图本身对读屏隐藏 */
export function Donut({ items, className }: { items: readonly { label: string; count: number }[]; className?: string }) {
  const total = items.reduce((n, d) => n + d.count, 0);
  const share = items.map((d) => (d.count / total) * 100);
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-8", className)}>
      <ul className="flex flex-col gap-2.5">
        {items.map((d, i) => (
          <li key={d.label} className="flex items-center gap-1.5 text-[0.8125rem]/4 font-medium tabular-nums">
            <span aria-hidden="true" className="size-4" style={{ background: `var(--ui-chart-${i + 1})` }} />
            {d.label} {Math.round(share[i])}%（{d.count}）
          </li>
        ))}
      </ul>
      <svg viewBox="0 0 240 240" aria-hidden="true" className="size-60 shrink-0">
        {items.map((d, i) => (
          <circle
            key={d.label}
            cx="120"
            cy="120"
            r="84"
            fill="none"
            strokeWidth="72"
            pathLength="100"
            stroke={`var(--ui-chart-${i + 1})`}
            strokeDasharray={`${share[i]} ${100 - share[i]}`}
            strokeDashoffset={-share.slice(0, i).reduce((a, b) => a + b, 0)}
          />
        ))}
      </svg>
    </div>
  );
}
