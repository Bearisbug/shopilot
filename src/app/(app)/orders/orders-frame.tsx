"use client";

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

/** 选了具体条件时突出显示 */
export function pillClass(active: boolean) {
  return cn("max-md:min-h-11", active && "border-(--semantic-color-text-link) bg-accent font-semibold text-(--semantic-color-text-link)");
}
