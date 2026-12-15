"use client";

// PAGE-TICKETS（/tickets）：关键数字、筛选列表（行内进度与时限）、按类型、平台事件流水（REQ-TKT-003、API-TKT-001）。
import { useInfiniteQuery } from "@tanstack/react-query";
import { ClipboardListIcon, DownloadIcon, RadioTowerIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { Me } from "@/contracts/auth";
import { OPEN_TICKET_STATUSES, STATUS_LABEL, TICKET_STATUSES, TICKET_TYPES, TYPE_LABEL, statusText, type TicketItem, type TicketList, type TicketStatus, type TicketType } from "@/contracts/tickets";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { PlatformBadge } from "@/components/common/platform-badge";
import { EmptyState, ErrorState, LoadingRows, PageScroll } from "@/components/shell/page";
import { AssigneeCell, DueCell, DueStatus } from "@/components/tickets/ticket-ui";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TicketsFrame, ticketsPoll, useQueryParam } from "./tickets-shared";

export function TicketsClient({ me }: { me: Me }) {
  const isAgent = me.active.role === "agent";
  const [type, setType] = useQueryParam("type", "all");
  const [status, setStatus] = useQueryParam("status", "all");
  const [platform, setPlatform] = useQueryParam("platform", "all");
  const [scope, setScope] = useQueryParam("scope", isAgent ? "mine" : "all");
  const qs = new URLSearchParams({ type, status, platform, ...(isAgent ? {} : { scope }) }).toString();

  const list = useInfiniteQuery({
    queryKey: ["tickets", "list", qs],
    queryFn: ({ pageParam }) => api.get<TicketList>(`/api/v1/tickets?${qs}${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: ticketsPoll,
  });
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const now = list.dataUpdatedAt;
  const filtered = type !== "all" || status !== "all" || platform !== "all";
  const router = useRouter();
  const params = useSearchParams();
  const clear = () => {
    const next = new URLSearchParams(params);
    for (const key of ["type", "status", "platform"]) next.delete(key);
    router.replace(next.size ? `/tickets?${next}` : "/tickets", { scroll: false });
  };

  return (
    <PageScroll>
      <TicketsFrame stats={first?.stats} loading={!first && !list.isError}>
        {list.isError && !first ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !first ? (
          <LoadingRows />
        ) : (
          <div className="flex flex-col">
            <section aria-label="工单列表">
              <div className="flex flex-wrap items-center gap-2 py-3">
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
                {!isAgent && (
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    spacing={0}
                    className="overflow-hidden rounded-full"
                    value={scope}
                    onValueChange={(v) => v && setScope(v)}
                    aria-label="我的或全部工单"
                  >
                    {[
                      { v: "mine", label: "我的" },
                      { v: "all", label: "全部" },
                    ].map((o) => (
                      <ToggleGroupItem key={o.v} value={o.v} className="px-3 text-xs font-normal data-[state=on]:bg-accent data-[state=on]:font-semibold data-[state=on]:text-(--semantic-color-text-link)">
                        {o.label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                )}
                <Button asChild variant="outline" size="sm" className="ml-auto rounded-full">
                  <a href={`/api/v1/tickets?${qs}&format=csv`} download>
                    <DownloadIcon />
                    导出
                  </a>
                </Button>
              </div>
              {items.length === 0 ? (
                filtered ? (
                  <EmptyState
                    icon={ClipboardListIcon}
                    title="没有符合筛选的工单"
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
                )
              ) : (
                <>
                  <TicketTable items={items} now={now} tz={me.active.timezone} />
                  {list.hasNextPage && (
                    <div className="mt-3 flex justify-center">
                      <Button variant="outline" size="sm" className="rounded-full" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                        {list.isFetchingNextPage && <Spinner />}
                        加载更多
                      </Button>
                    </div>
                  )}
                </>
              )}
            </section>
            <div className="mt-6 grid grid-cols-1 border-t border-border lg:grid-cols-2">
              <ByTypeSection list={first} />
              <FeedSection list={first} tz={me.active.timezone} now={now} />
            </div>
          </div>
        )}
      </TicketsFrame>
    </PageScroll>
  );
}

/** 胶囊下拉筛选：选了具体值时用选中色，回到「全部」恢复描边 */
function FilterSelect({ label, value, onChange, allLabel, options }: { label: string; value: string; onChange: (v: string) => void; allLabel: string; options: Array<{ value: string; label: string }> }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn("rounded-full px-3 data-[size=sm]:rounded-full", value !== "all" && "border-(--semantic-color-text-link) bg-accent font-semibold text-(--semantic-color-text-link)")}
      >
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

function objectTitle(t: TicketItem): string {
  return t.buyerName ?? t.description ?? TYPE_LABEL[t.type];
}

type Step = { label: string; state: "done" | "current" | "todo" };

/** 行内进度：待处理 → 处理中（等待中时写等待中）→ 已解决（已关闭时写已关闭）；作废的工单不画 */
function stageSteps(status: TicketStatus): Step[] | null {
  if (status === "void") return null;
  const at = status === "open" ? 0 : status === "in_progress" || status === "waiting" ? 1 : 3;
  const labels = [STATUS_LABEL.open, STATUS_LABEL[status === "waiting" ? "waiting" : "in_progress"], STATUS_LABEL[status === "closed" ? "closed" : "resolved"]];
  return labels.map((label, i): Step => ({ label, state: i < at ? "done" : i === at ? "current" : "todo" }));
}

const STEP_STYLE = {
  done: "border-transparent bg-(--semantic-color-surface-inverse) text-(--semantic-color-text-on-inverse)",
  current: "border-transparent bg-primary text-primary-foreground",
  todo: "border-input text-muted-foreground",
} as const;

function StageTrack({ status }: { status: TicketStatus }) {
  const steps = stageSteps(status);
  if (!steps) return null;
  return (
    <span className="flex items-center" aria-hidden="true">
      {steps.map((s, i) => (
        <span key={s.label} className="flex items-center">
          {i > 0 && <span className={cn("w-3 border-t", s.state === "todo" ? "border-dotted border-input" : "border-foreground")} />}
          <span className={cn("inline-flex h-5 items-center rounded-sm border px-1.5 text-xs font-medium whitespace-nowrap", STEP_STYLE[s.state])}>{s.label}</span>
        </span>
      ))}
    </span>
  );
}

/** 进度下面一行：阶段文字，未结带平台状态，已结带解决时间 */
function stageNote(t: TicketItem, tz: string): string {
  const done = (t.status === "resolved" || t.status === "closed") && t.resolvedAt ? inTz(t.resolvedAt, tz, "yyyy/MM/dd HH:mm") : null;
  return [statusText(t), done ?? t.platformStatus].filter(Boolean).join(" · ");
}

/** 最后更新：今天只写时分，今年写月/日，跨年写完整日期 */
function UpdatedAt({ iso, tz, now }: { iso: string; tz: string; now: number }) {
  const day = inTz(iso, tz, "yyyy-MM-dd");
  const today = inTz(new Date(now), tz, "yyyy-MM-dd");
  const date = day === today ? null : day.slice(0, 4) === today.slice(0, 4) ? inTz(iso, tz, "MM/dd") : inTz(iso, tz, "yyyy/MM/dd");
  const chip = "inline-flex h-6 min-w-6 items-center justify-center rounded-sm bg-(--semantic-color-surface-inverse) px-1 text-sm font-semibold text-(--semantic-color-text-on-inverse)";
  return (
    <time dateTime={iso} className="inline-flex items-center gap-1 tabular-nums">
      {date && <span className="inline-flex h-6 items-center rounded-full border border-input px-2 text-sm font-semibold">{date}</span>}
      <span className={chip} aria-hidden="true">
        {inTz(iso, tz, "HH")}
      </span>
      <span className={chip} aria-hidden="true">
        {inTz(iso, tz, "mm")}
      </span>
      <span className="sr-only">{inTz(iso, tz, "HH:mm")}</span>
    </time>
  );
}

function TicketTable({ items, now, tz }: { items: TicketItem[]; now: number; tz: string }) {
  const router = useRouter();
  return (
    <Table className="border-t border-border">
      <TableHeader>
        <TableRow>
          <TableHead className="w-28 pl-0">工单</TableHead>
          <TableHead className="min-w-48">对象</TableHead>
          <TableHead className="hidden w-60 lg:table-cell">进度</TableHead>
          <TableHead className="hidden w-44 md:table-cell">时限</TableHead>
          <TableHead className="hidden w-40 md:table-cell">负责人</TableHead>
          <TableHead className="hidden pr-0 text-right xl:table-cell">最后更新时间</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((t) => {
          const dead = t.status === "void";
          const sub = [t.externalOrderId ? `订单 ${t.externalOrderId}` : null, t.buyerName && t.description ? t.description : null].filter(Boolean).join(" · ");
          return (
            <TableRow key={t.id} className="state-layer cursor-pointer" onClick={() => router.push(`/tickets/${t.id}`)}>
              <TableCell className="py-3 pl-0 align-top">
                <Link href={`/tickets/${t.id}`} onClick={(e) => e.stopPropagation()} className={cn("focus-ring rounded-sm font-medium tabular-nums", dead && "text-muted-foreground line-through")}>
                  {t.number}
                </Link>
                <p className="text-xs text-muted-foreground">{TYPE_LABEL[t.type]}</p>
              </TableCell>
              <TableCell className="max-w-96 py-3 align-top whitespace-normal">
                <p className="line-clamp-1 break-all">{objectTitle(t)}</p>
                <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <PlatformBadge platform={t.shop.platform} market={t.shop.market} className="shrink-0" />
                  <span className="line-clamp-1 break-all tabular-nums">{[t.shop.name, sub].filter(Boolean).join(" · ")}</span>
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs lg:hidden">
                  <span className={cn(dead && "text-muted-foreground")}>{statusText(t)}</span>
                  <span className="md:hidden">
                    <DueStatus dueAt={OPEN_TICKET_STATUSES.includes(t.status) ? t.dueAt : null} now={now} />
                  </span>
                </p>
              </TableCell>
              <TableCell className="hidden py-3 align-top lg:table-cell">
                <StageTrack status={t.status} />
                <p className={cn("mt-1 max-w-60 truncate text-xs", dead ? "inline-flex items-center gap-1.5 text-muted-foreground" : "text-muted-foreground")}>
                  {dead && <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
                  {stageNote(t, tz)}
                </p>
              </TableCell>
              <TableCell className="hidden py-3 align-top md:table-cell">
                <DueCell ticket={t} now={now} inline />
              </TableCell>
              <TableCell className="hidden py-3 align-top md:table-cell">
                <AssigneeCell assignee={t.assignee} />
              </TableCell>
              <TableCell className="hidden py-3 pr-0 text-right align-top xl:table-cell">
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
    <div className="mb-4">
      <h2 className="text-lg leading-tight font-semibold">{title}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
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
        <EmptyState icon={ClipboardListIcon} title="没有未结工单" description="有未结工单时，这里按类型显示分布。" />
      ) : (
        <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-[minmax(0,1fr)_200px]">
          <ul className="flex flex-col gap-2 sm:order-1">
            {groups.map((g, i) => (
              <li key={g.label} className="flex items-center gap-2 text-sm">
                <span className="size-3 shrink-0 rounded-sm" style={{ background: colors?.series[i] }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{g.label}</span>
                <span className="text-muted-foreground tabular-nums">{Math.round((g.count / total) * 100)}%</span>
                <span className="w-10 text-right tabular-nums">{g.count}</span>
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
        <EmptyState icon={RadioTowerIcon} title="还没有平台事件" description="买家申请退货、取消或物流异常时，平台推送会在这里出现。" />
      ) : (
        <ul className="flex flex-col border-t border-border">
          {list.platformFeed.map((f) => {
            const recent = now - new Date(f.at).getTime() < 20 * 3600_000;
            const tag = f.kind === "created" ? "新建" : f.phase;
            return (
              <li key={f.id} className="border-b border-border last:border-0">
                <Link href={`/tickets/${f.ticketId}`} className="state-layer focus-ring flex items-start gap-3 py-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                    <RadioTowerIcon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                      <span className="break-all">
                        {f.platformStatus ?? "状态更新"} → {f.number}
                      </span>
                      {tag && <span className="inline-flex h-5 items-center rounded-sm bg-secondary px-1.5 text-xs text-secondary-foreground">{tag}</span>}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      <PlatformBadge platform={f.platform} className="shrink-0" />
                      <span className="truncate">
                        {f.shopName} · {f.dueAt ? `时限 ${inTz(f.dueAt, tz)}` : "无平台截止"}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 text-sm tabular-nums">{inTz(f.at, tz, recent ? "HH:mm" : "MM-dd")}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
