"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { closeDialog, opensDialog, pushDialog } from "@/lib/dialog-history";
import { cn } from "@/lib/utils";

/**
 * 改 URL 查询参数（INT-020）：值为 null 或空串时删除该参数；打开抽屉、弹层用 push，筛选与关闭用 replace。
 * push 只新增参数、原有参数一个没动时，是在本页打开抽屉或弹层（含抽屉里再开一层）：压一条带来源标记的历史；
 * 改掉或去掉了原有参数的是换到另一个对象，照常 push。replace 只有正好回到打开前的地址（关抽屉、关弹层）才后退一步，
 * 筛选等其余改动换地址（见 lib/dialog-history）
 */
export function useUrlParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const update = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const cur = new URLSearchParams(params.toString());
    const next = new URLSearchParams(cur);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (mode === "replace") closeDialog(url, (u) => router.replace(u, { scroll: false }));
    else if (opensDialog(cur, next)) pushDialog(url);
    else router.push(url, { scroll: false });
  };
  return { params, update };
}

/** 选了具体条件时突出显示 */
export function pillClass(active: boolean) {
  return cn("max-md:min-h-11", active && "border-(--semantic-color-text-link) bg-accent font-semibold text-(--semantic-color-text-link)");
}
