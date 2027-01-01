import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FROST, Tag } from "./display";
import { Ms, type MsName } from "./icons";
import { InfoTip, TipContent } from "./tip";

/** 标题块：36/40 标题加一行 13/18 说明，上 20 下 16；页面用 h1，页内大分区用 h2 */
export function TitleBlock({ as: Heading = "h2", title, children, className }: { as?: "h1" | "h2" | "h3"; title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("pt-5 pb-4", className)}>
      <Heading className="t-title">{title}</Heading>
      <p className="t-body mt-1 font-medium">{children}</p>
    </div>
  );
}

/** 模块页的外框：上面是页头，标题左边留 32，下面一条分割线，不跟着滚；下面的内容自己滚。children 是滚动区（工单用 ListScroll，其他用带 scroll-y 的 main），页面左右边距也是 32。
 *  bar 是盖在滚动区顶上的筛选栏（FilterBar），滚动区要写 pt-11 给它让位；它在滚动区外面，滚到头回弹时不会被拉下来 */
export function ModulePage({ title, note, tools, bar, children }: { title: string; note: string; /** 页头右边，放搜索 */ tools?: React.ReactNode; bar?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <div data-enter="page" className="border-b">
        <header className="flex flex-wrap items-center justify-between gap-x-8 px-8">
          <TitleBlock as="h1" title={title}>
            {note}
          </TitleBlock>
          {tools}
        </header>
      </div>
      <div className="relative grid min-h-0 grid-rows-1 *:min-w-0">
        {bar && (
          <div data-enter="page" className="absolute inset-x-0 top-0 z-10">
            {bar}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/** 筛选栏：高 44，放在 ModulePage 的 bar 里。底是 FROST，下面滚过去的内容隐约透出来；右边留出和滚动区一样宽的滚动条槽，两边的右缘才对得齐 */
export function FilterBar({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn(FROST, "flex h-11 items-center gap-3 overflow-hidden border-b px-8 [scrollbar-gutter:stable] [scrollbar-width:thin]", className)} {...props} />;
}

/** 指标格：大数字加单位，底下一行左右各一段说明；alert 是右上角的超时标签。手机上两格一行，三位数以上的字缩到 68，单位才放得下 */
export function Metric({ value, unit, left, right, alert, className }: { value: number; unit: string; left: string; right: string; alert?: string; className?: string }) {
  return (
    <div className={cn("relative flex min-h-41 flex-col justify-between px-8 pt-3 pb-4", className)}>
      <p className="flex items-baseline gap-2">
        <span className={cn("t-metric tabular-nums", value > 99 && "max-sm:text-[4.25rem]!")}>{value}</span>
        <span className="t-body relative -top-1 text-muted-foreground">{unit}</span>
      </p>
      {alert && (
        <Tag tone="overdue" className="self-start max-sm:mb-1.5 sm:absolute sm:top-5.5 sm:right-8">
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

/** 名字，要解释口径时后面隔 6 跟一个「i」 */
function Named({ name, info, children }: { name: string; info?: string; children: React.ReactNode }) {
  if (!info) return children;
  return (
    <div className="flex items-center gap-1.5">
      {children}
      <InfoTip name={name}>{info}</InfoTip>
    </div>
  );
}

/** 分区标题：20/28，下面隔 4 一行说明；info 是口径，收进标题后面的「i」；action 靠右，放字链或 S 档按钮 */
export function BlockTitle({ title, note, info, action, className }: { title: string; note?: string; info?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-x-4", className)}>
      <div className="min-w-0">
        <Named name={title} info={info}>
          <h2 className="text-xl/7 font-medium">{title}</h2>
        </Named>
        {note && <p className="t-body mt-1 font-medium">{note}</p>}
      </div>
      {action}
    </div>
  );
}

/** 比大小的横条：一行名字和数，下面一条进度条，最多的那项占满；action 是这一项能做的下一步，跟在名字后面。
 *  看各项占总数多少时写 total：条按总数画，数写成「304 / 462」；note 是条下面一行说明，icon 放在名字前面 */
export function BarList({ items, unit, total, className }: { items: readonly { label: string; count: number; action?: React.ReactNode; note?: string; icon?: MsName }[]; unit: string; total?: number; className?: string }) {
  const max = total || Math.max(1, ...items.map((x) => x.count));
  return (
    <ol className={cn("flex flex-col justify-between gap-4", className)}>
      {items.map(({ label, count, action, note, icon }) => (
        <li key={label}>
          <p className="t-body flex flex-wrap items-center gap-x-4 font-medium">
            <span className="flex items-center gap-1.5">
              {icon && <Ms name={icon} className="size-4.5" />}
              {label}
            </span>
            {/* 字链比文字高，收掉多出的，各行才一样高 */}
            {action && <span className="-my-1">{action}</span>}
            <span className="ml-auto tabular-nums">
              {count.toLocaleString("en-US")}
              {total !== undefined && ` / ${total.toLocaleString("en-US")}`} {unit}
            </span>
          </p>
          <ProgressBar used={count / max} tone="active" className="mt-2" />
          {note && <p className="mt-2 text-xs/4.5">{note}</p>}
        </li>
      ))}
    </ol>
  );
}

/** 一排小项：上面 12 的名字，下面 16 中粗的值，等分成列；手机上两项一行。跟在大数字下面，写它由哪几项组成 */
export function Facts({ items, className }: { items: readonly { label: string; value: string }[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none", className)}>
      {items.map((x) => (
        <div key={x.label} className="min-w-0">
          <dt className="text-xs/4.5">{x.label}</dt>
          <dd className="mt-0.5 text-base/6 font-medium tabular-nums">{x.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 样本不够、不算的比率都写这四个字，下一行写「样本 N」；满多少才算写进「i」。平台没给的、不适用的才写斜杠 */
export const LACKING = "数据不足";

/** 数据格：名字、36/40 的数、一段说明，从上往下排；info 是口径，收进名字后面的「i」；看板里一列四格，用 1px 线隔开。detail 是说明下面再一行正文，写是哪几个。手机上两格一行，超过 5 个字的数和「数据不足」缩到 28，不顶出格子。value 不写就是数据不足，字号颜色和数一样 */
export function StatCell({ label, value, note, detail, info, className }: { label: string; value?: string; note?: string; detail?: string; info?: string; className?: string }) {
  return (
    <div className={cn("min-h-30 px-4 pt-4 pb-3", className)}>
      <Named name={label} info={info}>
        <p className="t-body font-medium">{label}</p>
      </Named>
      <p className={cn("mt-1.5 text-4xl whitespace-nowrap tabular-nums", (!value || value.length > 5) && "max-sm:text-[1.75rem]/10")}>{value ?? LACKING}</p>
      {note && <p className="mt-1 text-xs/4.5">{note}</p>}
      {detail && <p className="t-body mt-2 font-medium">{detail}</p>}
    </div>
  );
}

type Column = { name: string; width?: string; /** 靠右对齐，用在最后一列 */ end?: boolean; /** 表头不是文字时用，如字链 */ head?: React.ReactNode };

/** 表格里的两行格：上面是数，下面一行 12 的字写目标、样本，卡片里是灰字，列表里和上面一样黑；放进去这一行自动变高。value 不写就是数据不足 */
export function CellPair({ value, note }: { value?: React.ReactNode; note?: string }) {
  return (
    <div className="py-2.5">
      <div className="truncate">{value ?? <span className="text-muted-foreground">{LACKING}</span>}</div>
      {note && <p className="truncate text-xs font-normal text-muted-foreground in-data-list:mt-0.5 in-data-list:font-medium in-data-list:text-foreground">{note}</p>}
    </div>
  );
}

/** 只读的数据表：表头高 50，行高 42，行间 1px 线，最后一行下面没有线。edge 是首尾两列的左右留白；card 用在白卡片里：线淡一些，窄于 500（超过 6 列时是 1040）横着滚；list 是工单列表的样子：表头高 34，行高 68，左右留 32，5 列起有最小宽，窄了横着滚 */
export function DataTable({ label, columns, rows, list, edge = list ? "first:pl-8 last:pr-8" : "first:pl-6 last:pr-6", card }: { label: string; columns: readonly Column[]; rows: readonly (readonly React.ReactNode[])[]; edge?: string; card?: boolean; list?: boolean }) {
  const line = card ? "border-border/40" : "border-border";
  const cell = (c: Column) => cn("t-body truncate px-0 font-medium", edge, c.end && "text-right");
  return (
    <Table scrollLabel={label} aria-label={label} data-list={list || undefined} className={cn("table-fixed tabular-nums", card && (columns.length > 6 ? "min-w-260" : "min-w-125"), list && columns.length > 4 && (columns.length > 8 ? "min-w-290" : columns.length > 6 ? "min-w-170 max-[1440px]:min-w-190" : "min-w-140"))}>
      <TableHeader className={card ? "[&_tr]:border-border/40" : "[&_tr]:border-border"}>
        <TableRow className="hover:bg-transparent">
          {columns.map((c) => (
            <TableHead key={c.name} style={{ width: c.width }} className={cn(list ? "h-8.5" : "h-12.5", "text-foreground", cell(c))}>
              {c.head ?? c.name}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i} className={cn(list ? "h-17" : "h-10.5", "hover:bg-transparent", line)}>
            {r.map((v, k) => (
              <TableCell key={k} className={cn("py-0", cell(columns[k]))}>
                {v}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** 一组数据格：两列，中间和各行之间 1px 线；左边第一列离边 32，和分区标题对齐 */
export function StatGrid({ items }: { items: readonly { label: string; value?: string; note?: string; info?: string }[] }) {
  return (
    <div className="grid grid-cols-2 border-t">
      {items.map((s) => (
        <StatCell key={s.label} {...s} className="border-b odd:border-r odd:pl-8" />
      ))}
    </div>
  );
}

/** 分区标题带操作：标题左边，页签和按钮右边；窄屏放不下时折到标题下面 */
export function BlockHead({ children, className, ...title }: React.ComponentProps<typeof BlockTitle> & { children?: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-8 py-4", className)}>
      <BlockTitle {...title} />
      {children && <div className="flex flex-wrap items-center gap-x-4 gap-y-3">{children}</div>}
    </div>
  );
}

/** 达标状态：6 的圆点加两三个字，达标绿、未达标红 */
export function GoalStatus({ ok }: { ok: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span aria-hidden="true" className={ok ? "size-1.5 rounded-full bg-(--ui-ok)" : "size-1.5 rounded-full bg-(--ui-overdue)"} />
      {ok ? "达标" : "未达标"}
    </span>
  );
}

/** 卡片最下面的口径说明：12/18 灰字，一条一行 */
export function Footnotes({ children, className }: { children: readonly string[]; className?: string }) {
  return (
    <div className={cn("text-xs/4.5 text-muted-foreground", className)}>
      {children.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  );
}

/** 带标题的列表：不放进卡片，直接排在页面底上，线从左到右通栏，和工单列表同一种；同一页里和表格卡片搭着用。各项的意思和 TableCard 一样。两个列表左右并排时写 side，靠中线那边留 16；窄于 1440 上下排，两边都留 32 */
const SIDE = {
  left: { block: "pr-4 pl-8 max-[1440px]:pr-8", edge: "first:pl-8 last:pr-4 max-[1440px]:last:pr-8" },
  right: { block: "pr-8 pl-4 max-[1440px]:pl-8", edge: "first:pl-4 last:pr-8 max-[1440px]:first:pl-8" },
};
export function TableList({ title, note, info, aside, columns, rows, side, className }: { title: string; note: string; info?: string; aside?: React.ReactNode; columns: readonly Column[]; rows: readonly (readonly React.ReactNode[])[]; side?: "left" | "right"; className?: string }) {
  const block = side ? SIDE[side].block : "px-8";
  return (
    <section aria-label={title} className={className}>
      <BlockTitle title={title} note={note} info={info} action={aside} className={cn("border-b py-4", block)} />
      <DataTable label={title} columns={columns} rows={rows} list edge={side && SIDE[side].edge} />
    </section>
  );
}

/** 带标题的表格卡片：白底，圆角 32；右上角 aside 写更新时间，或放页签、S 档按钮；notice 在表头上面，说明要注意什么；口径用 info 收进标题后面的「i」，要一直看得见的用 notes 写在表下面，12 灰字。表里的线比页面上的淡 */
export function TableCard({ title, note, info, aside, notice, notes, columns, rows }: { title: string; note: string; info?: string; aside?: React.ReactNode; notice?: React.ReactNode; notes?: readonly string[]; columns: readonly Column[]; rows: readonly (readonly React.ReactNode[])[] }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-[2rem] bg-card pb-3">
      <header className="flex flex-wrap items-start justify-between gap-x-4 border-b border-border/40 px-6 pt-6 pb-3.5">
        <div className="min-w-0">
          <Named name={title} info={info}>
            <h2 className="text-xl/7 font-medium">{title}</h2>
          </Named>
          <p className="t-body mt-1 text-muted-foreground">{note}</p>
        </div>
        {aside && <div className="t-body font-medium">{aside}</div>}
      </header>
      {notice && <div className="px-6 pt-4">{notice}</div>}
      <DataTable label={title} columns={columns} rows={rows} card />
      {notes && <Footnotes className="border-t border-border/40 px-6 pt-3.5 pb-3">{notes}</Footnotes>}
    </section>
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
