"use client";

import { useQuery } from "@tanstack/react-query";
import { MessageSquareTextIcon, PackageIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PlatformBadge } from "@/components/common/platform-badge";
import { Button } from "@/components/ui/button";
import { buyerMatches, SEARCH_MAX_CHARS, SEARCH_MIN_CHARS, type SearchConversationHit, type SearchOrderBuyerHit, type SearchResponse } from "@/contracts/search";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Props = {
  q: string;
  membershipId?: string;
  platform: string;
  shopId: string;
  localIds: Set<string>;
  selectedId: string | null;
  hrefFor: (id: string) => string;
  /** 分段标题的样式，与会话栏里「已加载会话中匹配」那一段的标题同款 */
  headClassName: string;
  className?: string;
};

/** 当前分组的即时匹配保留在列表里，这里补齐其他会话和仅有订单的买家。 */
export function BuyerSearchResults({ className, ...props }: Props) {
  return (
    <div className={className}>
      <Results {...props} />
    </div>
  );
}

function Results({ q, membershipId, platform, shopId, localIds, selectedId, hrefFor, headClassName }: Omit<Props, "className">) {
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(q), 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  const length = Array.from(q).length;
  const ready = !!membershipId && debounced === q && length >= SEARCH_MIN_CHARS && length <= SEARCH_MAX_CHARS;
  const results = useQuery({
    queryKey: ["search", "buyer", membershipId, platform, shopId, debounced],
    queryFn: () => {
      const params = new URLSearchParams({ q: debounced, type: "buyer" });
      if (platform !== "all") params.set("platform", platform);
      if (shopId !== "all") params.set("shopId", shopId);
      return api.get<SearchResponse>(`/api/v1/search?${params}`);
    },
    enabled: ready,
    retry: false,
    gcTime: 60_000,
  });

  const hint = "px-3 py-3 text-xs leading-5 text-foreground/65";
  if (length < SEARCH_MIN_CHARS) return <p className={hint}>输入至少 {SEARCH_MIN_CHARS} 个字可跨分组查找买家和订单。</p>;
  if (length > SEARCH_MAX_CHARS) return <p className={hint}>跨分组查找最多输入 {SEARCH_MAX_CHARS} 个字。</p>;
  if (!ready || results.isPending) return <p role="status" className={hint}>正在查找买家和订单…</p>;
  if (results.isError) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <p role="status" className="text-xs text-foreground/65">买家和订单查询失败</p>
        <Button variant="outline" size="sm" onClick={() => results.refetch()}>重试</Button>
      </div>
    );
  }

  const buyers = buyerMatches(results.data);
  const total = results.data.counts.buyers;
  const hits = buyers.filter((x) => !("conversationId" in x) || !localIds.has(x.conversationId));
  const more = total > buyers.length && <p role="status" className={hint}>共 {total} 个匹配项，输入更完整的关键词可缩小范围。</p>;
  if (!hits.length) return localIds.size ? more : <p role="status" className={hint}>当前店铺范围内没有匹配的买家或订单。</p>;

  return (
    <section aria-label="买家与订单">
      <h2 className={headClassName}>{localIds.size ? "其他买家与订单" : "买家与订单"}</h2>
      <ul className="px-1 py-1">
        {hits.map((hit) => (
          "conversationId" in hit
            ? <BuyerLink key={hit.conversationId} hit={hit} href={hrefFor(hit.conversationId)} selected={hit.conversationId === selectedId} />
            : <BuyerLink key={hit.orderId} hit={hit} href={`/orders?order=${hit.orderId}`} />
        ))}
      </ul>
      {more}
    </section>
  );
}

function BuyerLink({ hit, href, selected }: { hit: SearchConversationHit | SearchOrderBuyerHit; href: string; selected?: boolean }) {
  const chat = "conversationId" in hit;
  const orderNo = chat ? hit.matchedOrder?.externalOrderId : hit.externalOrderId;
  const Icon = chat ? MessageSquareTextIcon : PackageIcon;
  return (
    <li>
      <Link href={href} prefetch={false} aria-current={selected ? "true" : undefined} className={cn("state-layer focus-ring flex items-start gap-2.5 rounded-lg px-2 py-2.5 [--focus-ring-offset:-2px]", selected && "bg-(--semantic-color-dashboard-blue-soft)")}>
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", chat ? "bg-(--semantic-color-dashboard-blue-tint) text-(--semantic-color-dashboard-blue-text)" : "bg-(--semantic-color-dashboard-teal-tint) text-(--semantic-color-dashboard-teal-text)")}>
          <Icon className="size-4.5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold" title={hit.buyerName ?? undefined}>{hit.buyerName || "买家未提供昵称"}</span>
            <span className="shrink-0 text-xs font-medium text-(--semantic-color-text-link)">{chat ? "查看会话" : "查看订单"}</span>
          </span>
          <span className="flex items-center gap-1.5 text-xs text-foreground/65">
            <PlatformBadge platform={hit.platform} market={hit.market} className="h-auto border-0 px-0 text-foreground/65" />
            <span className="truncate" title={hit.shopName}>{hit.shopName}</span>
          </span>
          {orderNo && <span className="text-xs leading-5 tabular-nums [overflow-wrap:anywhere]">订单 {orderNo}</span>}
        </span>
      </Link>
    </li>
  );
}
