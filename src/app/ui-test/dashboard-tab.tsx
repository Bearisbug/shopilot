"use client";

import { useMemo, useState } from "react";
import { Donut, SeriesChart, ShareCard, TrendChart } from "@/components/ds/chart";
import { ActionButton, FilterSelect, LineTabsTrigger, TextLink, PillButton } from "@/components/ds/controls";
import { BlockTitle, CellPair, DataTable, Footnotes, ProgressBar, StatCell, TableCard } from "@/components/ds/data";
import { DateRangePicker } from "@/components/ds/date-range-picker";
import { PersonAvatar } from "@/components/ds/display";
import { BrandIcon, type BrandMark, Ms, type MsName } from "@/components/ds/icons";
import { Menu, MenuCheckItem, MenuContent, MenuTrigger } from "@/components/ds/menu";
import { InfoTip } from "@/components/ds/tip";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Tabs, TabsList } from "@/components/ui/tabs";
import type { DashRangeSpec } from "@/contracts/dashboard";
import { type DateSpan, presetSpan } from "@/lib/date-range";
import { cn } from "@/lib/utils";
import { CategoriesModal } from "./categories-modal";
import { SHOPS } from "./dashboard-global-data";
import { type Board, board, MIN_SAMPLE, QUALITY_TREND, type Rate, TODAY, WEEK_LABELS } from "./dashboard-tab-data";
import { type Platform, type Ticket, TICKET_TYPES } from "./mock";
import { CATEGORIES_PANEL } from "./place";
import { manageCategories, useDemo } from "./store";

export type DataScope = { range: DashRangeSpec; /** 店铺在 SHOPS 里的下标，all 是全部 */ shop: string };
export const DATA_SCOPE: DataScope = { range: { preset: "this_month" }, shop: "all" };

const spanOf = (range: DashRangeSpec): DateSpan => ("from" in range ? range : presetSpan(range.preset, TODAY));
export function dataNote({ range, shop }: DataScope) {
  const { from, to } = spanOf(range);
  return `${from.slice(5)} 至 ${to.slice(5)} · ${shop === "all" ? `全部 ${SHOPS.length} 家店` : SHOPS[Number(shop)].name}`;
}

const num = (n: number) => n.toLocaleString("en-US");
const muted = (text: string) => <span className="text-muted-foreground">{text}</span>;
const share = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}%` : "/");
/** 类别名后面括号里的例子只在表里写 */
const short = (label: string) => label.replace(/(?<=.)（.*/, "");
const lacking = (r: Rate, what = "样本") => `数据不足，${what} ${num(r.all)}，满 ${MIN_SAMPLE} 才计算`;

/** 表里的比率：上面是数，下面是样本；一个样本都没有写斜杠 */
const rateCell = (r: Rate) => (r.all ? <CellPair value={r.text ?? muted("数据不足")} note={`样本 ${num(r.all)}`} /> : "/");
const waitCell = (w: Board["wait"]) => (w.text ? <CellPair value={w.text} note={`样本 ${num(w.samples)}`} /> : "/");

/** 标题左边，页签和按钮右边；窄屏放不下时折到标题下面 */
function Head({ children, className, ...title }: React.ComponentProps<typeof BlockTitle> & { children?: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-8 py-4", className)}>
      <BlockTitle {...title} />
      {children && <div className="flex flex-wrap items-center gap-x-4 gap-y-3">{children}</div>}
    </div>
  );
}

function Switch<T extends string>({ label, items, value, onChange }: { label: string; items: Record<T, string>; value: T; onChange: (v: T) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as T)}>
      <TabsList variant="line" aria-label={label} className="gap-6 px-0">
        {(Object.keys(items) as T[]).map((k) => (
          <LineTabsTrigger key={k} value={k}>
            {items[k]}
          </LineTabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

const Blank = ({ icon, title, text }: { icon: MsName; title: string; text: string }) => (
  <div className="grid min-h-70 place-items-center p-4">
    <EmptyState bare icon={<Ms name={icon} className="size-6" />} title={title} text={text} />
  </div>
);

/** 演示工单只写了平台，轮流分给这个平台的各家店 */
function shopOf(t: Ticket, i: number) {
  const same = SHOPS.flatMap((s, k) => (s.platform === t.platform ? [k] : []));
  return same[i % same.length];
}

/** 「数据」：选一段时间、一家店，下面的数全部跟着重算；从上往下是关键指标、各店对比、会话段去向、问题、草稿、AI 质量、按人统计、工单 */
export function DataBoard({ brands, scope, onScopeChange }: { brands: Record<Platform, BrandMark>; scope: DataScope; onScopeChange: (next: DataScope) => void }) {
  const shop = scope.shop === "all" ? undefined : Number(scope.shop);
  const tickets = useDemo().tickets.filter((t, i) => shop === undefined || shopOf(t, i) === shop);
  const d = useMemo(() => board(spanOf(scope.range), shop), [scope.range, shop]);
  return (
    <>
      <div className="sticky top-0 z-10 flex h-11 shrink-0 items-center gap-3 border-b bg-background px-8">
        <FilterSelect label="店铺" options={SHOPS.map((s, i) => ({ value: String(i), label: s.name }))} value={scope.shop} onValueChange={(v) => onScopeChange({ ...scope, shop: v })} />
        <DateRangePicker value={scope.range} today={TODAY} onValueChange={(range) => onScopeChange({ ...scope, range })} />
        <ActionButton round size="s" icon="download" className="ml-auto">
          导出报表
        </ActionButton>
      </div>
      <Kpis d={d} />
      <Shops d={d} brands={brands} shop={scope.shop} onPick={(v) => onScopeChange({ ...scope, shop: v })} />
      <Outcomes d={d} />
      <Issues d={d} />
      <div className="grid border-b *:min-w-0 xl:grid-cols-2">
        <Drafts d={d} />
        <Quality />
      </div>
      <Compared d={d} />
      <People d={d} tickets={tickets} />
      <TicketStats d={d} tickets={tickets} />
    </>
  );
}

function Kpis({ d }: { d: Board }) {
  const top = d.reasons[0];
  const items = [
    { label: "AI 独立解决", value: d.solved.text ?? "/", info: `分母是已结束的 AI 接待段（本期 ${num(d.ai)} 段），未经人工即结束的算独立解决。`, note: d.solved.text ? `${num(d.solved.part)} / ${num(d.solved.all)} 段` : lacking(d.solved) },
    { label: "人工首响平均", value: d.wait.text ?? "/", info: "买家等人工到首次人工回复，含平台后台回复；只累计工作时段。", note: d.wait.text ? `样本 ${num(d.wait.samples)} 段` : "还没有人工首响" },
    { label: "12 小时回复率", value: d.prompt.text ?? "/", info: "买家首条消息后 12 小时内有回复的会话段占比；人工、AI 与平台后台回复都算。", note: d.prompt.text ? `${num(d.prompt.part)} / ${num(d.prompt.all)} 段` : lacking(d.prompt) },
    { label: "转人工", value: `${num(d.handed)} 段`, note: top ? `占 AI 接待段 ${share(d.handed, d.ai)}。最多：${top.label} ${num(top.count)} 段` : "没有转人工的 AI 接待段" },
  ];
  return (
    <section aria-label="关键指标" className="grid shrink-0 grid-cols-2 border-b xl:grid-cols-4">
      {items.map((x) => (
        <StatCell key={x.label} {...x} className="border-border max-xl:odd:border-r max-xl:odd:pl-8 max-xl:even:pr-8 max-xl:nth-[-n+2]:border-b xl:not-last:border-r xl:first:pl-8 xl:last:pr-8" />
      ))}
    </section>
  );
}

function Shops({ d, brands, shop, onPick }: { d: Board; brands: Record<Platform, BrandMark>; shop: string; onPick: (shop: string) => void }) {
  return (
    <div className="border-b px-8 py-4">
      <TableCard
        title="按店铺对比"
        note="点店名，整页只看这一家"
        aside={
          shop !== "all" && (
            <TextLink size="s" onClick={() => onPick("all")}>
              看全部店铺
            </TextLink>
          )
        }
        info={`各列口径和上面的关键指标相同。比率的分母不足 ${MIN_SAMPLE} 时显示「数据不足」，没有样本写斜杠。工单按时解决率的分母是这段时间里解决的、有截止时间的工单。`}
        columns={[{ name: "店铺", width: "26%" }, { name: "会话段", width: "10%" }, { name: "人工首响平均" }, { name: "12 小时回复率" }, { name: "AI 独立解决率" }, { name: "转人工率" }, { name: "工单按时解决率", end: true }]}
        rows={d.shops.map((s, i) => [
          <div key="shop" className="flex items-center gap-2 pr-4">
            <BrandIcon mark={brands[s.platform]} duotone className="size-8" />
            <div className="min-w-0 flex-1">
              <CellPair
                value={
                  <TextLink size="s" aria-pressed={shop === String(i)} className="mx-0 px-0! py-0" onClick={() => onPick(String(i))}>
                    {s.name}
                  </TextLink>
                }
                note={s.market}
              />
            </div>
          </div>,
          num(s.segments),
          waitCell(s.wait),
          rateCell(s.prompt),
          rateCell(s.solved),
          rateCell(s.handed),
          rateCell(s.tickets),
        ])}
      />
    </div>
  );
}

function Outcomes({ d }: { d: Board }) {
  const mean = d.segments / d.days.length;
  return (
    <section aria-label="每日会话段去向" className="border-b py-4 pl-8">
      <BlockTitle title="每日会话段去向" note="按会话段开始的日期" info="每段只归一种去向，依次按 AI 独立解决、转人工、Shopilot 回复、平台后台回复判定。" className="pr-8" />
      <p className="mt-4 text-4xl tabular-nums">{num(d.segments)}</p>
      <p className="t-body font-medium">会话段 · 日均 {mean >= 10 || !mean ? Math.round(mean) : mean.toFixed(1)}</p>
      {d.segments ? (
        <div className="mt-6">
          <SeriesChart type="bar" labels={d.days.map((x) => x.slice(5).replace("-", "/"))} series={d.outcomes} unit=" 段" label="每日会话段按去向堆叠" />
        </div>
      ) : (
        <Blank icon="insert_chart" title="这个范围内没有会话段" text="买家发来消息后开始一个会话段；接入时回补的历史会话不计入看板。" />
      )}
    </section>
  );
}

const ISSUE_VIEWS = { all: "全部问题", handoff: "转人工的" };
/** 图里分得清的类别数，再多的合成一段 */
const CHARTED = 5;

function Issues({ d }: { d: Board }) {
  const [view, setView] = useState<keyof typeof ISSUE_VIEWS>("all");
  const [open, setOpen] = useState(false);
  const { categories, managing } = useDemo();
  const { total, done, topics, series } = useMemo(() => {
    const x = d.issues(view, categories);
    const rest = x.topics.slice(CHARTED);
    const top = x.topics.slice(0, CHARTED).map((t) => ({ label: short(t.label), values: t.values }));
    return { ...x, series: rest.length > 1 ? [...top, { label: `其余 ${rest.length} 类`, values: d.days.map((_, i) => rest.reduce((n, t) => n + t.values[i], 0)) }] : x.topics.map((t) => ({ label: short(t.label), values: t.values })) };
  }, [d, view, categories]);
  const labels = d.days.map((x) => x.slice(5).replace("-", "/"));
  return (
    <section aria-label="问题与转人工原因" className="border-b">
      <Head
        title="问题与转人工原因"
        note={`${num(total)} 段${view === "all" ? "有买家发言" : "转人工的 AI 接待段"}，AI 已提取 ${num(done)} 段`}
        info="买家停止发言 30 分钟后，AI 给每段写一句问题总结并归到一个类别，约 10 分钟一轮。"
        className="border-b"
      >
        <Switch label="看哪些会话段" items={ISSUE_VIEWS} value={view} onChange={setView} />
        <ActionButton round size="s" data-anchor={CATEGORIES_PANEL} onClick={() => manageCategories(true)}>
          管理类别
        </ActionButton>
        <CategoriesModal open={managing} onClose={() => manageCategories(false)} />
      </Head>
      {topics.length ? (
        <>
          <div className="grid *:min-w-0 lg:grid-cols-2">
            <div className="lg:border-r">
              <DataTable
                label="各类别的会话段"
                edge="first:pl-8 last:pr-4 max-lg:last:pr-8"
                columns={[{ name: "类别", width: "56%" }, { name: "会话段" }, { name: "占比", end: true }]}
                rows={topics.map((t) => [t.label, num(t.count), share(t.count, done)])}
              />
            </div>
            {/* 图例占表头那么高，图的第一条横线和左边表头的线对齐 */}
            <div className="pt-5.5 pb-4 pl-4 max-lg:border-t max-lg:pl-8">
              <SeriesChart type="bar" labels={labels} series={series} unit=" 段" label="每天各类别的会话段" height={344} />
            </div>
          </div>
          {view === "handoff" && (
            <div className="border-t px-8 py-4">
              <ShareCard title="转人工原因" note={`${num(d.handed)} 段，每段取最后一次转人工的原因`} unit="段" items={d.reasons} label="转人工原因的占比" />
            </div>
          )}
          <div className="border-t">
            <Head title="按日明细" note="和上面的图同一组数">
              <TextLink size="s" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? "收起" : "展开"}
              </TextLink>
            </Head>
            {open && (
              <div className="px-8 pb-4">
                <div className="overflow-hidden rounded-[2rem] bg-card pb-3">
                  <DataTable
                    label="每天各类别的会话段数"
                    card
                    columns={[{ name: "日期" }, ...topics.map((t) => ({ name: short(t.label) })), { name: "合计", end: true }]}
                    rows={labels.map((day, i) => [day, ...topics.map((t) => t.values[i]), topics.reduce((n, t) => n + t.values[i], 0)])}
                  />
                </div>
              </div>
            )}
            {total > done && <Footnotes className="px-8 pb-4">{[`另有 ${num(total - done)} 段还没提取。`]}</Footnotes>}
          </div>
        </>
      ) : (
        <Blank icon="pending" title="这个范围内还没有提取到问题" text="买家停止发言 30 分钟后，AI 写一句问题总结并归到一个类别。" />
      )}
    </section>
  );
}

function Drafts({ d: { drafts: x } }: { d: Board }) {
  const items = [
    { label: "原样发送", count: x.asIs },
    { label: "改后发送", count: x.edited },
    { label: "忽略", count: x.ignored },
    { label: "过期未处理", count: x.expired },
  ];
  return (
    <section aria-label="辅助草稿处置" className="grid py-4 pr-4 pl-8 *:min-w-0 max-xl:border-b max-xl:pr-8 xl:border-r">
      <div className="flex flex-col overflow-hidden rounded-[2rem] bg-card pt-6">
        <div className="flex flex-1 flex-col px-6">
          <BlockTitle title="辅助草稿处置" note={`${num(x.total)} 张辅助草稿，按生成日期统计`} />
          {items.some((i) => i.count) ? (
            <Donut items={items} unit=" 张" legend="top" label="辅助草稿按处置结果的占比" className="my-5" />
          ) : (
            <Blank icon="edit_document" title={x.total ? "草稿都还没有处置" : "这个范围内没有辅助草稿"} text="客服发送、忽略草稿，或草稿过期后计入这里。" />
          )}
          {x.other > 0 && <Footnotes className="mt-auto pb-4">{[`另有 ${num(x.other)} 张还未处置、被新消息替代或发送失败，不计入上图。`]}</Footnotes>}
        </div>
        <div className="grid grid-cols-2 border-t border-border/40">
          <StatCell label="采纳率" value={x.adopted.text ?? "/"} info="采纳率 =（原样 + 改后）/（原样 + 改后 + 忽略）" note={x.adopted.text ? `${x.adopted.part} / ${x.adopted.all} 张` : lacking(x.adopted)} className="border-r border-border/40 pl-6" />
          <StatCell label="被改写率" value={x.rewritten.text ?? "/"} info="被改写率 = 改后 /（原样 + 改后）" note={x.rewritten.text ? `${x.rewritten.part} / ${x.rewritten.all} 张` : lacking(x.rewritten)} className="pr-6" />
        </div>
      </div>
    </section>
  );
}

function Quality() {
  return (
    <section aria-label="AI 质量" className="grid py-4 pr-8 pl-4 *:min-w-0 max-xl:pl-8">
      <div className="flex flex-col rounded-[2rem] bg-card p-6">
        <BlockTitle
          title="AI 质量"
          note="最近 12 周，全商户口径，不随上方的时间范围变"
          info={`按 UTC 自然周（周一到周日），每周一算上一周，样本不到 ${MIN_SAMPLE} 的周不画点。采纳率 =（原样发送 + 改后发送）/ 处置过的辅助草稿；一致率 = 一致 / 对比过的影子回复；转人工率 = 转人工的 AI 接待段 / AI 接待段。`}
        />
        <div className="my-5 flex flex-1 items-center">
          <TrendChart labels={WEEK_LABELS} series={QUALITY_TREND} label="最近 12 周的采纳率、一致率和转人工率" />
        </div>
        <p className="t-body flex items-center gap-1.5 font-medium">
          今天 Agent 已直接改卡 3 / 5 次
          <InfoTip name="直接改卡">Agent 改卡复测通过即生效。采纳率或一致率连续两周各降 5 个百分点以上（三周样本都满 20）时自动暂停。</InfoTip>
        </p>
      </div>
    </section>
  );
}

const DRAFT_KINDS = { shadow: "影子回复", assist: "辅助草稿" };

function Compared({ d }: { d: Board }) {
  const [kind, setKind] = useState<keyof typeof DRAFT_KINDS>("assist");
  const { total, classes } = d.compared;
  const { asIs, edited, ignored } = d.drafts;
  const max = Math.max(1, ...classes.map((c) => c.count));
  return (
    <section aria-label="AI 草稿与人工回复" className="border-b">
      <Head title="AI 草稿与人工回复" note="按草稿生成日期统计" info="草稿生成满 15 分钟、有人工回复后，AI 先把两者转成中文再比较语义，约 10 分钟一轮。" className="border-b">
        <Switch label="看哪种草稿" items={DRAFT_KINDS} value={kind} onChange={setKind} />
      </Head>
      {kind === "shadow" ? (
        <Blank icon="smart_toy" title="这个范围内还没有对比过的影子回复" text="影子模式下 AI 写了回复但不发送；人工另行回复买家后，AI 比较两者是否一致，一致率可以作为放开托管的依据。" />
      ) : total ? (
        <div className="grid *:min-w-0 lg:grid-cols-2">
          <div className="max-lg:border-b lg:border-r">
            <BlockTitle title="客服怎么处置草稿" note={`${num(total)} 份已对比的辅助草稿`} className="py-4 pr-4 pl-8" />
            <DataTable
              label="客服怎么处置草稿"
              edge="first:pl-8 last:pr-4 max-lg:last:pr-8"
              columns={[{ name: "处置", width: "56%" }, { name: "份数" }, { name: "占比", end: true }]}
              rows={([["原样发送", asIs], ["修改后发送", edited], ["弃用后人工另回", ignored]] as const).map(([label, n]) => [label, n, share(n, total)])}
            />
          </div>
          <div>
            <BlockTitle title="草稿和人工回复差在哪" note="按修改分类" className="py-4 pr-8 pl-4 max-lg:pl-8" />
            <DataTable
              label="草稿和人工回复差在哪"
              edge="first:pl-4 last:pr-8 max-lg:first:pl-8"
              columns={[{ name: "分类", width: "28%" }, { name: "占比条", width: "36%", head: <span className="sr-only">占比条</span> }, { name: "份数" }, { name: "占比", end: true }]}
              rows={classes.map((c) => [c.label, <ProgressBar key="bar" used={c.count / max} tone="active" className="mr-6" />, c.count, share(c.count, total)])}
            />
            <Footnotes className="border-t py-3.5 pr-8 pl-4 max-lg:pl-8">{["补充信息、事实更正、流程改变三类最可能说明知识缺了或错了。"]}</Footnotes>
          </div>
        </div>
      ) : (
        <Blank icon="edit_document" title="这个范围内还没有对比过的辅助草稿" text="客服发送、修改或弃用草稿后，AI 比较草稿和人工回复的差别。" />
      )}
    </section>
  );
}

const ROLES = { all: "全部", lead: "组长", agent: "客服" };
type Person = Board["people"][number];

function People({ d, tickets }: { d: Board; tickets: Ticket[] }) {
  const [role, setRole] = useState<keyof typeof ROLES>("all");
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const columns: { name: string; cell: (p: Person) => React.ReactNode }[] = [
    { name: "考核结果", cell: () => muted("未设目标") },
    { name: "会话段", cell: (p) => num(p.segments) },
    { name: "人工首响平均", cell: (p) => waitCell(p.wait) },
    { name: "12 小时回复率", cell: (p) => rateCell(p.prompt) },
    { name: "转化率", cell: (p) => (p.deals.all ? <CellPair value={p.deals.text ?? muted("数据不足")} note={`${p.deals.part} / ${p.deals.all} 人`} /> : "/") },
    { name: "引导 GMV", cell: (p) => (p.deals.all ? `RM ${num(p.sales)}` : "/") },
    {
      name: "未结工单",
      cell: (p) => {
        const own = tickets.filter((t) => t.step < 2 && t.owner.name === p.name);
        const late = own.filter((t) => t.used >= 1).length;
        return late ? <CellPair value={own.length} note={`已超时 ${late}`} /> : own.length;
      },
    },
    { name: "知识贡献", cell: (p) => <CellPair value={`有效 ${p.known} 条`} note={`被 AI 用 ${num(p.used)} 次`} /> },
    { name: "质检答对", cell: (p) => p.right },
  ];
  const shown = columns.filter((c) => !hidden.includes(c.name));
  const people = d.people.filter((p) => (role === "all" || p.role === ROLES[role]) && (p.segments || tickets.some((t) => t.step < 2 && t.owner.name === p.name)));
  return (
    <section aria-label="按人统计" className="border-b">
      <Head
        title="按人统计"
        note="接待过买家或手上有工单的人，按会话段从多到少"
        info={`首响与 12 小时回复率只算本人在 Shopilot 的回复，平台接口不暴露子账号。首响只累计工作时段，工作时间外开始、上班前已回复的段不计入；比率的分母不足 ${MIN_SAMPLE} 时显示「数据不足」。`}
        className="border-b"
      >
        <Switch label="看哪些人" items={ROLES} value={role} onChange={setRole} />
        <div className="flex items-center gap-2">
          <Menu>
            <MenuTrigger asChild>
              <PillButton icon="view_column">
                显示项
              </PillButton>
            </MenuTrigger>
            <MenuContent align="end">
              {columns.map((c) => (
                <MenuCheckItem key={c.name} checked={!hidden.includes(c.name)} onCheckedChange={(on) => setHidden(on ? hidden.filter((n) => n !== c.name) : [...hidden, c.name])}>
                  {c.name}
                </MenuCheckItem>
              ))}
            </MenuContent>
          </Menu>
          <ActionButton round size="s">
            团队与权限
          </ActionButton>
        </div>
      </Head>
      {people.length ? (
        <DataTable
          label="按人统计"
          list
          columns={[{ name: "姓名", width: "16%" }, ...shown.map((c, i) => ({ name: c.name, end: i === shown.length - 1 }))]}
          rows={people.map((p) => [
            <span key="name" className="flex items-center gap-1.5">
              <PersonAvatar name={p.name} size="sm" />
              <span className="min-w-0">
                <CellPair value={p.name} note={p.role} />
              </span>
            </span>,
            ...shown.map((c) => c.cell(p)),
          ])}
        />
      ) : (
        <Blank icon="storefront" title="这个范围内没有人接待" text="客服回复买家，或手上有未结工单后列在这里。" />
      )}
    </section>
  );
}

function TicketStats({ d: { tickets: x }, tickets }: { d: Board; tickets: Ticket[] }) {
  const open = tickets.filter((t) => t.step < 2);
  const late = open.filter((t) => t.used >= 1).length;
  const soon = open.filter((t) => t.used < 1 && (t.left ?? 0) <= 6).length;
  const items = [
    { label: "未结", value: `${open.length} 张`, note: `6 小时内到期 ${soon} · 已超时 ${late}` },
    { label: "按时完成率", value: x.onTime.text ?? "/", note: x.onTime.text ? `${x.onTime.part} / ${x.onTime.all} 张` : `已解决 ${x.closed} 张，${lacking(x.onTime)}` },
    { label: "解决时长中位", value: x.median ?? "/", info: "从建单到已解决。", note: x.closed ? `样本 ${x.closed} 张` : "还没有已解决的工单" },
    { label: "超时后被平台自动处理", value: `${x.auto} 次`, info: "Shopilot 推断：截止后由平台事件解决。", note: "平台截止后自动退款、自动取消" },
  ];
  return (
    <div className="grid flex-1 *:min-w-0 xl:grid-cols-2">
      <section aria-label="工单" className="max-xl:border-b xl:border-r">
        <BlockTitle title="工单" note="未结是现在的数，其余按解决日期统计" info="时限来源分平台截止与商户时限，超时是标记、不是状态。" className="py-4 pr-4 pl-8" />
        <div className="grid grid-cols-2 border-t xl:border-b">
          {items.map((s) => (
            <StatCell key={s.label} {...s} className="odd:border-r odd:pl-8 even:pr-8 nth-[-n+2]:border-b" />
          ))}
        </div>
      </section>
      <section aria-label="按类型的时限达成" className="py-4 pr-8 pl-4 max-xl:pl-8">
        <BlockTitle title="按类型的时限达成" note={`已解决 ${x.closed} 张`} info="平台类型按平台截止算，手动类型按商户时限算，没有截止时间的单列。" className="mb-5" />
        {x.closed ? <SeriesChart type="bar" flat labels={TYPES} series={x.types} unit=" 张" label="各类工单按时限达成情况堆叠" /> : <Blank icon="assignment" title="这个范围内没有已解决的工单" text="工单改成已解决后计入这里。" />}
      </section>
    </div>
  );
}
const TYPES = [...TICKET_TYPES];
