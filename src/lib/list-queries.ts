// 订单、工单列表的查询：列表页和底栏的按意图预取共用同一份 key 与取数函数，预取到的就是页面要用的那一份。
// 只引接口类型和请求客户端，放进外壳不带业务页面的代码。
import { infiniteQueryOptions } from "@tanstack/react-query";
import type { OrdersResponse } from "@/contracts/orders";
import type { TicketList } from "@/contracts/tickets";
import { api } from "@/lib/api";

/** speculative：用户还没点进来、按意图提前取的那一次，请求排在页面自己的请求后面 */
const read = <T>(url: string, speculative: boolean) => (speculative ? api.get<T>(url, { priority: "low" }) : api.get<T>(url));

export const ordersListQuery = (qs: string, speculative = false) =>
  infiniteQueryOptions({
    queryKey: ["orders", "list", qs],
    queryFn: ({ pageParam }) => read<OrdersResponse>(`/api/v1/orders?${qs}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`, speculative),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** 工单列表的查询串；客服只看指派给自己的，不带 scope */
export const ticketsQs = (f: { type: string; status: string; platform: string; scope: string }, isAgent: boolean) =>
  new URLSearchParams({ type: f.type, status: f.status, platform: f.platform, ...(isAgent ? {} : { scope: f.scope }) }).toString();

/** 不带任何筛选进入工单列表时的查询串 */
export const ticketsDefaultQs = (isAgent: boolean) => ticketsQs({ type: "all", status: "all", platform: "all", scope: "all" }, isAgent);

export const ticketsListQuery = (qs: string, speculative = false) =>
  infiniteQueryOptions({
    queryKey: ["tickets", "list", qs],
    queryFn: ({ pageParam }) => read<TicketList>(`/api/v1/tickets?${qs}${pageParam ? `&cursor=${pageParam}` : ""}`, speculative),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
