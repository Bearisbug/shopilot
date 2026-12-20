"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon, InfoIcon, LinkIcon, LoaderCircleIcon, RefreshCwIcon, SearchIcon, SendIcon, ShoppingBagIcon } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import type { ConversationDetail, ShopProduct, ShopProducts } from "@/contracts/conversations";
import { Thumb, useClamped } from "@/components/orders/order-items";
import { EmptyState, ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMe } from "@/hooks/use-me";
import { api, errorText } from "@/lib/api";
import { inTz, money } from "@/lib/format";
import { searchProducts } from "@/lib/product-search";
import { cn } from "@/lib/utils";
import { shopProductsQuery, useSend } from "./wb-shared";

// 右栏三个页签共用的版式件（买家与订单、历史会话在 buyer-panel 里引用）。
// 面板取 affectUI Clean 的卡片：白色表面，边缘是投影里的一圈细环，不另写 border；强制配色下投影被清掉，补一条系统色描边。
// 面板排在浅灰的内容区上。面板里的按钮不带边框：一个条目里排第一的动作用 secondary，其余用 ghost；带细边的 outline 只给直接落在内容区底色上的按钮
export const PANEL_CARD = "rounded-(--semantic-radius-lg) bg-card shadow-field forced-colors:outline";
/** 面板标题：字重比面板里的条目名高一档 */
export const PANEL_TITLE = "text-sm leading-5 font-semibold";
/** 面板里上下两段之间的细线（VIS-020：inset 阴影，宽度取 brand 的 hairline）。不能和 PANEL_CARD 写在同一个元素上：两者写的是同一个投影变量，后写的会盖掉面板的细环 */
export const RULE_TOP = "shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)]";
/** 同一面板里逐行排开的条目，除第一行外顶上一条细线 */
export const ROW_SPLIT = "shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] first:shadow-none";
/** 小按钮在触屏上的点按范围上下各放大 8px，外观不变；一排按钮会折行时，行距同时放到 16px（pointer-coarse:gap-y-4），两行的范围才不重叠 */
export const TOUCH_Y = "pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:-inset-y-2";
/** 只有图标的 28px 小按钮：触屏上点按范围四边各放大 8px，到 44×44 */
export const TOUCH_ICON = "pointer-coarse:before:absolute pointer-coarse:before:-inset-2";

/**
 * 一行并排的短信息（数量、时间、编号）：每项自成一块，项间一条细竖线；折行后行首那条被裁掉。
 * 里面只放文字：外层裁切会切掉焦点环，不放可聚焦的元素。
 */
export function MetaRow({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("overflow-hidden text-xs leading-5 text-muted-foreground", className)}>
      <div className="-ms-2.5 flex flex-wrap gap-x-2.5">{children}</div>
    </div>
  );
}

export function MetaItem({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cn("relative min-w-0 ps-2.5 before:absolute before:start-0 before:top-1/2 before:h-2.5 before:w-px before:-translate-y-1/2 before:bg-border", className)} {...props} />;
}

/**
 * 右栏「商品」页签：列出本店在售商品，按名称、商品 ID、卖家 SKU 搜索；给买家发商品卡，Shopee 店另可发商品链接（TikTok 客服接口不支持超链接）。
 * 目录整店取一次（服务端缓存 10 分钟），搜索在本地过滤；「重新获取」跳过缓存。
 * shown 为假（窄屏上收起、看不见的右栏）时不读目录。
 */
export function ProductsTab({ d, shown }: { d: ConversationDetail; shown: boolean }) {
  const c = d.conversation;
  const shopId = c.shop.id;
  const qc = useQueryClient();
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const enabled = d.capabilities.productCard.enabled;
  const products = shopProductsQuery(shopId);
  const list = useQuery({ ...products, enabled: enabled && shown });
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (refreshing || list.isPending) return;
    setRefreshing(true);
    try {
      const fresh = await api.get<ShopProducts>(`/api/v1/shops/${shopId}/products?refresh=1`);
      // 途中发出的普通读取作废：它晚到的话会用服务端刷新前的结果盖掉刚取的
      await qc.cancelQueries({ queryKey: products.queryKey });
      qc.setQueryData(products.queryKey, fresh);
    } catch (e) {
      toast.error("没有重新获取到商品", { description: errorText(e) });
    } finally {
      setRefreshing(false);
    }
  };

  if (!enabled)
    return (
      <div className={cn(PANEL_CARD, "px-4")}>
        <EmptyState icon={ShoppingBagIcon} title="不能列出这家店的商品" description={d.capabilities.productCard.reason} />
      </div>
    );

  // 不能发送时仍可搜索、查看；发送按钮置灰并在上方说明原因。
  // 原因只取一条，先后与对话栏底部的说明一致：会话已结束、接口给的原因、同事处理中；都不是时给通用说明
  const blocked =
    c.handlingState === "closed"
      ? "会话已结束，仅可查看商品。"
      : c.canReply && d.permissions.canSend
        ? null
        : (c.replyBlockedReason ?? (c.handlingState === "human" && c.claimedBy ? "只有这个会话的处理人能发送商品。" : "这个会话现在不能发送。"));
  const items = list.data ? searchProducts(list.data.items, q) : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <InputGroup className="h-11 min-w-0 flex-1 bg-card md:h-8">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="商品名称、ID 或 SKU" aria-label="搜索本店商品" />
        </InputGroup>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="outline" className="max-md:size-11" aria-label="重新获取商品" aria-disabled={refreshing || list.isPending || undefined} onClick={refresh}>
              <RefreshCwIcon className={cn(refreshing && "motion-safe:animate-spin")} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>重新获取价格和库存</TooltipContent>
        </Tooltip>
      </div>
      {list.data && (
        <MetaRow className="px-1 tabular-nums">
          {q.trim() ? <MetaItem className="font-medium text-foreground">匹配 {items.length} 件</MetaItem> : null}
          <MetaItem>
            在售 {list.data.items.length} 件{list.data.truncated ? "（只列出前面这些，其余请搜索）" : ""}
          </MetaItem>
          <MetaItem>{inTz(list.data.fetchedAt, tz, "HH:mm")} 获取</MetaItem>
        </MetaRow>
      )}
      {blocked && (
        <p className="flex items-start gap-2 rounded-md bg-(--semantic-color-feedback-warning-soft) px-3 py-2 text-xs leading-5">
          <InfoIcon className="mt-[3px] size-3.5 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{blocked}</span>
        </p>
      )}
      {list.isPending ? (
        <ProductSkeleton />
      ) : list.isError ? (
        <div className={cn(PANEL_CARD, "px-4")}>
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        </div>
      ) : list.data.items.length === 0 ? (
        <div className={cn(PANEL_CARD, "px-4")}>
          <EmptyState icon={ShoppingBagIcon} title="店里没有在售商品" description="平台上状态为在售的商品会列在这里。" />
        </div>
      ) : items.length === 0 ? (
        <div className={cn(PANEL_CARD, "px-4")}>
          <EmptyState icon={SearchIcon} title={`没有匹配「${q.trim()}」的商品`} description="可以按商品名称、商品 ID 或卖家 SKU 搜索，多个词用空格分开。" />
        </div>
      ) : (
        <ul className={cn(PANEL_CARD, "px-4")}>
          {items.map((p) => (
            <li key={p.productId} className={cn("py-3", ROW_SPLIT)}>
              <ProductRow p={p} d={d} canSend={!blocked} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 价格区间的两端；只有一个价时第二项为空，没有价格时返回 null */
function priceRange(p: ShopProduct): [string, string | null] | null {
  if (!p.priceMin) return null;
  const fmt = (v: string) => (p.currency ? money(v, p.currency) : v);
  return [fmt(p.priceMin), p.priceMax && p.priceMax !== p.priceMin ? fmt(p.priceMax) : null];
}

function ProductRow({ p, d, canSend }: { p: ShopProduct; d: ConversationDetail; canSend: boolean }) {
  const send = useSend(d);
  const shopee = d.conversation.shop.platform === "shopee";
  const price = priceRange(p);
  const { ref, clamped } = useClamped<HTMLSpanElement>(p.name);
  const [tipOpen, setTipOpen] = useState(false);
  const sending = send.isPending ? (send.variables?.type === "product_card" ? "card" : "link") : null;
  // 用 aria-disabled 而不是 disabled：点下后按钮仍保留焦点（A11Y-013），不能发送时也能被键盘与读屏发现
  const off = !canSend || send.isPending;
  const sendCard = () => !off && send.mutate({ type: "product_card", productId: p.productId }, { onSuccess: () => toast.success("已发商品卡", { description: p.name }) });
  const sendLink = () => !off && p.url && send.mutate({ type: "text", text: p.url }, { onSuccess: () => toast.success("已发商品链接", { description: p.name }) });
  return (
    <div className="flex gap-3 text-sm">
      <Thumb key={p.imageUrl ?? ""} src={p.imageUrl} icon={ShoppingBagIcon} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-1">
          <Tooltip open={clamped && tipOpen} onOpenChange={setTipOpen}>
            <TooltipTrigger asChild>
              <span ref={ref} tabIndex={clamped ? 0 : undefined} className={cn("line-clamp-2 min-w-0 flex-1 leading-5 font-medium [overflow-wrap:anywhere]", clamped && "focus-ring rounded-sm")}>
                {p.name}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-80 [overflow-wrap:anywhere]">{p.name}</TooltipContent>
          </Tooltip>
          {p.url && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-xs" variant="ghost" className={cn("-mt-1 -me-1.5 text-muted-foreground", TOUCH_ICON)} asChild>
                  <a href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`在平台查看商品详情：${p.name}`}>
                    <ExternalLinkIcon />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>在平台查看详情</TooltipContent>
            </Tooltip>
          )}
        </div>
        {/* 价格自己占一行，是这一条里最重的字；库存和 SKU 排在它下面。区间放不下一行时在两个价之间换行，币种和数字不拆开 */}
        <p className={cn("mt-1 leading-5 tabular-nums", price ? "font-semibold" : "text-xs text-muted-foreground")}>
          {!price ? (
            "价格未知"
          ) : price[1] ? (
            <>
              <span className="whitespace-nowrap">{price[0]} –</span> <span className="whitespace-nowrap">{price[1]}</span>
            </>
          ) : (
            <span className="whitespace-nowrap">{price[0]}</span>
          )}
        </p>
        {(p.stock !== null || p.skus.length > 0) && (
          <MetaRow className="mt-0.5 tabular-nums">
            {p.stock !== null && <MetaItem>库存 {p.stock.toLocaleString("en-US")}</MetaItem>}
            {p.skus.length > 0 && (
              <MetaItem className="[overflow-wrap:anywhere]">
                SKU {p.skus[0]}
                {p.skus.length > 1 ? ` 等 ${p.skus.length} 个` : ""}
              </MetaItem>
            )}
          </MetaRow>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-2 pointer-coarse:gap-y-4">
          <Button size="xs" variant="secondary" className={TOUCH_Y} aria-disabled={off || undefined} aria-label={`发送商品卡：${p.name}`} onClick={sendCard}>
            {sending === "card" ? <LoaderCircleIcon className="motion-safe:animate-spin" /> : <SendIcon />}
            发商品卡
          </Button>
          {shopee && p.url && (
            <Button size="xs" variant="ghost" className={TOUCH_Y} aria-disabled={off || undefined} aria-label={`发送商品链接：${p.name}`} onClick={sendLink}>
              {sending === "link" ? <LoaderCircleIcon className="motion-safe:animate-spin" /> : <LinkIcon />}
              发链接
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** 加载态：与商品行同结构（方图 + 名称、价格、库存三行 + 按钮行），外面同一张面板 */
function ProductSkeleton() {
  const block = "bg-muted motion-safe:animate-pulse";
  return (
    <div className={cn(PANEL_CARD, "px-4")} aria-busy="true" aria-label="商品加载中">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className={cn("flex gap-3 py-3", ROW_SPLIT)}>
          <Skeleton className={cn("size-14 shrink-0 rounded-md", block)} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={cn("h-4 w-4/5", block)} />
            <Skeleton className={cn("h-4 w-1/3", block)} />
            <Skeleton className={cn("h-3 w-1/2", block)} />
            <Skeleton className={cn("h-7 w-24 rounded-sm", block)} />
          </div>
        </div>
      ))}
    </div>
  );
}
