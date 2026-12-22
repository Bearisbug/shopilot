"use client";

// 产品库共用的小部件：色点、规格、套装里的一样东西、状态、商品链接，和两个接口的查询
import { useInfiniteQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Badge, type BadgeTone } from "@/components/ui/badge-clean";
import type { BundleItemView, BundleLink, ProductAttr, ProductBundle, ProductBundles, ProductKind, ProductLibrary } from "@/contracts/products";
import { api } from "@/lib/api";
import { PLATFORM_LABEL } from "@/lib/format";
import { itemName, swatchOf, variantText } from "@/lib/product-variants";
import { cn } from "@/lib/utils";
import { useUrlParams } from "./knowledge-ui";
import { productsKey } from "./qa-ui";

const qs = (x: Record<string, string>) => new URLSearchParams(Object.entries(x).filter(([, v]) => v)).toString();

/** API-KB-055：产品库，一次 50 款 */
export function useLibrary(kind: ProductKind, q: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...productsKey, "library", kind, q],
    queryFn: ({ pageParam }) => api.get<ProductLibrary>(`/api/v1/products/library?${qs({ kind, q, offset: pageParam ? String(pageParam) : "" })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const shown = pages.reduce((n, p) => n + p.items.length, 0);
      return shown < last.total ? shown : undefined;
    },
    placeholderData: (prev) => prev,
    enabled,
  });
}

/** API-KB-056：套装，一次 50 个 */
export function useBundles(filter: "todo" | "all", q: string) {
  return useInfiniteQuery({
    queryKey: [...productsKey, "bundles", filter, q],
    queryFn: ({ pageParam }) => api.get<ProductBundles>(`/api/v1/products/bundles?${qs({ filter, q, offset: pageParam ? String(pageParam) : "" })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const shown = pages.reduce((n, p) => n + p.items.length, 0);
      return shown < last.total ? shown : undefined;
    },
    placeholderData: (prev) => prev,
  });
}

/** 搜索框：停 300ms 后写进地址的 pq */
export function LibrarySearch({ placeholder, label }: { placeholder: string; label: string }) {
  const { params, update } = useUrlParams();
  const q = (params.get("pq") ?? "").slice(0, 100);
  const [text, setText] = useState(q);
  useEffect(() => {
    if (text.trim() === q) return;
    const t = setTimeout(() => update({ pq: text.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只跟随输入
  }, [text]);
  return (
    <InputGroup className="h-8 w-full sm:w-72">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput value={text} maxLength={100} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={label} />
    </InputGroup>
  );
}

export function Swatch({ attrs }: { attrs: ProductAttr[] }) {
  const color = swatchOf(attrs);
  return color && <span aria-hidden className="size-3 shrink-0 rounded-full border border-border" style={{ background: color }} />;
}

/** 规格：色点加取值；没有规格时按 empty 写 */
export function VariantLabel({ attrs, empty }: { attrs: ProductAttr[]; empty: string }) {
  return (
    <span className="flex items-center gap-2">
      <Swatch attrs={attrs} />
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", !attrs.length && "text-muted-foreground")}>{variantText(attrs) || empty}</span>
    </span>
  );
}

export function ItemChip({ item }: { item: BundleItemView }) {
  return (
    <span className={cn("inline-flex min-h-6 items-center rounded-(--semantic-radius-sm) px-2 py-0.5 text-xs [overflow-wrap:anywhere]", item.role === "main" ? "bg-accent font-medium text-(--semantic-color-text-link)" : "bg-muted")}>
      {itemName(item)}
      {item.qty > 1 && <span className="ml-1 whitespace-nowrap tabular-nums">× {item.qty}</span>}
    </span>
  );
}

const STATE: Record<ProductBundle["state"], { text: string; tone: BadgeTone }> = {
  unknown: { text: "认不出", tone: "danger" },
  pending: { text: "待确认", tone: "warning" },
  auto: { text: "自动识别", tone: "success" },
  confirmed: { text: "已确认", tone: "success" },
};
export function BundleState({ state }: { state: ProductBundle["state"] }) {
  return (
    <Badge size="md" tone={STATE[state].tone}>
      {STATE[state].text}
    </Badge>
  );
}

export type LinkRow = Pick<BundleLink, "shopName" | "platform" | "market" | "title" | "url"> & { id: string; note?: string };
/** 商品链接：平台站点、店铺和标题，点开平台上的商品页；平台不给地址的只列名称 */
export function LinkList({ links }: { links: LinkRow[] }) {
  return (
    <ul className="grid">
      {links.map((l) => {
        const body = (
          <span className="min-w-0">
            <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {PLATFORM_LABEL[l.platform]} {l.market} · {l.shopName}
              {l.note && ` · ${l.note}`}
            </span>
            <span className="block truncate group-hover:text-(--semantic-color-text-link)">{l.title ?? "（没有拉到标题）"}</span>
          </span>
        );
        const row = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2 text-sm";
        return (
          <li key={l.id} className="border-b border-line last:border-0">
            {l.url ? (
              <a href={l.url} target="_blank" rel="noreferrer" className={cn("focus-ring group rounded-sm", row)}>
                {body}
                <ExternalLinkIcon className="size-4 text-muted-foreground" aria-hidden />
              </a>
            ) : (
              <span className={row}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
