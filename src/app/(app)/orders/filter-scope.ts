import { STATUS_GROUP_LABEL, type StatusGroup } from "@/contracts/orders";

/** 订单列表空结果时的「当前条件」：按平台、状态、店铺、搜索词的顺序列出已选的筛选，没选的不列 */
export function filterScope(f: { platform: "shopee" | "tiktok" | "all"; status: StatusGroup | "all"; shopName: string | null; q: string }): string[] {
  return [
    f.platform === "all" ? null : f.platform === "shopee" ? "Shopee" : "TikTok Shop",
    f.status === "all" ? null : STATUS_GROUP_LABEL[f.status],
    f.shopName,
    f.q ? `搜索「${f.q}」` : null,
  ].filter((x): x is string => !!x);
}
