"use client";

import { useState } from "react";
import { ActionButton, FilterSelect, IconButton, SearchField } from "@/components/ds/controls";
import { Donut } from "@/components/ds/chart";
import { DeadlineBar, Metric, StatusSteps, TimeFlap, TitleBlock } from "@/components/ds/data";
import { PersonAvatar, Tag } from "@/components/ds/display";
import { List, ListBelow, ListEmpty, ListMotion, ListRow, ListScroll, ListTableBody, ListTableRow } from "@/components/ds/list";
import { BrandIcon, type BrandMark } from "@/components/ds/icons";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { TicketModal } from "./ticket-modal";
import { PLATFORM_EVENTS, PLATFORM_LABEL, type Platform, type Ticket, TICKET_METRICS, TICKET_STEPS, TICKET_SUMMARY, TICKET_TYPES, TICKETS, TICKETS_BY_TYPE } from "./mock";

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

export function TicketsPage({ brands, mineOnly }: { brands: Record<Platform, BrandMark>; mineOnly: boolean }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [opened, setOpened] = useState<Ticket | null>(null);
  const q = query.toLowerCase();
  const rows = TICKETS.filter(
    (t) =>
      (!mineOnly || t.mine) &&
      FILTERS.every((f) => (picked[f.key] ?? "all") === "all" || f.of(t) === picked[f.key]) &&
      [t.id, t.buyer, t.order].some((v) => v.toLowerCase().includes(q)),
  );

  return (
    <ListMotion>
      <ListScroll data-enter="page" className="scroll-y min-h-0">
        <header className="flex flex-wrap items-center justify-between gap-x-8 border-b px-8">
          <TitleBlock as="h1" title="工单">
            {TICKET_SUMMARY}
          </TitleBlock>
          <SearchField label="搜索工单" placeholder="搜索买家、订单号、工单号、会话，回车查看结果" onSearch={setQuery} className="w-full max-w-112 max-md:pb-4" />
        </header>

        <section aria-label="概览" className="grid grid-cols-2 border-b md:grid-cols-3 xl:grid-cols-5">
          {TICKET_METRICS.map((m) => (
            <Metric key={m.left} unit="张" {...m} className="-mb-px border-r border-b" />
          ))}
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
                <ListTableRow key={t.id} index={i} onClick={() => setOpened(t)} className="h-17 cursor-pointer border-border text-xs font-medium hover:bg-card has-focus-visible:bg-card">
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
          {rows.length === 0 && <ListEmpty className="t-body px-8 py-10 text-center text-muted-foreground">没有符合条件的工单，换个筛选或搜索词。</ListEmpty>}
        </section>

        <ListBelow className="grid border-t *:min-w-0 lg:grid-cols-2">
          <section aria-label="按类型" className="px-8 pb-8 max-lg:border-b lg:border-r">
            <TitleBlock title="按类型">未结 43 张；退货退款、取消申请、物流异常由平台事件建单</TitleBlock>
            <Donut items={TICKETS_BY_TYPE} unit=" 张" label="未结工单按类型的占比" className="mt-3.5 sm:pr-4" />
          </section>
          <section aria-label="平台事件流水">
            <TitleBlock title="平台事件流水" className="px-8 pb-0">
              推送与 webhook 到达后自动建单、推进阶段
            </TitleBlock>
            <List>
              {PLATFORM_EVENTS.map((e, i) => (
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
      <TicketModal ticket={opened} onClose={() => setOpened(null)} />
    </ListMotion>
  );
}
