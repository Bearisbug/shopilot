"use client";

import { useState } from "react";
import { ActionButton, FilterSelect, IconButton, SearchField } from "@/components/ds/controls";
import { Donut } from "@/components/ds/chart";
import { DeadlineBar, Metric, ModulePage, StatusSteps, TimeFlap, TitleBlock } from "@/components/ds/data";
import { PersonAvatar, Tag } from "@/components/ds/display";
import { List, ListBelow, ListEmpty, ListMotion, ListRow, ListScroll, ListTableBody, ListTableRow } from "@/components/ds/list";
import { BrandIcon, type BrandMark } from "@/components/ds/icons";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { TicketModal } from "./ticket-modal";
import { PLATFORM_EVENTS, PLATFORM_LABEL, type Platform, type Ticket, TICKET_STEPS, TICKET_TYPES } from "./mock";
import { Bone, sceneView } from "./scenes";
import { openTicket, searchTickets, useDemo } from "./store";

const same = (labels: readonly string[]) => labels.map((label) => ({ value: label, label }));
const FILTERS = [
  { key: "type", label: "类型", options: same(TICKET_TYPES), of: (t: Ticket) => t.type },
  { key: "step", label: "状态", options: same(TICKET_STEPS), of: (t: Ticket) => TICKET_STEPS[t.step] },
  { key: "platform", label: "平台", options: Object.entries(PLATFORM_LABEL).map(([value, label]) => ({ value, label })), of: (t: Ticket) => t.platform },
] as const;

/** 首尾两列按内容定宽，进度、时限跟上面指标格的竖线对齐，剩下的给「对象」 */
const COLUMNS = [
  ["工单", "w-44.5"],
  ["对象", ""],
  ["进度", "w-[20%]"],
  ["时限", "w-[16.4%]"],
  ["负责人", "w-[9.85%]"],
  ["最后更新时间", "w-52"],
] as const;
/** 第一列左边、最后一列右边各留 32，和页头对齐 */
const EDGE = "px-0 first:pl-8 last:pr-8 last:text-right";

const PAGE = 20;
/** 这周在演示数据之外已经解决的张数 */
const RESOLVED_BEFORE = 23;

/** 上面几格数字都从工单算出来，改了状态会跟着变 */
function summarize(tickets: Ticket[]) {
  const open = tickets.filter((t) => t.step < 2);
  const byLeft = open.toSorted((a, b) => (a.left ?? 0) - (b.left ?? 0));
  const overdue = byLeft.filter((t) => t.used >= 1);
  const soon = byLeft.filter((t) => t.used < 1 && (t.left ?? 0) <= 6);
  return {
    text: `未结 ${open.length} · 6 小时内到期 ${soon.length} · 已超时 ${overdue.length}`,
    open: open.length,
    byType: TICKET_TYPES.map((label) => ({ label, count: open.filter((t) => t.type === label).length })).filter((x) => x.count),
    metrics: [
      { value: open.length, left: `待处理 ${open.filter((t) => t.step === 0).length} · 处理中 ${open.filter((t) => t.step === 1).length}`, right: "未结" },
      { value: soon.length, left: "6 小时内到期", right: soon[0]?.id ?? "没有" },
      { value: overdue.length, left: "已超时", right: overdue[0]?.id ?? "没有", alert: overdue[0] && `${overdue[0].id} · ${overdue[0].deadline[0]}` },
      { value: RESOLVED_BEFORE + tickets.length - open.length, left: "本周已解决", right: "解决时长中位 20 时 30 分" },
    ],
  };
}

const LOADING = Array.from({ length: 8 }, (_, i) => (
  <div key={i} className="flex h-17 items-center gap-8 border-b px-8">
    <Bone className="h-8 w-24" />
    <Bone className="h-8 flex-1" />
    <Bone className="h-6 w-56 max-md:hidden" />
    <Bone className="h-6 w-40 max-md:hidden" />
  </div>
));

export function TicketsPage({ brands, mineOnly }: { brands: Record<Platform, BrandMark>; mineOnly: boolean }) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [shown, setShown] = useState(PAGE);
  const { tickets, openTicket: openedId, ticketQuery: query, scene } = useDemo();
  const data = scene === "normal" ? tickets : [];
  const stats = summarize(data);
  const view = sceneView(scene, { icon: "assignment", empty: "还没有工单", text: "平台事件会自动建单，也可以从会话里建。", loading: LOADING });
  const q = query.toLowerCase();
  const matched = data.filter(
    (t) =>
      (!mineOnly || t.mine) &&
      FILTERS.every((f) => (picked[f.key] ?? "all") === "all" || f.of(t) === picked[f.key]) &&
      [t.id, t.buyer, t.order].some((v) => v.toLowerCase().includes(q)),
  );
  // 从链接打开的那一张排在后面时，先把列表加载到它
  const at = matched.findIndex((t) => t.id === openedId);
  if (at >= shown) setShown(Math.ceil((at + 1) / PAGE) * PAGE);
  const rows = matched.slice(0, shown);

  return (
    <ListMotion>
      <ModulePage
        title="工单"
        note={scene === "loading" ? "正在加载" : scene === "error" ? "没有加载出来" : stats.text}
        tools={<SearchField label="搜索工单" placeholder="搜索买家、订单号、工单号、会话，回车查看结果" query={query} onSearch={searchTickets} className="w-full max-w-112 max-md:pb-4" />}
      >
        <ListScroll data-enter="page" className="scroll-y min-h-0">
          <section aria-label="概览" className="grid grid-cols-2 border-b md:grid-cols-3 xl:grid-cols-5">
            {stats.metrics.map((m, i) =>
              scene === "loading" || scene === "error" ? (
                <div key={i} className="-mb-px flex min-h-41 flex-col justify-between border-r border-b px-8 pt-5 pb-4">
                  {scene === "loading" ? <Bone className="h-12 w-20" /> : <span className="t-metric text-muted-foreground">–</span>}
                  <span className="t-body font-medium">{m.left.startsWith("待处理") ? m.right : m.left}</span>
                </div>
              ) : (
                <Metric key={i} unit="张" {...m} className="-mb-px border-r border-b" />
              ),
            )}
            <div className="col-span-2 flex min-h-41 flex-col items-center justify-center gap-2.5 pt-6 text-(--ui-primary-text) xl:col-span-1">
              <IconButton variant="solid" icon="add" label="新增工单" />
              <span aria-hidden="true" className="t-body font-medium">
                新增工单
              </span>
            </div>
          </section>

          <section aria-label="工单列表" className="*:data-[slot=table-container]:overflow-y-hidden">
            <div className="flex h-11 items-center gap-3 border-b px-8">
              {FILTERS.map((f) => (
                <FilterSelect key={f.key} label={f.label} options={f.options} value={picked[f.key] ?? "all"} onValueChange={(v) => setPicked((p) => ({ ...p, [f.key]: v }))} />
              ))}
              <ActionButton round size="s" icon="download" className="ml-auto">
                导出
              </ActionButton>
            </div>
            <Table className="min-w-295 table-fixed">
              <TableHeader>
                <TableRow className="border-border">
                  {COLUMNS.map(([name, width]) => (
                    <TableHead key={name} className={cn("t-body h-8.5 text-foreground", EDGE, width)}>
                      {name}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <ListTableBody>
                {/* 指到或键盘走到的那一行变白，点一下打开详情；键盘按编号按钮，点击会冒到行上 */}
                {rows.map((t, i) => (
                  <ListTableRow key={t.id} index={i} data-anchor={t.id} onClick={() => openTicket(t.id)} className="h-17 cursor-pointer border-border text-xs font-medium hover:bg-card has-focus-visible:bg-card">
                    <TableCell className={EDGE}>
                      <button type="button" aria-haspopup="dialog" className="t-body focus-ring rounded-sm">
                        {t.id}
                      </button>
                      <p className="mt-0.5">{t.type}</p>
                    </TableCell>
                    <TableCell className={cn(EDGE, "pr-6")}>
                      <p className="t-body truncate">{t.buyer}</p>
                      <p className="mt-0.5 truncate">
                        订单 {t.order} • {t.reason}
                      </p>
                    </TableCell>
                    <TableCell className={EDGE}>
                      <StatusSteps steps={TICKET_STEPS} current={t.step} />
                      <p className="t-micro mt-0.5">{t.progress}</p>
                    </TableCell>
                    <TableCell className={EDGE}>
                      <DeadlineBar used={t.used} tone={t.used >= 1 ? "overdue" : t.step === 0 ? "waiting" : "active"} note={t.deadline} />
                    </TableCell>
                    <TableCell className={EDGE}>
                      <span className="flex items-center gap-1.5">
                        <PersonAvatar name={t.owner.name} size="sm" />
                        <span className="min-w-0">
                          <span className="t-body block truncate">{t.owner.name}</span>
                          <span className="block truncate">{t.owner.shop}</span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className={EDGE}>
                      <TimeFlap {...t.updated} />
                    </TableCell>
                  </ListTableRow>
                ))}
              </ListTableBody>
            </Table>
            {view}
            {matched.length > rows.length && (
              <div className="grid place-items-center py-4">
                <ActionButton tone="outline" onClick={() => setShown(shown + PAGE)}>
                  加载更多（还有 {matched.length - rows.length} 张）
                </ActionButton>
              </div>
            )}
            {!view && rows.length === 0 && <ListEmpty className="t-body px-8 py-10 text-center text-muted-foreground">没有符合条件的工单，换个筛选或搜索词。</ListEmpty>}
          </section>

          <ListBelow rows={rows.length} className="grid border-t *:min-w-0 lg:grid-cols-2">
            <section aria-label="按类型" className="px-8 pb-8 max-lg:border-b lg:border-r">
              <TitleBlock title="按类型">未结 {stats.open} 张；退货退款、取消申请、物流异常由平台事件建单</TitleBlock>
              <Donut items={stats.byType} unit=" 张" label="未结工单按类型的占比" className="mt-3.5 sm:pr-4" />
            </section>
            <section aria-label="平台事件流水">
              <TitleBlock title="平台事件流水" className="px-8 pb-0">
                推送与 webhook 到达后自动建单、推进阶段
              </TitleBlock>
              <List>
                {(scene === "normal" ? PLATFORM_EVENTS : []).map((e, i) => (
                  <ListRow key={e.id} index={i} className="flex items-start gap-1.5 border-b px-8 py-4.25 last:border-b-0">
                    <BrandIcon mark={brands[e.platform]} duotone className="size-9" />
                    <div className="min-w-0 flex-1 font-medium">
                      <p className="flex flex-wrap items-center gap-x-1 text-sm/4.5">
                        <span className="min-w-0 truncate">
                          {e.event} → {e.ticket}
                        </span>
                        <Tag tone="solid" size="s">
                          {e.status}
                        </Tag>
                      </p>
                      <p className="t-body">
                        {e.shop} · 时限 {e.due}
                      </p>
                    </div>
                    <time className="text-sm/4.5 font-medium tabular-nums">{e.time}</time>
                  </ListRow>
                ))}
              </List>
            </section>
          </ListBelow>
        </ListScroll>
      </ModulePage>
      <TicketModal ticket={tickets.find((t) => t.id === openedId) ?? null} onClose={() => openTicket(null)} />
    </ListMotion>
  );
}
