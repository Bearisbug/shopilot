"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

/** 改 URL 查询参数（INT-020）：值为 null 或空串时删除该参数；打开弹层用 push，筛选与关闭用 replace */
export function useUrlParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const update = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (mode === "push") router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  };
  return { params, update };
}

const TABS = [
  { href: "/orders", label: "订单" },
  { href: "/orders/invoices", label: "发票记录" },
] as const;

/** 筛选胶囊：选了具体值（不是「全部」）时用选中色，回到「全部」恢复描边；与工单页同款 */
export function pillClass(active: boolean) {
  return cn("rounded-full px-3 data-[size=sm]:rounded-full", active && "border-(--semantic-color-text-link) bg-accent font-semibold text-(--semantic-color-text-link)");
}

/** 订单与开票的两个子页：胶囊分段导航，放在页头右侧（与工单页列表 / 看板切换同款） */
export function OrdersTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="订单与开票">
      <ul className="flex rounded-full border border-border p-0.5">
        {TABS.map((t) => {
          const active = pathname === t.href;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn("state-layer focus-ring inline-flex h-8 items-center rounded-full px-4 text-sm whitespace-nowrap", active ? "bg-accent font-semibold text-(--semantic-color-text-link)" : "text-muted-foreground")}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
