"use client";

import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardListIcon, CornerDownLeftIcon, FilterXIcon, InboxIcon, PinIcon, SearchIcon, SearchXIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ConversationList, ConversationListItem, ConvView } from "@/contracts/conversations";
import { ShopFilter } from "@/components/common/shop-filter";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AiTag, Avatar, listPoll, PollErrorBar, prefetchConversation, remainText, setPendingOpen, STAGE_LABEL, useReplyText, useWbParams, VIEW_LABEL, waitedText } from "./wb-shared";

const VIEWS: ConvView[] = ["queue", "ai", "mine", "team", "done"];

const EMPTY: Record<ConvView, string> = {
  queue: "没有待认领的会话。买家新消息在店铺为 off 或影子模式时进这里，转人工的会话也在这里。",
  ai: "AI 正在接待的会话会出现在这里，草稿待审的排在前面。",
  mine: "你认领的会话会出现在这里。",
  team: "同事处理中的会话，以及平台后台有人回复过、还没有人接手的会话会出现在这里。",
  done: "结束的会话会出现在这里。",
};

export function ConversationListPanel({ selectedId, className }: { selectedId: string | null; className?: string }) {
  const me = useMe();
  const { params, set, hrefFor } = useWbParams();
  const canTeam = Boolean(me.data?.active.permissions.includes("wb.team"));
  const allShops = [...(me.data?.active.shops ?? []), ...(me.data?.active.disconnectedShops ?? [])];
  // URL 里的筛选只认合法值：分组与平台按枚举，店铺须在本人可见或已断开的店铺里且与平台一致；其余回落到默认
  const rawView = params.get("view");
  const rawPlatform = params.get("platform");
  const rawShop = params.get("shop");
  const view: ConvView = VIEWS.includes(rawView as ConvView) ? (rawView as ConvView) : "queue";
  const platform = rawPlatform === "shopee" || rawPlatform === "tiktok" ? rawPlatform : "all";
  const shopId = rawShop && allShops.some((x) => x.id === rawShop && (platform === "all" || x.platform === platform)) ? rawShop : "all";
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  const byPlatform = <T extends { platform: string }>(list: T[]) => list.filter((x) => platform === "all" || x.platform === platform);
  const shops = byPlatform(me.data?.active.shops ?? []);
  const disconnectedShops = byPlatform(me.data?.active.disconnectedShops ?? []);

  // 无效参数从地址栏去掉（replace），筛选框与列表按同一组值
  const router = useRouter();
  const pathname = usePathname();
  const stale = me.isSuccess ? (["view", "platform", "shop"] as const).filter((k) => params.get(k) !== null && params.get(k) !== { view, platform, shop: shopId }[k]) : [];
  let cleanUrl: string | null = null;
  if (stale.length > 0) {
    const next = new URLSearchParams(params.toString());
    for (const k of stale) next.delete(k);
    cleanUrl = next.toString() ? `${pathname}?${next.toString()}` : pathname;
  }
  useEffect(() => {
    if (cleanUrl) router.replace(cleanUrl, { scroll: false });
  }, [cleanUrl, router]);

  const qs = new URLSearchParams({ view });
  if (platform !== "all") qs.set("platform", platform);
  if (shopId !== "all") qs.set("shopId", shopId);
  const list = useInfiniteQuery({
    queryKey: ["conversations", view, platform, shopId],
    queryFn: ({ pageParam }) => api.get<ConversationList>(`/api/v1/conversations?${qs.toString()}${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: listPoll,
    // 先知道本人的可见店铺与权限，再按校验过的筛选取数
    enabled: !me.isPending,
  });
  const counts = list.data?.pages[0]?.counts;
  // 翻页期间有会话插到顶部时，下一页会带回已显示的会话：按 id 去重，保留第一次出现的那行
  const byId = new Map<string, ConversationListItem>();
  for (const page of list.data?.pages ?? []) for (const x of page.items) if (!byId.has(x.id)) byId.set(x.id, x);
  const loaded = [...byId.values()];
  const filtered = platform !== "all" || shopId !== "all";
  // 本地搜索只在已载入的会话里找（买家名、店铺名、最新摘要），不发请求、不进地址栏
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const items = q ? loaded.filter((x) => [x.buyerName, x.shop.name, x.preview].some((t) => t.toLowerCase().includes(q))) : loaded;

  return (
    <section aria-label="会话列表" className={cn("flex min-h-0 flex-col", className)}>
      <div className="shrink-0 space-y-2 px-3 pt-3 pb-2">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="truncate text-base font-semibold">{VIEW_LABEL[view]}</h1>
          <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {me.data ? `${me.data.active.shops.length} 家店` : " "}
            {counts ? ` · 待认领 ${counts.queue} · AI ${counts.ai}` : ""}
          </p>
        </div>
        <div role="search" className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              }
            }}
            placeholder="搜索已载入的买家、店铺、消息"
            aria-label="在已载入的会话里搜索买家、店铺或最新消息"
            className="h-8 bg-card pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" aria-label="清除搜索" onClick={() => setQuery("")} className="state-layer focus-ring absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground">
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex gap-1.5">
          <Select
            value={platform}
            onValueChange={(v) => {
              const keepShop = shopId === "all" || v === "all" || allShops.find((x) => x.id === shopId)?.platform === v;
              set({ platform: v === "all" ? null : v, ...(keepShop ? {} : { shop: null }) });
            }}
          >
            <SelectTrigger size="sm" aria-label="按平台筛选" className="min-w-0 flex-1 text-xs data-[size=sm]:h-7">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部平台</SelectItem>
              {/* 只列本人可见店铺里有的平台 */}
              {allShops.some((x) => x.platform === "shopee") && <SelectItem value="shopee">Shopee</SelectItem>}
              {allShops.some((x) => x.platform === "tiktok") && <SelectItem value="tiktok">TikTok</SelectItem>}
            </SelectContent>
          </Select>
          <ShopFilter shops={shops} disconnected={disconnectedShops} value={shopId} onChange={(v) => set({ shop: v === "all" ? null : v })} className="flex-[1.4] text-xs data-[size=sm]:h-7" />
        </div>
        {q && loaded.length > 0 && (
          <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            已载入 {loaded.length} 个会话中找到 {items.length} 个{list.hasNextPage ? "，加载更多后可搜到更早的会话" : ""}
          </p>
        )}
      </div>
      <div className="scroll-y min-h-0 flex-1">
        {list.isError && list.data && <PollErrorBar className="mx-3 mt-3" onRetry={() => list.refetch()} />}
        {list.isPending ? (
          <div className="p-4">
            <LoadingRows rows={5} />
          </div>
        ) : list.isError && !list.data ? (
          <div className="p-4">
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : q && loaded.length > 0 && items.length === 0 ? (
          <EmptyState
            icon={SearchXIcon}
            title="已载入的会话里没有匹配项"
            description={`只搜索当前列表已载入的 ${loaded.length} 个会话的买家名、店铺名和最新消息。${list.hasNextPage ? "加载更多后可以再搜一次。" : ""}`}
            action={
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                清除搜索
              </Button>
            }
          />
        ) : items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={FilterXIcon}
              title="当前筛选下没有会话"
              description={`${VIEW_LABEL[view]}里没有符合平台或店铺筛选的会话。`}
              action={
                <Button variant="outline" size="sm" onClick={() => set({ platform: null, shop: null })}>
                  清除筛选
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col items-center px-6 py-12 text-center">
              <InboxIcon className="size-8 text-muted-foreground" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium">{VIEW_LABEL[view]}是空的</p>
              <p className="mt-1 text-xs text-muted-foreground">{view === "team" && !canTeam ? "平台后台有人回复过、还没有人接手的会话会出现在这里。" : EMPTY[view]}</p>
            </div>
          )
        ) : (
          <ul className="space-y-0.5 px-2 pb-2">
            {items.map((item) => (
              <li key={item.id}>
                <Row item={item} href={hrefFor(item.id)} selected={item.id === selectedId} tz={tz} view={view} now={list.dataUpdatedAt} />
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && !list.isError && (
          <div className="p-3">
            <Button variant="outline" size="sm" className="w-full" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {list.isFetchingNextPage ? "加载中…" : "加载更多"}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

/** now 取列表这次取数的时刻，渲染保持纯函数 */
function Row({ item, href, selected, tz, view, now }: { item: ConversationListItem; href: string; selected: boolean; tz: string; view: ConvView; now: number }) {
  const time = item.lastMessageAt ? (now - new Date(item.lastMessageAt).getTime() < 20 * 3600_000 ? inTz(item.lastMessageAt, tz, "HH:mm") : inTz(item.lastMessageAt, tz, "MM-dd")) : "";
  const ticket = item.openTickets[0];
  const qc = useQueryClient();
  // 本标签页里这个会话有没发出的回复：不是当前打开的会话时，预览行改写草稿
  const [reply] = useReplyText(item.id);
  const draft = selected ? "" : reply.trim();
  // 列表一进视口不预取（几十行同时取会话页没有必要）；指到、聚焦或按下这一行才预取整条路由和会话数据
  const [intent, setIntent] = useState(false);
  const warm = () => {
    setIntent(true);
    prefetchConversation(qc, item.id);
  };
  return (
    <Link
      href={href}
      prefetch={intent}
      onPointerEnter={warm}
      onFocus={warm}
      onPointerDown={warm}
      onClick={(e) => {
        // 新标签打开、点的是已打开的会话时不占位
        const current = location.pathname.startsWith("/wb/") ? (location.pathname.split("/")[2] ?? null) : null;
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || current === item.id) return;
        setPendingOpen({ item, from: current });
      }}
      aria-current={selected ? "true" : undefined}
      className={cn(
        // 圆角行左右内缩；当前会话白底，悬停由 state-layer 叠浅色。焦点环画在行内侧，滚动容器不会裁掉它的边
        "state-layer focus-ring relative block rounded-lg px-2.5 py-2 [--focus-ring-offset:calc(var(--focus-ring-width)*-1)]",
        selected && "bg-card shadow-xs ring-1 ring-border",
      )}
    >
      <span className="flex gap-2.5">
        <Avatar name={item.buyerName} src={item.buyerAvatarUrl} className="mt-0.5 size-9" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{item.buyerName}</span>
            {item.pinned && <PinIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="置顶" />}
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{time}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {item.shop.platform === "shopee" ? "Shopee" : "TikTok"} · {item.shop.market} · {item.shop.name}
          </span>
        </span>
      </span>
      <span className="mt-1 line-clamp-2 text-xs leading-relaxed [overflow-wrap:anywhere]">
        {draft ? (
          <>
            <span className="font-semibold">草稿：</span>
            {draft}
          </>
        ) : (
          item.preview
        )}
      </span>
      <StatusLine item={item} view={view} />
      {ticket && (
        <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
          {ticket.overdue ? <TriangleAlertIcon className="size-3.5 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden="true" /> : <ClipboardListIcon className="size-3.5 shrink-0" aria-hidden="true" />}
          <span className="truncate">
            工单 {ticket.number}
            {ticket.dueAt ? ` · ${remainText(ticket.dueAt, now)}` : ""}
            {item.openTickets.length > 1 ? ` 等 ${item.openTickets.length} 张` : ""}
          </span>
        </span>
      )}
    </Link>
  );
}

/** 平台后台有人回复过、Shopilot 里没有处理人的会话（DESIGN §13 PAGE-WB 会话列表） */
function BackendTag() {
  return <span className="inline-flex h-5 shrink-0 items-center rounded-sm border border-border px-1.5 text-xs whitespace-nowrap text-muted-foreground">平台后台</span>;
}

function StatusLine({ item, view }: { item: ConversationListItem; view: ConvView }) {
  // 他人处理中：等待提示前也要标出处理人；没有处理人的是平台后台在处理，标「平台后台」
  const backend = item.handlingState === "human" && !item.claimedBy;
  const tag = backend ? <BackendTag /> : null;
  const who = view === "team" && item.claimedBy && <span className="min-w-0 truncate">{item.claimedBy.name}</span>;
  if (item.overdue && item.waitingSinceSec !== null) {
    return (
      <span className="mt-1 flex items-center gap-1 rounded-md bg-(--semantic-color-surface-warm) px-1.5 py-1 text-xs font-medium text-(--semantic-color-feedback-warning)">
        {tag}
        <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
        {who}
        <span className={cn("flex min-w-0 flex-wrap items-center gap-x-1", who && "shrink-0")}>
          <span className="whitespace-nowrap">{waitedText(item.waitingSinceSec)}</span>
          <span className="whitespace-nowrap">· 超过接待时限</span>
        </span>
      </span>
    );
  }
  if (item.handlingState === "bot") {
    return (
      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <AiTag />
        {item.draftPending ? "草稿待审" : "AI 接待中"} · {STAGE_LABEL[item.stage]}
      </span>
    );
  }
  if (item.pinned && item.waitingSinceSec !== null) {
    return (
      <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
        {tag}
        <CornerDownLeftIcon className="size-3.5 shrink-0" aria-hidden="true" />
        {who}
        <span className={who ? "shrink-0" : undefined}>
          {item.handlingState === "awaiting_human" ? "待认领" : "买家再回复"} · {waitedText(item.waitingSinceSec)}
        </span>
      </span>
    );
  }
  if (backend) {
    return (
      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        {tag}
        <span className="truncate">有人回复过 · 可认领接手</span>
      </span>
    );
  }
  if (view === "team" || (item.handlingState === "human" && item.claimedBy)) {
    return (
      <span className="mt-0.5 flex gap-1 text-xs text-muted-foreground">
        <span className="truncate">{item.claimedBy?.name ?? "平台后台"}</span>
        <span className="shrink-0">处理中</span>
      </span>
    );
  }
  return <span className="mt-0.5 block text-xs text-muted-foreground">{STAGE_LABEL[item.stage]}</span>;
}
