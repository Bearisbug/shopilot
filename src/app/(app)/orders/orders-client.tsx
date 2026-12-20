"use client";

import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { AlertTriangleIcon, FilePlusIcon, PackageIcon, PackageXIcon, RefreshCwIcon, SearchIcon, ShoppingBagIcon, TruckIcon, Undo2Icon, XCircleIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { AfterSalePending, OrdersResponse, SyncResult } from "@/contracts/orders";
import { STATUS_GROUP_LABEL, STATUS_GROUPS } from "@/contracts/orders";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ShopFilter } from "@/components/common/shop-filter";
import { ListSummary, ListTools, filterClass } from "@/components/orders/list-controls";
import { DueText, itemsText, progressText, StatusGroupText, TICKET_TYPE_LABEL } from "@/components/orders/order-ui";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, LoadingRows, PageHeader, PageScroll } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, ApiError, errorText } from "@/lib/api";
import { inTz, money, relative } from "@/lib/format";
import { ordersListQuery } from "@/lib/list-queries";
import { cn } from "@/lib/utils";
import { OrderDrawer } from "./order-drawer";
import { filterScope } from "./filter-scope";
import { OrdersDialogs } from "./orders-dialogs";
import { useUrlParams } from "./orders-frame";

const PLATFORMS = ["shopee", "tiktok"] as const;
const SYNC_COOLDOWN_SEC = 60;
const SYNC_WATCH_MS = 120_000;

/** 手动同步：哪些店在同步、开始前的同步时间（变化即完成）、最多等到何时 */
type SyncWatch = { baseline: Record<string, string | null>; until: number };

/** 还在同步中的店：同步时间没变且没过等待上限 */
function syncingShops(data: OrdersResponse | undefined, watch: SyncWatch | null, now: number): Set<string> {
  if (!data || !watch || now > watch.until) return new Set();
  return new Set(data.syncState.filter((s) => s.shopId in watch.baseline && s.lastSyncAt === watch.baseline[s.shopId]).map((s) => s.shopId));
}

export function OrdersClient({ me }: { me: Me }) {
  const tz = me.active.timezone;
  const { params, update } = useUrlParams();
  // 地址里的筛选先校验，不认识的值丢弃（下方 effect 改写地址），不把非法值发给接口
  const rawPlatform = params.get("platform");
  const rawStatus = params.get("status");
  const rawShop = params.get("shop");
  const platform = PLATFORMS.find((p) => p === rawPlatform) ?? "all";
  const status = STATUS_GROUPS.find((g) => g === rawStatus) ?? "all";
  const shop = [...me.active.shops, ...me.active.disconnectedShops].some((x) => x.id === rawShop) ? rawShop! : "all";
  const qParam = (params.get("q") ?? "").slice(0, 100);
  const [search, setSearch] = useState(qParam);

  useEffect(() => {
    const bad: Record<string, null> = {};
    if (rawPlatform !== null && platform === "all") bad.platform = null;
    if (rawStatus !== null && status === "all") bad.status = null;
    if (rawShop !== null && shop === "all") bad.shop = null;
    if (Object.keys(bad).length) update(bad);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在地址里的筛选变化时校验
  }, [rawPlatform, rawStatus, rawShop]);

  // 输入停 400ms 后再用最新的筛选写地址，避免「清除筛选」后旧的查询参数回流。
  const applySearch = useEffectEvent(() => {
    if (search.trim() !== qParam) update({ q: search.trim() || null });
  });
  useEffect(() => {
    const t = setTimeout(() => applySearch(), 400);
    return () => clearTimeout(t);
  }, [search]);

  const filters = new URLSearchParams();
  if (platform !== "all") filters.set("platform", platform);
  if (status !== "all") filters.set("statusGroup", status);
  if (shop !== "all") filters.set("shopId", shop);
  if (qParam) filters.set("q", qParam);
  const qs = filters.toString();

  const [syncWatch, setSyncWatch] = useState<SyncWatch | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());

  const list = useInfiniteQuery({
    ...ordersListQuery(qs),
    // 手动同步后每 3 秒刷新，直到各店的同步时间更新
    refetchInterval: (query) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
      return syncingShops(query.state.data?.pages[0], syncWatch, clock).size ? 3_000 : 30_000;
    },
  });
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  // 统计、售后、同步与筛选无关：换筛选加载中或列表出错时沿用上一次的
  const [summary, setSummary] = useState<OrdersResponse | null>(null);
  if (first && first !== summary) setSummary(first);
  const head = first ?? summary;
  const stats = head?.stats;

  const syncing = syncingShops(head ?? undefined, syncWatch, clock);
  const cooldown = cooldownUntil ? Math.max(0, Math.ceil((cooldownUntil - clock) / 1000)) : 0;
  // 冷却倒计时与同步等待上限都要按秒刷新
  const ticking = cooldown > 0 || syncing.size > 0;
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);

  const startCooldown = (sec: number) => {
    const now = Date.now();
    setClock(now);
    setCooldownUntil(now + sec * 1000);
  };
  const sync = useMutation({
    mutationFn: () => api.post<SyncResult>("/api/v1/orders/sync", {}),
    onSuccess: (r) => {
      const now = Date.now();
      const baseline = Object.fromEntries(r.shopIds.map((id) => [id, head?.syncState.find((s) => s.shopId === id)?.lastSyncAt ?? null]));
      setSyncWatch({ baseline, until: now + SYNC_WATCH_MS });
      startCooldown(SYNC_COOLDOWN_SEC);
      toast.success(`已开始同步 ${r.shopIds.length} 家店的订单`, { description: r.jobIds.length < r.shopIds.length ? "部分店铺的同步已在排队，不重复排。" : "完成后同步时间自动更新。" });
      void list.refetch();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.type === "rate-limited") {
        // 接口在说明里写了还要等几秒（与 Retry-After 一致）；读不到时按 60 秒
        const wait = Number(e.problem.extra?.retryAfter) || SYNC_COOLDOWN_SEC;
        startCooldown(wait);
        toast.warning("稍后再试", { description: e.problem.detail });
      } else toast.error("没有开始同步", { description: errorText(e) });
    },
  });

  const shops = me.active.shops;
  const filtered = platform !== "all" || status !== "all" || shop !== "all" || !!qParam;
  const clearFilters = () => {
    setSearch("");
    update({ platform: null, status: null, shop: null, q: null });
  };
  const pending = head?.afterSalesPending ?? [];
  const overdue = pending.filter((p) => p.overdue).length;
  const lastSync = head?.syncState.map((s) => s.lastSyncAt).filter(Boolean).sort().at(-1) ?? null;
  const pushBad = head?.syncState.filter((s) => !s.pushOk) ?? [];

  const allShops = [...me.active.shops, ...me.active.disconnectedShops];
  // 空结果时说明当前筛的是什么，客服知道该放宽哪一项
  const scope = filterScope({ platform, status, shopName: shop === "all" ? null : (allShops.find((x) => x.id === shop)?.name ?? null), q: qParam });

  return (
    <PageScroll>
      <PageActions>
        <Button size="sm" className="max-md:min-h-11" onClick={() => update({ dialog: "invoice", order: null }, "push")}>
          <FilePlusIcon />
          新建发票
        </Button>
      </PageActions>
      <PageHeader
        title="订单与开票"
        facts={head ? `${head.syncState.length} 家店 · ${lastSync ? `${relative(lastSync)}同步` : "尚未同步"}` : " "}
        className="sticky top-0 z-10 bg-background pb-2"
      />

      <div className="flex flex-col">
        {/* 统计还没返回时先占住数字条：标签照常，数字用占位，返回后下面的列表不跳 */}
        {(head || !list.isError) && (
          <ListSummary
            label="订单关键数字"
            unit="单"
            figures={[
              {
                label: "待发货",
                icon: PackageIcon,
                value: stats?.toShip,
                note: stats?.toShipDueToday ? `其中 ${stats.toShipDueToday} 单今天到发货时限` : "今天没有到发货时限的订单",
                tone: stats?.toShipDueToday ? "warn" : undefined,
              },
              { label: "运输中", icon: TruckIcon, value: stats?.shipped, note: "两个平台合计" },
              {
                label: "售后待处理",
                icon: Undo2Icon,
                value: head ? pending.length : undefined,
                href: "/tickets",
                linkLabel: "查看工单",
                note: overdue ? `工单 ${pending.length} · 已超时 ${overdue}` : `退货退款与取消申请工单 ${pending.length} 张`,
                tone: overdue ? "error" : undefined,
              },
              {
                label: "今日新订单",
                icon: ShoppingBagIcon,
                value: stats?.newToday,
                note: stats && `Shopee ${stats.newTodayByPlatform.shopee} · TikTok ${stats.newTodayByPlatform.tiktok}`,
              },
            ]}
          />
        )}

        {pushBad.length > 0 && (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-(--semantic-radius-lg) bg-(--semantic-color-feedback-warning-soft) px-3 py-2 text-sm md:px-4">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
            <p>
              {pushBad.map((s) => s.name).join("、")} 的平台推送没有订阅到 Shopilot，订单状态与售后工单会延迟到每小时同步时才更新。
              {me.active.permissions.includes("shops.manage") ? (
                <>
                  {/* Shopee 推送订阅在应用级，重新校验应用即补订；TikTok 按店登记，到店铺页处理 */}
                  {pushBad.some((s) => s.platform === "shopee") && (
                    <Link href="/shops/connect/shopee" className="ml-1 font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline">
                      重新校验 Shopee 应用
                    </Link>
                  )}
                  {pushBad.some((s) => s.platform === "tiktok") && (
                    <Link href="/shops" className="ml-1 font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline">
                      去检查连接
                    </Link>
                  )}
                </>
              ) : (
                "请联系管理员在「店铺与连接」检查。"
              )}
            </p>
          </div>
        )}

        <section aria-labelledby="orders-list-title" className="@container mt-3 min-w-0 overflow-hidden rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
          <h2 id="orders-list-title" className="sr-only">
            订单
          </h2>
          <ListTools
            active={scope}
            clear={filtered && items.length > 0 ? clearFilters : undefined}
            exportHref={`/api/v1/orders?${qs}${qs ? "&" : ""}format=csv`}
            primary={
              <InputGroup className="h-11 flex-1 md:h-8 md:max-w-56 md:min-w-40">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="订单号或买家" aria-label="搜索订单号或买家" />
              </InputGroup>
            }
          >
            <Select value={platform} onValueChange={(v) => update({ platform: v === "all" ? null : v })}>
              <SelectTrigger size="sm" aria-label="按平台筛选" className={filterClass(platform !== "all")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部平台</SelectItem>
                {/* 只列本人可见店铺里有的平台 */}
                {allShops.some((x) => x.platform === "shopee") && <SelectItem value="shopee">Shopee</SelectItem>}
                {allShops.some((x) => x.platform === "tiktok") && <SelectItem value="tiktok">TikTok Shop</SelectItem>}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={(v) => update({ status: v === "all" ? null : v })}>
              <SelectTrigger size="sm" aria-label="按状态筛选" className={filterClass(status !== "all")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                {STATUS_GROUPS.map((g) => (
                  <SelectItem key={g} value={g}>
                    {STATUS_GROUP_LABEL[g]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {allShops.length > 1 && <ShopFilter shops={shops} disconnected={me.active.disconnectedShops} value={shop} onChange={(v) => update({ shop: v === "all" ? null : v })} className={cn("max-w-48", filterClass(shop !== "all"))} />}
          </ListTools>
          {list.isError && !first ? (
            <div className="border-t border-border px-3 md:px-4">
              <ErrorState
                error={list.error}
                onRetry={() => list.refetch()}
                action={
                  filtered ? (
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      清除筛选
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : !first ? (
            <div className="border-t border-border p-3 md:p-4">
              <LoadingRows rows={6} />
            </div>
          ) : items.length === 0 ? (
            <div className="border-t border-border px-3 md:px-4">
              <EmptyState
                icon={PackageXIcon}
                title={filtered ? "没有符合筛选条件的订单" : "还没有订单"}
                description={filtered ? `当前条件：${scope.join(" · ")}。放宽条件或清除筛选后再看。` : "店铺接入后会回补近 180 天的订单，之后随平台推送更新。"}
                action={
                  filtered ? (
                    <Button variant="outline" onClick={clearFilters}>
                      清除筛选
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              {/* 容器不足 42rem 时每张订单排成两列的卡片行；够宽后是表格，商品与更新时间两列到 64rem 才单独成列。
                  买家、商品两列按比例分掉剩余宽度并截断，其余列按内容定宽，表格不会比容器宽 */}
              <Table className="border-t border-border @max-2xl:block">
                <TableHeader className="@max-2xl:hidden [&_th]:h-9 [&_th]:text-xs [&_th]:font-medium">
                  <TableRow>
                    <TableHead className="pl-4">订单</TableHead>
                    <TableHead>买家</TableHead>
                    <TableHead className="hidden @5xl:table-cell">商品</TableHead>
                    <TableHead className="text-right">金额</TableHead>
                    <TableHead className="pr-4 pl-4 @5xl:pr-2">状态</TableHead>
                    <TableHead className="hidden pr-4 text-right @5xl:table-cell">更新</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="@max-2xl:block">
                  {items.map((o) => {
                    const progress = progressText(o, tz);
                    return (
                      <TableRow
                        key={o.id}
                        className="state-layer cursor-pointer @max-2xl:grid @max-2xl:grid-cols-[minmax(0,1fr)_auto] @max-2xl:gap-x-3 @max-2xl:gap-y-1.5 @max-2xl:px-3 @max-2xl:py-3 @max-2xl:[&_td]:p-0"
                        onClick={() => update({ order: o.id }, "push")}
                      >
                        <TableCell className="py-2.5 pl-4 align-top @max-2xl:min-w-0 @max-2xl:whitespace-normal">
                          <button
                            type="button"
                            className="focus-ring max-w-full rounded-sm text-left font-semibold tabular-nums [overflow-wrap:anywhere] @max-xs:text-[13px] @max-xs:tracking-tight"
                            onClick={(e) => {
                              e.stopPropagation();
                              update({ order: o.id }, "push");
                            }}
                          >
                            {o.externalOrderId}
                          </button>
                          <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <PlatformBadge platform={o.shop.platform} market={o.shop.market} />
                            <span className="truncate @2xl:max-w-28 @6xl:max-w-48 @7xl:max-w-72" title={o.shop.name}>{o.shop.name}</span>
                          </span>
                          <span className="mt-1 block truncate text-[13px] @2xl:hidden">{o.buyerName ?? "—"}</span>
                        </TableCell>
                        <TableCell className="hidden truncate py-2.5 align-top @2xl:table-cell @2xl:w-full @2xl:max-w-0 @2xl:min-w-24 @5xl:w-[40%] @7xl:w-[32%]" title={o.buyerName ?? undefined}>{o.buyerName ?? "—"}</TableCell>
                        <TableCell className="hidden truncate py-2.5 align-top text-[13px] leading-5 text-muted-foreground @5xl:table-cell @5xl:w-[60%] @5xl:max-w-0 @5xl:min-w-32 @7xl:w-[68%]" title={itemsText(o.items)}>
                          {itemsText(o.items)}
                        </TableCell>
                        {/* 金额不折行、不截断：窄屏的金额列按内容定宽，订单号一侧让出宽度 */}
                        <TableCell className="py-2.5 text-right align-top font-medium tabular-nums">
                          {money(o.total, o.currency)}
                          <span className="mt-1 block text-xs font-normal text-muted-foreground @2xl:hidden">更新 {inTz(o.updatedAt, tz)}</span>
                        </TableCell>
                        <TableCell className="max-w-48 py-2.5 pr-4 pl-4 align-top @max-2xl:col-span-full @max-2xl:flex @max-2xl:max-w-none @max-2xl:flex-wrap @max-2xl:items-center @max-2xl:gap-x-2 @max-2xl:gap-y-1 @5xl:max-w-56 @5xl:pr-2">
                          <StatusGroupText order={o} className="text-xs" />
                          {progress && <span className="block truncate text-xs text-muted-foreground @2xl:mt-1" title={o.statusGroup === "returning" && o.afterSale ? o.afterSale.platformStatus : progress}>{progress}</span>}
                          <span className="mt-0.5 hidden text-xs whitespace-nowrap text-muted-foreground tabular-nums @2xl:block @5xl:hidden">更新 {inTz(o.updatedAt, tz)}</span>
                        </TableCell>
                        <TableCell className="hidden py-2.5 pr-4 text-right align-top text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums @5xl:table-cell">{inTz(o.updatedAt, tz)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {list.hasNextPage && (
                <div className="flex justify-center border-t border-border py-3">
                  <Button variant="outline" size="sm" className="max-md:min-h-11" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                    {list.isFetchingNextPage && <Spinner />}
                    加载更多
                  </Button>
                </div>
              )}
            </>
          )}
        </section>

        {head && (
          <div className="mt-4 grid grid-cols-1 rounded-(--semantic-radius-lg) bg-card px-3 shadow-(--aui-shadow-card) md:px-4 xl:grid-cols-2">
            <section aria-labelledby="orders-pending-title" className="min-w-0 py-4 md:py-5 xl:pr-6">
              <SectionHead id="orders-pending-title" title="售后待处理" description="退货退款、取消申请工单，按剩余时限排序" />
              {pending.length === 0 ? (
                <SectionEmpty title="没有待处理的售后" description="买家申请取消或退货后，平台推送到达即自动建工单并出现在这里。" />
              ) : (
                <ul className="flex flex-col divide-y divide-border border-t border-border">
                  {pending.map((p) => (
                    <PendingRow key={p.ticketId} p={p} onOpen={() => p.afterSaleId && update({ dialog: p.afterSaleKind === "cancel" ? "cancel-request" : "return-review", afterSale: p.afterSaleId }, "push")} />
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="orders-sync-title" className="min-w-0 border-t border-border py-4 md:py-5 xl:border-t-0 xl:border-l xl:pl-6">
              <SectionHead id="orders-sync-title" title="订单同步" description="订单靠平台推送实时更新，每小时再补拉一次兜底">
                <Button variant="outline" size="sm" className="max-md:min-h-11" disabled={sync.isPending || cooldown > 0} onClick={() => sync.mutate()}>
                  {sync.isPending ? <Spinner /> : <RefreshCwIcon />}
                  {cooldown > 0 ? <span className="tabular-nums">{cooldown} 秒后可再同步</span> : "立即同步"}
                </Button>
              </SectionHead>
              {head.syncState.length === 0 ? (
                <SectionEmpty title="没有已连接的店铺" />
              ) : (
                <ul className="flex flex-col divide-y divide-border border-t border-border">
                  {head.syncState.map((s) => (
                    <li key={s.shopId} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <PlatformBadge platform={s.platform} market={s.market} />
                        <span className="truncate">{s.name}</span>
                      </span>
                      <span className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 text-xs text-muted-foreground tabular-nums">
                        {!s.pushOk && (
                          <span className="inline-flex items-center gap-1 text-(--console-text-warning)">
                            <AlertTriangleIcon className="size-3.5" aria-hidden />
                            推送未订阅
                          </span>
                        )}
                        {syncing.has(s.shopId) ? (
                          <span className="inline-flex items-center gap-1.5 text-foreground">
                            <Spinner className="size-3.5" />
                            同步中
                          </span>
                        ) : s.lastSyncAt ? (
                          relative(s.lastSyncAt)
                        ) : (
                          "尚未同步"
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">同一家店 60 秒内只能手动同步一次；订单状态与售后工单最长可能晚到 1 小时。</p>
            </section>
          </div>
        )}
      </div>
      <OrderDrawer tz={tz} />
      <OrdersDialogs />
    </PageScroll>
  );
}

/** 分区标题：与工单页下方两栏同款，标题、说明在左，操作在右 */
function SectionHead({ id, title, description, children }: { id: string; title: string; description: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id={id} className="text-lg leading-tight font-semibold">
          {title}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

/** 分区里的零数据：两行文字说明，不放大图标，半张卡片不空着 */
function SectionEmpty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="border-t border-border py-4 text-sm">
      <p className="font-medium">{title}</p>
      {description && <p className="mt-0.5 text-pretty text-muted-foreground">{description}</p>}
    </div>
  );
}

function PendingRow({ p, onOpen }: { p: AfterSalePending; onOpen: () => void }) {
  const pendingCancel = p.type === "cancel_request" && p.actionable;
  const Icon = pendingCancel ? AlertTriangleIcon : p.type === "cancel_request" ? XCircleIcon : Undo2Icon;
  return (
    <li className="flex items-start gap-3 py-3">
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", pendingCancel ? "bg-(--semantic-color-feedback-warning-soft) text-(--semantic-color-feedback-warning)" : "bg-muted text-muted-foreground")} aria-hidden>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
          <span className="truncate">{p.buyerName ?? "买家"}</span>
          <span className={cn(pendingCancel && "text-(--console-text-warning)")} title={p.platformStatus ?? undefined}>
            {TICKET_TYPE_LABEL[p.type]}{p.phase ? ` · ${p.phase}` : ""}
          </span>
        </p>
        {/* 单号、平台、店铺、金额各自成项，放不下就换行，金额不被截断；商品名可能很长，单独一行截断并留全文提示 */}
        <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{p.number}</span>
          <span>{p.shop.platform === "shopee" ? "Shopee" : "TikTok"}</span>
          <span className="max-w-full truncate">{p.shop.name}</span>
          {p.amount && p.currency && <span className="font-medium text-foreground tabular-nums">{money(p.amount, p.currency)}</span>}
        </p>
        {p.itemsText && (
          <p className="truncate text-xs text-muted-foreground" title={p.itemsText}>
            {p.itemsText}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <DueText dueAt={p.dueAt} className="text-xs" />
        {p.afterSaleId ? (
          <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={onOpen} aria-label={`${p.actionable ? "处理" : "查看"} ${p.number} ${TICKET_TYPE_LABEL[p.type]}`}>
            {p.actionable ? "处理" : "查看"}
          </Button>
        ) : (
          <Button asChild variant="outline" size="sm" className="max-md:min-h-11">
            <Link href={`/tickets/${p.ticketId}`} aria-label={`查看 ${p.number} ${TICKET_TYPE_LABEL[p.type]}`}>
              查看
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}
