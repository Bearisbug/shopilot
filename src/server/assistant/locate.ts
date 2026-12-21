// 悬浮助手的位置行（DESIGN §8「悬浮助手」）：从页面地址看出用户在哪个页面、哪个页签、看着哪个对象、开了哪些筛选，这页的数据对应目录里的哪几项。
// 对象名用提问人的权限去查（和他在页面上能打开的一样），查不到或没权限就不写。
import type { AssistantPage } from "@/contracts/assistant";
import type { MemberContext } from "@/server/auth/context";
import { getConversation } from "@/server/conversations/queries";
import { orderDetail } from "@/server/orders/service";
import { getSample } from "@/server/quality/service";
import { getTicket } from "@/server/tickets/service";
import { itemsForPage } from "./catalog";
import type { AssistantLocation } from "./prompt";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 路径前缀 → 页面名（长的在前） */
const PAGE_NAMES: Array<[string, string]> = [
  ["/wb", "工作台"],
  ["/tickets/board", "工单看板"],
  ["/tickets", "工单"],
  ["/orders/invoices", "发票记录"],
  ["/orders", "订单"],
  ["/quality", "质检"],
  ["/voc", "买家之声"],
  ["/knowledge", "知识库"],
  ["/dashboard", "看板"],
  ["/today", "今日看板"],
  ["/reception", "接待设置"],
  ["/shops", "店铺与连接"],
  ["/team", "团队与权限"],
  ["/billing", "用量与套餐"],
  ["/settings", "商户设置"],
  ["/search", "搜索"],
  ["/account", "账号"],
];

export function pageNameOf(pathname: string, fallback: string): string {
  return PAGE_NAMES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1] ?? (fallback || "当前页面");
}

/** 按提问人的权限查对象名；查不到、没权限都返回 null */
async function objectOf(ctx: MemberContext, pathname: string, params: Record<string, string>): Promise<string | null> {
  const seg = pathname.split("/");
  const attempt = async <T>(f: () => Promise<T>): Promise<T | null> => f().catch(() => null);
  if (seg[1] === "wb" && UUID.test(seg[2] ?? "")) {
    const d = await attempt(() => getConversation(ctx, seg[2]));
    return d ? `会话：${d.conversation.buyerName}（${d.conversation.shop.name}）` : null;
  }
  if (seg[1] === "tickets" && UUID.test(seg[2] ?? "")) {
    const d = await attempt(() => getTicket(ctx, seg[2]));
    return d ? `工单 ${d.ticket.number}` : null;
  }
  if (seg[1] === "quality" && UUID.test(params.sample ?? "")) {
    const d = await attempt(() => getSample(ctx, params.sample));
    return d ? `抽到的会话：${d.buyerName}（被抽客服 ${d.memberName ?? "AI"}，会话编号 ${d.conversationId}）` : null;
  }
  if (UUID.test(params.order ?? "")) {
    const d = await attempt(() => orderDetail(ctx, params.order));
    return d ? `订单 ${d.order.externalOrderId}` : null;
  }
  return null;
}

export async function locate(ctx: MemberContext, page: AssistantPage, toolLabels: string[]): Promise<AssistantLocation> {
  const pathname = page.path.split("?")[0] || "/";
  const filters = Object.entries(page.params)
    .filter(([k, v]) => k !== "tab" && !UUID.test(v))
    .map(([k, v]) => `${k}=${v}`);
  return { page: pageNameOf(pathname, page.name), tab: page.tab ?? null, object: await objectOf(ctx, pathname, page.params), filters, tools: toolLabels, data: itemsForPage(ctx, pathname).map((i) => i.key) };
}
