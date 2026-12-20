"use client";

// PAGE-TICKETS（/tickets）：关键数字、筛选列表（行内进度与时限）、按类型、平台事件流水（REQ-TKT-003、API-TKT-001）。
import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, ClipboardListIcon, UserRoundIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Me } from "@/contracts/auth";
import { OPEN_TICKET_STATUSES, STATUS_LABEL, TICKET_STATUSES, TICKET_TYPES, TYPE_LABEL, statusText, type TicketItem, type TicketList, type TicketStatus, type TicketType } from "@/contracts/tickets";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ListTools, filterClass } from "@/components/orders/list-controls";
import { EmptyState, ErrorState, LoadingRows, PageScroll } from "@/components/shell/page";
import { AssigneeCell, DueCell, DueStatus, StatusTag, TYPE_ICON, isPendingCancel } from "@/components/tickets/ticket-ui";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { inTz } from "@/lib/format";
import { ticketsListQuery, ticketsQs } from "@/lib/list-queries";
import { platformStatusText, ticketDescriptionText } from "@/lib/ticket-text";
import { cn } from "@/lib/utils";
import { TicketsFrame, replaceUrl, ticketsPoll, useQueryParam } from "./tickets-shared";

export function TicketsClient({ me }: { me: Me }) {
  const isAgent = me.active.role === "agent";
  const [type, setType] = useQueryParam("type", "all");
  const [status, setStatus] = useQueryParam("status", "all");
  const [platform, setPlatform] = useQueryParam("platform", "all");
  const [scope, setScope] = useQueryParam("scope", isAgent ? "mine" : "all");
  const qs = ticketsQs({ type, status, platform, scope }, isAgent);

  const list = useInfiniteQuery({ ...ticketsListQuery(qs), refetchInterval: ticketsPoll });
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const now = list.dataUpdatedAt;
  const filtered = type !== "all" || status !== "all" || platform !== "all";
  const active = [
    type !== "all" && TYPE_LABEL[type as TicketType],
    status !== "all" && STATUS_LABEL[status as TicketStatus],
    platform === "shopee" ? "Shopee" : platform === "tiktok" ? "TikTok Shop" : null,
  ].filter((x): x is string => !!x);
  const clear = () => {
    const next = new URLSearchParams(window.location.search);
    for (const key of ["type", "status", "platform"]) next.delete(key);
    replaceUrl(next.size ? `/tickets?${next}` : "/tickets");
  };

  return (
    <PageScroll>
      <TicketsFrame stats={first?.stats} loading={!first && !list.isError}>
        <section aria-label="工单列表" className="@container mt-3 min-w-0 overflow-hidden rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
          <ListTools
            active={active}
            clear={filtered && (!first || items.length > 0) ? clear : undefined}
            exportHref={`/api/v1/tickets?${qs}&format=csv`}
            primary={
              !isAgent && (
                // 分段控件：浅灰底托里两项各自成块，选中项浅蓝底加蓝字。窄屏每项高 40px，上下各补 2px 热区凑满 44px
                <ToggleGroup
                  type="single"
                  size="sm"
                  spacing={0.5}
                  value={scope}
                  onValueChange={(v) => v && setScope(v)}
                  aria-label="我的或全部工单"
                  className="bg-(--aui-subtle) p-0.5 data-[size=sm]:rounded-(--semantic-radius-md)"
                >
                  {[
                    { v: "mine", label: "我的" },
                    { v: "all", label: "全部" },
                  ].map((o) => (
                    <ToggleGroupItem
                      key={o.v}
                      value={o.v}
                      className="min-w-11 rounded-(--semantic-radius-sm) px-3 text-sm font-normal text-muted-foreground max-md:min-h-10 max-md:before:absolute max-md:before:inset-x-0 max-md:before:-inset-y-0.5 data-[state=on]:bg-(--aui-info-soft) data-[state=on]:font-medium data-[state=on]:text-(--console-text-info)"
                    >
                      {o.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )
            }
          >
            <FilterSelect label="按类型筛选" value={type} onChange={setType} allLabel="全部类型" options={TICKET_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))} />
            <FilterSelect label="按状态筛选" value={status} onChange={setStatus} allLabel="全部状态" options={TICKET_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
            <FilterSelect
              label="按平台筛选"
              value={platform}
              onChange={setPlatform}
              allLabel="全部平台"
              options={[
                { value: "shopee", label: "Shopee" },
                { value: "tiktok", label: "TikTok Shop" },
              ]}
            />
          </ListTools>
          {list.isError && !first ? (
            <div className="border-t border-border px-3 md:px-4">
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            </div>
          ) : !first ? (
            <div className="border-t border-border p-3 md:p-4">
              <LoadingRows />
            </div>
          ) : items.length === 0 ? (
            <div className="border-t border-border px-3 md:px-4">
              {filtered ? (
                <EmptyState
                  icon={ClipboardListIcon}
                  title="没有符合筛选的工单"
                  description={active.join(" · ")}
                  action={
                    <Button variant="outline" onClick={clear}>
                      清除筛选
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={ClipboardListIcon}
                  title={first.scope === "mine" ? "没有指派给你的工单" : "还没有工单"}
                  description="退货退款、取消申请、物流异常由平台事件自动建单；其他事项点上方「新建工单」。"
                />
              )}
            </div>
          ) : (
            <>
              <TicketTable items={items} now={now} tz={me.active.timezone} />
              {list.hasNextPage && (
                <div className="flex justify-center border-t border-border py-3">
                  <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                    {list.isFetchingNextPage && <Spinner />}
                    加载更多
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
        {first && (
          <div className="mt-4 grid grid-cols-1 rounded-(--semantic-radius-lg) bg-card px-3 shadow-(--aui-shadow-card) md:px-4 lg:grid-cols-2">
            <ByTypeSection list={first} />
            <FeedSection list={first} tz={me.active.timezone} now={now} />
          </div>
        )}
      </TicketsFrame>
    </PageScroll>
  );
}

/** 下拉筛选：选了具体值时用选中色，回到「全部」恢复原样 */
function FilterSelect({ label, value, onChange, allLabel, options }: { label: string; value: string; onChange: (v: string) => void; allLabel: string; options: Array<{ value: string; label: string }> }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className={filterClass(value !== "all")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 状态标签下面一行：未结写平台状态，已结写解决时间；标签里已经写了的不重复 */
function stageDetail(t: TicketItem, tz: string): string | null {
  if ((t.status === "resolved" || t.status === "closed") && t.resolvedAt) return inTz(t.resolvedAt, tz, "yyyy/MM/dd HH:mm");
  const detail = platformStatusText(t.shop.platform, t.platformStatus);
  return detail && !statusText(t).includes(detail) ? detail : null;
}

/** 最后更新：今天只写时分，今年写月/日，跨年写完整日期 */
function UpdatedAt({ iso, tz, now }: { iso: string; tz: string; now: number }) {
  const day = inTz(iso, tz, "yyyy-MM-dd");
  const today = inTz(new Date(now), tz, "yyyy-MM-dd");
  const date = day === today ? null : day.slice(0, 4) === today.slice(0, 4) ? inTz(iso, tz, "MM/dd") : inTz(iso, tz, "yyyy/MM/dd");
  return (
    <time dateTime={iso} className="text-xs leading-5 text-muted-foreground tabular-nums">
      {date && `${date} `}{inTz(iso, tz, "HH:mm")}
    </time>
  );
}

/**
 * 列随容器宽度递增：672px 以下每张工单一块；起先是工单、对象、时限三列，896px 加负责人，1152px 加状态与更新时间。
 * 还没成列的状态、负责人、更新时间留在「对象」下面一行，任何宽度都不丢信息。
 * 除「对象」外各列定宽，多出来的宽度都给「对象」；各列首行行高同为 20px，文字落在同一条基线上。
 */
function TicketTable({ items, now, tz }: { items: TicketItem[]; now: number; tz: string }) {
  const router = useRouter();
  return (
    <Table className="border-t border-border @max-2xl:block">
      <TableHeader className="@max-2xl:hidden [&_th]:h-9 [&_th]:text-xs [&_th]:font-medium">
        <TableRow>
          <TableHead className="w-36 pl-4">工单</TableHead>
          <TableHead className="min-w-48">对象</TableHead>
          <TableHead className="hidden w-60 @6xl:table-cell">状态</TableHead>
          <TableHead className="w-44 @max-4xl:pr-4">时限</TableHead>
          <TableHead className="hidden w-40 @4xl:table-cell @max-6xl:pr-4">负责人</TableHead>
          <TableHead className="hidden w-28 pr-4 text-right @6xl:table-cell">最后更新时间</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="@max-2xl:block">
        {items.map((t) => {
          const pendingCancel = isPendingCancel(t);
          const TypeIcon = pendingCancel ? AlertTriangleIcon : TYPE_ICON[t.type];
          const dead = t.status === "void";
          const description = ticketDescriptionText(t.description);
          const sub = [t.externalOrderId ? `订单 ${t.externalOrderId}` : null, t.buyerName && description].filter(Boolean).join(" · ");
          const detail = stageDetail(t, tz);
          return (
            <TableRow key={t.id} className="state-layer cursor-pointer @max-2xl:grid @max-2xl:grid-cols-1 @max-2xl:gap-y-1 @max-2xl:px-3 @max-2xl:py-3 @max-2xl:[&_td]:p-0" onClick={() => router.push(`/tickets/${t.id}`)}>
              <TableCell className="py-2.5 pl-4 align-top @max-2xl:flex @max-2xl:flex-wrap @max-2xl:items-center @max-2xl:gap-x-2 @max-2xl:gap-y-1">
                <Link href={`/tickets/${t.id}`} onClick={(e) => e.stopPropagation()} className={cn("focus-ring rounded-sm font-semibold tabular-nums", dead && "text-muted-foreground line-through")}>
                  {t.number}
                </Link>
                <span className={cn("flex items-center gap-1 text-xs @2xl:mt-1", pendingCancel ? "font-semibold text-(--console-text-warning)" : "text-muted-foreground")}>
                  <TypeIcon className="size-3.5 shrink-0" aria-hidden />
                  {TYPE_LABEL[t.type]}
                </span>
                <DueStatus dueAt={OPEN_TICKET_STATUSES.includes(t.status) ? t.dueAt : null} now={now} className="ml-auto text-xs font-medium @2xl:hidden" />
              </TableCell>
              <TableCell className="min-w-0 py-2.5 align-top whitespace-normal">
                <p className="line-clamp-1 font-medium break-all">{t.buyerName ?? description ?? TYPE_LABEL[t.type]}</p>
                <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <PlatformBadge platform={t.shop.platform} market={t.shop.market} className="shrink-0" />
                  <span className="line-clamp-1 break-all tabular-nums">{[t.shop.name, sub].filter(Boolean).join(" · ")}</span>
                </p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs @6xl:hidden">
                  <StatusTag ticket={t} />
                  <span className="flex min-w-0 items-center gap-1 text-muted-foreground @4xl:hidden">
                    <UserRoundIcon className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{t.assignee?.name ?? "未指派"}</span>
                  </span>
                  <span className="ml-auto shrink-0">
                    <UpdatedAt iso={t.updatedAt} tz={tz} now={now} />
                  </span>
                </p>
              </TableCell>
              <TableCell className="hidden py-2.5 align-top @6xl:table-cell">
                <StatusTag ticket={t} className="align-top" />
                {detail && (
                  <p title={t.platformStatus ?? undefined} className="mt-1 max-w-60 truncate text-xs text-muted-foreground">
                    {detail}
                  </p>
                )}
              </TableCell>
              <TableCell className="py-2.5 align-top @max-2xl:hidden @max-4xl:pr-4">
                <DueCell ticket={t} now={now} inline />
              </TableCell>
              {/* 长名字最多把这一列撑到 13rem，再长就截断 */}
              <TableCell className="hidden max-w-52 py-2.5 align-top @4xl:table-cell @max-6xl:pr-4">
                <AssigneeCell assignee={t.assignee} />
              </TableCell>
              <TableCell className="hidden py-2.5 pr-4 text-right align-top @6xl:table-cell">
                <UpdatedAt iso={t.updatedAt} tz={tz} now={now} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

const TYPE_GROUPS: Array<{ label: string; types: TicketType[] }> = [
  { label: TYPE_LABEL.return_refund, types: ["return_refund"] },
  { label: TYPE_LABEL.cancel_request, types: ["cancel_request"] },
  { label: TYPE_LABEL.logistics, types: ["logistics"] },
  { label: TYPE_LABEL.handover, types: ["handover"] },
  { label: TYPE_LABEL.invoice, types: ["invoice"] },
  { label: "缺货跟进 · 内部确认", types: ["stock", "internal"] },
];

/** 区块标题：18px 区块标题档，下面一行说明 */
function SectionHeader({ title, description }: { title: string; description: React.ReactNode }) {
  return (
    <div className="mb-3">
      <h2 className="text-lg leading-tight font-semibold">{title}</h2>
      <p className="mt-1 text-xs text-balance text-muted-foreground">{description}</p>
    </div>
  );
}

/** 半栏里的零数据：一句状态加一句说明，贴着区块标题，不占整块留白 */
function SectionEmpty({ title, description }: { title: string; description: string }) {
  return (
    <div className="border-t border-border pt-3">
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-0.5 text-xs text-balance text-muted-foreground">{description}</p>
    </div>
  );
}

function ByTypeSection({ list }: { list: TicketList }) {
  const colors = useBrandColors();
  const groups = TYPE_GROUPS.map((g) => ({ ...g, count: list.byType.filter((b) => g.types.includes(b.type)).reduce((a, b) => a + b.count, 0) }));
  const total = groups.reduce((a, g) => a + g.count, 0);
  return (
    <section className="min-w-0 py-5 lg:pr-6">
      <SectionHeader title="按类型" description={`未结 ${total} 张；退货退款、取消申请、物流异常由平台事件建单`} />
      {total === 0 ? (
        <SectionEmpty title="没有未结工单" description="有未结工单时，这里按类型显示分布。" />
      ) : (
        <div className="grid grid-cols-1 items-center gap-x-6 gap-y-4 border-t border-border pt-4 sm:grid-cols-[minmax(0,1fr)_200px]">
          <ul className="flex flex-col gap-2.5 sm:order-1">
            {groups.map((g, i) => (
              <li key={g.label} className={cn("flex items-center gap-2 text-sm", g.count === 0 && "text-muted-foreground")}>
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: colors?.series[i] }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{g.label}</span>
                <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{Math.round((g.count / total) * 100)}%</span>
                <span className="w-8 text-right font-medium tabular-nums">{g.count}</span>
              </li>
            ))}
          </ul>
          {colors && (
            <div className="sm:order-2">
              <BrandChart
                type="doughnut"
                height={200}
                label={`未结工单按类型：${groups.map((g) => `${g.label} ${g.count}`).join("，")}`}
                data={{
                  labels: groups.map((g) => g.label),
                  datasets: [{ data: groups.map((g) => g.count), backgroundColor: groups.map((_, i) => (i === 0 ? stripes(colors.series[0], colors.surface) : colors.series[i])), borderWidth: 0 }],
                }}
                options={{ cutout: "45%" }}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function FeedSection({ list, tz, now }: { list: TicketList; tz: string; now: number }) {
  return (
    <section className="min-w-0 border-t border-border py-5 lg:border-t-0 lg:border-l lg:pl-6">
      <SectionHeader title="平台事件流水" description="推送与 webhook 到达后自动建单、推进阶段" />
      {list.platformFeed.length === 0 ? (
        <SectionEmpty title="还没有平台事件" description="买家申请退货、取消或物流异常时，平台推送会在这里出现。" />
      ) : (
        <ul className="flex flex-col divide-y divide-border border-t border-border">
          {list.platformFeed.map((f) => {
            const recent = now - new Date(f.at).getTime() < 20 * 3600_000;
            const status = platformStatusText(f.platform, f.platformStatus) ?? "状态更新";
            const tag = f.kind === "created" ? "新建" : f.phase;
            return (
              <li key={f.id}>
                {/* 负外边距让悬停底色比文字宽出一圈，文字仍与区块标题左对齐 */}
                <Link href={`/tickets/${f.ticketId}`} className="state-layer focus-ring -mx-2 flex items-start gap-3 rounded-(--semantic-radius-md) px-2 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="[overflow-wrap:anywhere]" title={f.platformStatus ?? undefined}>
                        {status} → <span className="font-medium tabular-nums">{f.number}</span>
                      </span>
                      {tag && !status.includes(tag) && <span className="inline-flex h-5 items-center rounded-sm bg-secondary px-1.5 text-xs text-secondary-foreground">{tag}</span>}
                    </span>
                    <span className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      <PlatformBadge platform={f.platform} className="shrink-0" />
                      <span className="truncate">{f.shopName}</span>
                      <span className="shrink-0 tabular-nums">{f.dueAt ? `时限 ${inTz(f.dueAt, tz)}` : "无平台截止"}</span>
                    </span>
                  </span>
                  <time dateTime={f.at} className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
                    {inTz(f.at, tz, recent ? "HH:mm" : "MM-dd")}
                  </time>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
