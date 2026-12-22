"use client";

import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRightIcon, ClipboardListIcon, FilterXIcon, InboxIcon, PenLineIcon, PinIcon, SearchIcon, TimerIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ConversationList, ConversationListItem, ConvView } from "@/contracts/conversations";
import { PersonAvatar } from "@/components/common/person-avatar";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ShopFilter } from "@/components/common/shop-filter";
import { conversationListKey } from "@/components/shell/nav-modules";
import { ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BuyerSearchResults } from "./buyer-search-results";
import { listPoll, PollErrorBar, prefetchConversation, remainText, setPendingOpen, STAGE_LABEL, Tag, type Tone, useReplyText, useWbParams, VIEW_LABEL, waitedText } from "./wb-shared";

/** 空工作区的「搜索买家或订单」按钮按这个 id 把焦点交给列表搜索框 */
export const LIST_SEARCH_ID = "wb-list-search";
// 泳道里的分段标题（搜索时出现）；左右留白由用的地方给，和各自那一段内容的文字左缘对齐
const SECTION_HEAD = "pt-3 text-xs font-medium text-muted-foreground";
// 卡片表面（affectUI Clean）：抬升层底色、10px 圆角，细边线和两层浅投影合在 shadow-field 里，不另加边框
const CARD = "rounded-xl bg-card shadow-field";
const BAR = "animate-none bg-muted motion-safe:animate-pulse";

const VIEWS: ConvView[] = ["queue", "ai", "mine", "team", "done"];

// 分组数量签沿用工作台的状态色：琥珀 = 买家在等，青 = AI，蓝 = 本人处理中，其余中性
const VIEW_TONE: Record<ConvView, Tone> = { queue: "amber", ai: "cyan", mine: "blue", team: "neutral", done: "neutral" };

const EMPTY: Record<ConvView, string> = {
  queue: "没有待认领的会话。买家新消息在店铺为不接待或影子模式时进这里，转人工的会话也在这里。",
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
    queryKey: conversationListKey(view, platform, shopId),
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
  // 即时匹配已载入的会话，跨分组查找不依赖列表分页。只有打开全局搜索才把关键词写入地址栏。
  const [query, setQuery] = useState("");
  const term = query.trim();
  const q = term.toLowerCase();
  const searchHref = `/search?q=${encodeURIComponent(term)}`;
  const items = q ? loaded.filter((x) => [x.buyerName, x.shop.name, x.preview].some((t) => t.toLowerCase().includes(q))) : loaded;

  return (
    // 整栏一个表面，会话是平铺的行，不各套一张卡：栏的分栏线之外不再有第二圈边线。
    // 两条左边线：搜索框、筛选和行的底色外缘在 10px（列表右侧的 2px 加滚动条槽位也是 10px），标题文字和行里的内容在 20px
    <section aria-label="会话列表" className={cn("flex min-h-0 flex-col bg-card", className)}>
      {/* 三栏的头部同高（md 起 52px），底线落在同一条横线上；搜索和筛选在线下面，和列表之间不再画第二条线，行滚上来时在下沿渐隐 */}
      <h1 className="flex h-13 shrink-0 items-center gap-2 border-b px-5 text-[15px] leading-6 font-semibold max-md:sr-only">
          {VIEW_LABEL[view]}
          {/* 手机上这个标题只给读屏（看得见的数量在列表上方的分组页签上）：数量不再排成一枚签，只留文字 */}
          {counts?.[view] ? <Tag tone={VIEW_TONE[view]} className="min-w-5 justify-center tabular-nums max-md:contents">{counts[view]}</Tag> : null}
      </h1>
      <div className="relative z-1 shrink-0 space-y-2 bg-card px-2.5 pt-2.5 pb-1.5 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-linear-to-b after:from-card after:to-transparent">
        <div role="search" className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id={LIST_SEARCH_ID}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && term) {
                e.preventDefault();
                router.push(searchHref);
              } else if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              }
            }}
            placeholder="搜买家、订单号或消息"
            aria-label="搜索买家、订单号、店铺或最新消息"
            // 外框、底色、高度同下面两个筛选
            className="h-11 border-(--aui-border-strong) bg-card pr-11 pl-8 shadow-field md:h-8 md:pr-8 md:text-xs [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" aria-label="清除搜索" onClick={() => setQuery("")} className="state-layer focus-ring absolute top-1/2 right-0 grid size-11 -translate-y-1/2 place-items-center rounded-md text-muted-foreground md:right-1 md:size-6">
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <Select
            value={platform}
            onValueChange={(v) => {
              const keepShop = shopId === "all" || v === "all" || allShops.find((x) => x.id === shopId)?.platform === v;
              set({ platform: v === "all" ? null : v, ...(keepShop ? {} : { shop: null }) });
            }}
          >
            <SelectTrigger size="sm" aria-label="按平台筛选" className="min-w-0 flex-1 text-xs data-[size=sm]:h-11 md:data-[size=sm]:h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部平台</SelectItem>
              {/* 只列本人可见店铺里有的平台 */}
              {allShops.some((x) => x.platform === "shopee") && <SelectItem value="shopee">Shopee</SelectItem>}
              {allShops.some((x) => x.platform === "tiktok") && <SelectItem value="tiktok">TikTok</SelectItem>}
            </SelectContent>
          </Select>
          <ShopFilter shops={shops} disconnected={disconnectedShops} value={shopId} onChange={(v) => set({ shop: v === "all" ? null : v })} className="flex-[1.4] text-xs data-[size=sm]:h-11 md:data-[size=sm]:h-8" />
        </div>
        {term && (
          <div className="flex items-center justify-between gap-2 px-2.5 text-xs">
            <span className="min-w-0 text-muted-foreground">{filtered ? "在筛选范围内跨分组查找" : "在全部可见店铺跨分组查找"}</span>
            <Link href={searchHref} prefetch={false} className="state-layer focus-ring -mr-2 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 font-medium text-(--semantic-color-text-link) md:min-h-7">
              全局搜索
              <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
      <div className="scroll-y min-h-0 flex-1" key={term ? "search" : "list"}>
        {/* 搜索时分两段：先是当前分组里已加载的匹配（即时），再是其他分组的买家与只有订单的买家（查询返回后接在下面，不把上面的行顶走） */}
        {term && items.length > 0 && (
          <h2 className={cn(SECTION_HEAD, "px-5.5 tabular-nums")} aria-live="polite">
            {VIEW_LABEL[view]} · 已加载会话中匹配 {items.length} 条
          </h2>
        )}
        {list.isError && list.data && <PollErrorBar className="mx-2.5 mt-2.5" onRetry={() => list.refetch()} />}
        {list.isPending ? (
          <LoadingCards />
        ) : list.isError && !list.data ? (
          <div className={cn(CARD, "m-2.5 px-3")}>
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : term && items.length === 0 ? null : items.length === 0 ? (
          // 空状态直接落在泳道上（bare）：图标块、原因、下一步居中成一组，离头部留出一段，不贴边也不沉到底
          <div data-tour="wb-list-empty" className="px-5 pt-[min(4.5rem,12dvh)] pb-10">
            {filtered ? (
              <EmptyState
                bare
                icon={<FilterXIcon />}
                title="当前筛选下没有会话"
                text={`${VIEW_LABEL[view]}里没有符合平台或店铺筛选的会话。`}
                action={
                  <Button variant="outline" size="sm" onClick={() => set({ platform: null, shop: null })}>
                    清除筛选
                  </Button>
                }
              />
            ) : (
              <EmptyState bare icon={<InboxIcon />} title={`${VIEW_LABEL[view]}是空的`} text={view === "team" && !canTeam ? "平台后台有人回复过、还没有人接手的会话会出现在这里。" : EMPTY[view]} />
            )}
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-0.5 py-2 pr-0.5 pl-2.5">
            {items.map((item, i) => (
              <li key={item.id} data-tour={i === 0 ? "wb-first-row" : undefined} className="min-w-0">
                <Row item={item} href={hrefFor(item.id)} selected={item.id === selectedId} tz={tz} view={view} now={list.dataUpdatedAt} />
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && !list.isError && (
          <div className="pr-0.5 pb-2.5 pl-2.5">
            <Button variant="outline" size="sm" className="w-full" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {list.isFetchingNextPage ? "加载中…" : "加载更多"}
            </Button>
          </div>
        )}
        {term && (
          // 其他分组的买家与订单收在一张卡里：标题、提示和每一行的文字左缘与上面会话卡里的文字对齐；没有内容时不留空卡
          <BuyerSearchResults
            q={term}
            membershipId={me.data?.active.membershipId}
            platform={platform}
            shopId={shopId}
            localIds={new Set(items.map((x) => x.id))}
            selectedId={selectedId}
            hrefFor={hrefFor}
            headClassName={cn(SECTION_HEAD, "px-3")}
            className={cn(CARD, "mx-2.5 mb-2.5 empty:hidden", items.length === 0 && "mt-2.5")}
          />
        )}
      </div>
    </section>
  );
}

/** 加载占位：和会话行同宽同位（头像、三行字），数据到了不挪位 */
function LoadingCards() {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 pr-0.5 pl-2.5" aria-busy="true" aria-label="加载中">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-start gap-2.5 px-2.5 py-2.5">
          <Skeleton className={cn(BAR, "size-9 shrink-0 rounded-full")} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex h-5 items-center justify-between gap-2">
              <Skeleton className={cn(BAR, "h-3.5 w-24 max-w-[55%]")} />
              <Skeleton className={cn(BAR, "h-3 w-10")} />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className={cn(BAR, "h-3 w-2/3")} />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className={cn(BAR, "h-3 w-11/12")} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** now 取列表这次取数的时刻，渲染保持纯函数 */
function Row({ item, href, selected, tz, view, now }: { item: ConversationListItem; href: string; selected: boolean; tz: string; view: ConvView; now: number }) {
  const time = item.lastMessageAt ? (now - new Date(item.lastMessageAt).getTime() < 20 * 3600_000 ? inTz(item.lastMessageAt, tz, "HH:mm") : inTz(item.lastMessageAt, tz, "MM-dd")) : "";
  const ticket = item.openTickets[0];
  const waiting = item.waitingSinceSec !== null;
  const qc = useQueryClient();
  // 本标签页里这个会话有没发出的回复：不是当前打开的会话时，预览行改写草稿
  const [reply] = useReplyText(item.id);
  const draft = selected ? "" : reply.trim();
  // 列表一进视口不预取（几十行同时取会话页没有必要）；指到、聚焦或按下这一行才预取整条路由和会话数据。
  // 路由只按指到时的地址取：右栏页签一换，每一行的地址都跟着变，按「指过」取会把指过的行全部重取。
  // 已打开的这一行不取路由，指到它也不记地址，免得换到别的会话后补取刚离开的这一条
  const [intent, setIntent] = useState<string>();
  const warm = () => {
    if (!selected) setIntent(href);
    prefetchConversation(qc, item.id);
  };
  return (
    <Link
      href={href}
      prefetch={intent === href && !selected}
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
        // 会话行：三行字各 20px 高，状态怎么变行都一样高；有未结工单时底部多一行。
        // 悬停、按下由状态层加深；键盘焦点环画在行内侧，不被滚动区裁掉
        "state-layer focus-ring flex flex-col rounded-lg px-2.5 py-2.5 [--focus-ring-offset:-2px]",
        // 选中：整行换浅蓝底，只这一层；强制配色下底色不显示，改画一圈轮廓
        selected && "bg-(--semantic-color-dashboard-blue-soft) forced-colors:outline",
      )}
    >
      <span className="flex min-w-0 items-start gap-2.5">
        <span className="relative shrink-0">
          <PersonAvatar name={item.buyerName} src={item.buyerAvatarUrl} className="size-9" />
          {item.pinned && (
            <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-card text-foreground/70">
              <PinIcon className="size-2.5" aria-label="置顶" />
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {/* 第一行：买家名和时间。买家在等回复时名字加粗，右侧换成已等时长；超过接待时限的用浅红底签加红色警示图标。
              签里的字用正文色：红字在浅红底上的对比度不到 4.5:1（验收实测浅色 4.44、暗色 4.23），红色只留给图标和底 */}
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm leading-5", waiting ? "font-semibold" : "font-medium")} title={item.buyerName}>{item.buyerName}</span>
            {item.waitingSinceSec !== null ? (
              <span
                className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-medium tabular-nums", item.overdue ? "min-h-5 rounded-sm bg-(--aui-danger-soft) px-1.5 text-foreground" : "text-(--console-text-amber)")}
                title={`${item.overdue ? "超过接待时限 · " : ""}最近消息 ${time}`}
              >
                {item.overdue ? <TriangleAlertIcon className="size-3.5 text-destructive" aria-label="超过接待时限" /> : <TimerIcon className="size-3.5" aria-hidden="true" />}
                {waitedText(item.waitingSinceSec)}
              </span>
            ) : <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{time}</span>}
          </span>
          {/* 第二行：平台、站点和店铺名独占一行，店铺名不和状态签抢宽度 */}
          <span className="flex min-h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <PlatformBadge platform={item.shop.platform} market={item.shop.market} className="h-auto border-0 px-0" />
            <span className="min-w-0 flex-1 truncate" title={item.shop.name}>{item.shop.name}</span>
          </span>
          {/* 第三行：最后一条消息，处理状态靠右。买家在等回复的会话，预览用正文色；其余退一档 */}
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <span className={cn("min-w-0 flex-1 truncate text-[13px] leading-5", waiting ? "text-foreground" : "text-muted-foreground")}>
              {draft ? <><span className="font-medium text-(--semantic-color-text-link)">草稿 · </span>{draft}</> : item.preview || "暂无消息"}
            </span>
            <RowState item={item} view={view} />
          </span>
        </span>
      </span>
      {/* 未结工单另起一行，和上面三行字的左缘对齐，工单号和时限有整行的宽度 */}
      {ticket && (
        <span className={cn("mt-1 flex min-h-5 min-w-0 items-center gap-1.5 pl-11.5 text-xs tabular-nums", ticket.overdue ? "text-destructive" : "text-muted-foreground")}>
          {ticket.overdue ? <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" /> : <ClipboardListIcon className="size-3.5 shrink-0" aria-hidden="true" />}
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

/** 行内的处理状态：要人动手的（草稿待审、买家再回复）用带底色的签，其余只写字 */
function RowState({ item, view }: { item: ConversationListItem; view: ConvView }) {
  if (item.handlingState === "bot")
    return item.draftPending ? (
      <Tag tone="cyan">
        <PenLineIcon aria-hidden="true" />
        草稿待审
      </Tag>
    ) : (
      <span className="shrink-0 font-medium text-(--console-text-cyan)">AI 接待中</span>
    );
  if (item.handlingState === "human" && !item.claimedBy) return <Tag title="平台后台有人回复过，可认领接手">平台后台</Tag>;
  if (view === "team" && item.claimedBy)
    return (
      <Tag className="max-w-[45%] shrink" title={item.claimedBy.name}>
        <span className="truncate">{item.claimedBy.name}</span>
      </Tag>
    );
  if (view === "mine" && item.pinned) return <Tag tone="amber">买家再回复</Tag>;
  if (view === "done" || view === "mine") return <span className="shrink-0 font-medium text-muted-foreground">{STAGE_LABEL[item.stage]}</span>;
  return null;
}
