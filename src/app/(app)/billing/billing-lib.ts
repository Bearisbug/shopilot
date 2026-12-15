"use client";

// 用量与套餐两页共用：查询、推算、打开对话框
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { BillingResponse } from "@/contracts/billing";
import { api } from "@/lib/api";
import { pushDialog } from "@/lib/dialog-history";

export const CYCLE_LABEL = { monthly: "月付", yearly: "年付" } as const;
export const num = (v: number) => v.toLocaleString("en-US");
const DAY = 86_400_000;

/**
 * 打开本页的对话框（INT-020）。页面上没有弹层时压一条带来源标记的历史，关掉时后退一步（见 lib/dialog-history）；
 * 已经开着一个弹层时是换到另一个（加购里去换卡），照常 push
 */
export function useOpenDialog() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  return (dialog: string) => {
    const next = new URLSearchParams(params.toString());
    const swap = next.has("dialog");
    next.set("dialog", dialog);
    const url = `${pathname}?${next.toString()}`;
    if (swap) router.push(url, { scroll: false });
    else pushDialog(url);
  };
}

/** 本期推算：日均与按日均推算的周期末出稿 */
export function forecast(d: BillingResponse, now: number) {
  const start = new Date(d.period.start).getTime();
  const end = new Date(d.period.end).getTime();
  const elapsedDays = Math.max(1, Math.ceil((now - start) / DAY));
  const totalDays = Math.max(1, Math.round((end - start) / DAY));
  const perDay = d.usage.used / elapsedDays;
  const projected = Math.round(perDay * totalDays);
  const total = d.usage.quota + d.usage.topup;
  return { perDay, projected, projectedPct: total > 0 ? Math.round((projected / total) * 100) : 0, total, daysLeft: Math.max(0, Math.ceil((end - now) / DAY)) };
}

export function useBilling(query = "") {
  return useQuery({ queryKey: ["billing", query], queryFn: () => api.get<BillingResponse>(`/api/v1/billing${query ? `?${query}` : ""}`) });
}
