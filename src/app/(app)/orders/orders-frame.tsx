"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { closeDialog, opensDialog, pushDialog, replaceInPlace } from "@/lib/dialog-history";

/**
 * 改 URL 查询参数（INT-020）：值为 null 或空串时删除该参数；打开抽屉、弹层用 push，筛选与关闭用 replace。
 * push 只新增参数、原有参数一个没动时，是在本页打开抽屉或弹层（含抽屉里再开一层）：压一条带来源标记的历史；
 * 改掉或去掉了原有参数的是换到另一个对象，照常 push。replace 只有正好回到打开前的地址（关抽屉、关弹层）才后退一步，
 * 筛选等其余改动换地址（见 lib/dialog-history）。
 * 地址都在本页内改，走原生 history，不重新请求页面；以浏览器当前地址为底，连着改两次时后一次不会盖掉前一次
 */
export function useUrlParams() {
  const params = useSearchParams();
  const pathname = usePathname();
  const update = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const cur = new URLSearchParams(window.location.search);
    const next = new URLSearchParams(cur);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (mode === "replace") closeDialog(url, replaceInPlace);
    else if (opensDialog(cur, next)) pushDialog(url);
    else if (qs !== cur.toString()) window.history.pushState(null, "", url);
  };
  return { params, update };
}

/** 发票筛选沿用订单、工单筛选的外观：选了具体条件时突出显示 */
export { filterClass as pillClass } from "@/components/orders/list-controls";
