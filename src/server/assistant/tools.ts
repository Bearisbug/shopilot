// 悬浮助手的工具（DESIGN §8「悬浮助手」）：以提问成员的身份调现有服务，和他在页面上能看到的一样多。查数据的都只读；准备操作的（actions.ts）只填确认卡，要提问人点确认才执行。
// 结果截短后交给模型，并带上页面链接，回答里可以直接给出处。工具按成员权限挑：没有对应权限的工具不出现在这次请求里。
import { z } from "zod";
import { ASSISTANT_LIMIT } from "@/contracts/assistant";
import { STATUS_GROUP_LABEL, STATUS_GROUPS } from "@/contracts/orders";
import { STATUS_LABEL as TICKET_STATUS_LABEL } from "@/contracts/tickets";
import type { MemberContext } from "@/server/auth/context";
import { defineTool, type AgentTool } from "@/server/agent/tools/registry";
import { getConversation } from "@/server/conversations/queries";
import { listQa } from "@/server/knowledge/qa";
import { listOrders, orderDetail } from "@/server/orders/service";
import { search } from "@/server/search/service";
import { askVoc } from "@/server/voc/ask";
import { actionTools, ProposalRefusal, type Proposal } from "./actions";
import { catalogText, DATA_ITEMS, readData } from "./catalog";
import { linksIn } from "./links";

const clip = (s: string | null | undefined, n: number) => {
  const chars = [...(s ?? "")];
  return chars.length > n ? `${chars.slice(0, n).join("")}…` : chars.join("");
};

/** 工具结果给模型看的文字：JSON 截到上限 */
export function toolText(result: unknown, limit: number = ASSISTANT_LIMIT.toolResultChars): string {
  const s = typeof result === "string" ? result : JSON.stringify(result);
  return clip(s, limit);
}

/** 交给模型的结果里不放枚举值，换成页面上的叫法，免得回答里冒出 to_ship、awaiting_human 这类字段值 */
const HANDLING_LABEL: Record<string, string> = { bot: "AI 接待", awaiting_human: "待认领", human: "人工处理中", closed: "已结束" };
const STAGE_LABEL: Record<string, string> = { presale: "售前", insale: "售中", aftersale: "售后", unknown: "未确认" };
const SENDER_LABEL: Record<string, string> = { buyer: "买家", agent: "客服", ai: "AI", platform_human: "平台客服", platform_bot: "平台机器人", system: "系统" };
const AFTER_SALE_LABEL: Record<string, string> = { return: "退货退款", cancel: "取消申请" };
const VOC_STATUS_LABEL: Record<string, string> = { ok: "查到了", unsupported: "这个问题查不了", empty: "没有数据", failed: "没查出来" };

/** 工具名 → 给人看的一句「在做什么」 */
export const TOOL_LABELS: Record<string, string> = {
  search: "搜会话和订单",
  read_conversation: "读会话",
  find_orders: "查订单",
  search_knowledge: "查知识库问答",
  ask_voc: "查买家之声",
  read_data: "读数据",
  prepare_ticket: "准备工单",
  prepare_transfer: "准备转交",
  prepare_qa: "准备问答",
  prepare_practice: "准备练习",
  prepare_bench: "准备测试",
};

/** VOC 提问能读的页面上下文（买家之声页地址里的筛选） */
const VOC_CONTEXT_KEYS = ["weeks", "from", "to", "productId", "market", "categoryId", "shopId", "team"] as const;

export function assistantTools(ctx: MemberContext, page: { params: Record<string, string> }, onProposal: (p: Proposal) => void = () => undefined): AgentTool[] {
  const tools: AgentTool[] = [
    defineTool({
      name: "search",
      description: "按买家名、买家 ID、订单号、工单号或消息里的字搜会话、订单和工单（只搜你能看到的店铺）。关键词至少 2 个字",
      tier: "read",
      input: { q: z.string().min(2).max(100).describe("关键词：买家名、买家 ID、订单号、工单号或消息里的字"), type: z.enum(["all", "conversation", "order", "ticket"]).optional().describe("只搜某一类，默认 all") },
      max: 3,
      run: async ({ q, type }) => {
        const r = await search(ctx, { q, type: type ?? "all" });
        return {
          result: {
            counts: r.counts,
            conversations: r.conversations.slice(0, 8).map((c) => ({ id: c.conversationId, buyer: c.buyerName, shop: c.shopName, match: c.match, link: `/wb/${c.conversationId}` })),
            orders: r.orders.slice(0, 8).map((o) => ({ id: o.id, orderNo: o.externalOrderId, buyer: o.buyerName, status: STATUS_GROUP_LABEL[o.statusGroup], link: `/orders?order=${o.id}` })),
            tickets: r.tickets.slice(0, 5).map((t) => ({ id: t.id, number: t.number, status: TICKET_STATUS_LABEL[t.status], link: `/tickets/${t.id}` })),
          },
          note: `会话 ${r.counts.conversations}、订单 ${r.counts.orders}、工单 ${r.counts.tickets}`,
        };
      },
    }),
  ];
  if (ctx.can("wb.handle"))
    tools.push(
      defineTool({
        name: "read_conversation",
        description: "读一段会话最近的消息（买家、客服、AI 说了什么）、处理状态与处理人。conversation_id 从页面地址（/wb/编号）或 search 结果里取",
        tier: "read",
        input: { conversation_id: z.string().uuid().describe("会话编号") },
        max: 3,
        run: async ({ conversation_id }) => {
          const d = await getConversation(ctx, conversation_id);
          const c = d.conversation;
          const lines = d.messages.slice(-30).map((m) => `${m.sentAt.slice(5, 16).replace("T", " ")} ${m.senderName ? `${m.senderName}（${SENDER_LABEL[m.senderRole]}）` : SENDER_LABEL[m.senderRole]}：${clip(m.translation ?? m.text ?? `[${m.type}]`, 200)}`);
          return {
            result: { buyer: c.buyerName, shop: c.shop.name, state: HANDLING_LABEL[c.handlingState], handler: c.claimedBy?.name ?? null, stage: d.segment ? STAGE_LABEL[d.segment.stage] : null, link: `/wb/${c.id}`, messages: lines },
            note: `${c.buyerName} · ${lines.length} 条消息`,
          };
        },
      }),
    );
  if (ctx.can("orders.view"))
    tools.push(
      defineTool({
        name: "find_orders",
        description: "查订单：给 order_id 看一张订单的详情（商品、物流、售后、工单、发票）；否则按订单号或买家名 q、状态 status 列出最近的订单（最多 10 张）",
        tier: "read",
        input: { order_id: z.string().uuid().optional().describe("订单编号（地址里的 order=…），给了就看这一张的详情"), q: z.string().max(100).optional().describe("订单号或买家名"), status: z.enum(STATUS_GROUPS).optional().describe(`订单状态：${STATUS_GROUPS.map((g) => `${g}=${STATUS_GROUP_LABEL[g]}`).join("，")}`) },
        max: 3,
        run: async ({ order_id, q, status }) => {
          if (order_id) {
            const d = await orderDetail(ctx, order_id);
            const o = d.order;
            return {
              result: {
                orderNo: o.externalOrderId,
                shop: o.shop.name,
                buyer: o.buyerName,
                status: STATUS_GROUP_LABEL[o.statusGroup],
                total: `${o.total} ${o.currency}`,
                items: o.items.map((i) => `${i.name} ×${i.qty}`),
                createdAt: o.createdAt,
                tracking: o.tracking ? { carrier: o.tracking.carrier, no: o.tracking.trackingNo, events: o.trackingEvents.length ? o.trackingEvents.slice(0, 3) : "平台还没有返回物流轨迹" } : "还没有物流单号",
                afterSales: d.afterSales.map((a) => ({ kind: AFTER_SALE_LABEL[a.kind] ?? a.kind, platformStatus: a.platformStatus })),
                tickets: d.tickets.map((t) => ({ number: t.number, status: TICKET_STATUS_LABEL[t.status as keyof typeof TICKET_STATUS_LABEL] ?? t.status })),
                invoices: d.invoices.length,
                link: `/orders?order=${o.id}`,
              },
              note: `订单 ${o.externalOrderId}`,
            };
          }
          const r = await listOrders(ctx, { q: q || undefined, statusGroup: status, limit: 10, format: "json" });
          if (r instanceof Response) throw new Error("订单列表返回了文件");
          return {
            result: {
              // 能看到的店铺里的订单总数（与筛选无关），回答「一共有几张」用它，不要数下面的列表
              counts: { 待发货: r.stats.toShip, 今天要发: r.stats.toShipDueToday, 运输中: r.stats.shipped, 今天新单: r.stats.newToday },
              orders: r.items.map((o) => ({ id: o.id, orderNo: o.externalOrderId, shop: o.shop.name, buyer: o.buyerName, status: STATUS_GROUP_LABEL[o.statusGroup], total: `${o.total} ${o.currency}`, createdAt: o.createdAt, link: `/orders?order=${o.id}` })),
              more: r.nextCursor ? "还有更多订单没列出：列表按平台最近更新时间从新到旧，只给了前 10 张，不是按下单时间排的；问最早、最晚下单时要说明只比较了这几张" : null,
            },
            note: `${r.items.length} 张订单`,
          };
        },
      }),
    );
  tools.push(
      defineTool({
        name: "search_knowledge",
        description: "按关键词查本商户已发布的知识库问答（问法与标准回复），最多 8 条",
        tier: "read",
        input: { q: z.string().min(1).max(100).describe("关键词，如「退款」「尺码」") },
        max: 3,
        run: async ({ q }) => {
          const r = await listQa(ctx, { q, status: "published", limit: 8 });
          return {
            result: r.items.map((x) => ({ questions: x.questions.slice(0, 3), answer: clip(x.answer, 300), products: x.products.map((p) => p.name), link: `/knowledge?tab=qa&qa=${x.id}` })),
            note: `${r.items.length} 条问答`,
          };
        },
      }),
    );
  if (ctx.can("dashboard.view"))
    tools.push(
      defineTool({
        name: "ask_voc",
        description: "用一句中文问买家之声的统计（问题率、退款意图、功能抱怨、需求、竞品、原话等）。数由程序算，已经只算提问人能看到的店铺，问题里不要再写店铺范围或「我负责的」。每次会用掉一次买家之声的提问次数",
        tier: "read",
        input: { question: z.string().min(2).max(200).describe("一句中文问题，如「近 4 周抱怨最多的功能」") },
        max: 2,
        run: async ({ question }) => {
          const context = Object.fromEntries(VOC_CONTEXT_KEYS.filter((k) => page.params[k]).map((k) => [k, k === "weeks" ? Number(page.params[k]) : page.params[k]]));
          const a = await askVoc(ctx, { question, context });
          return {
            result: {
              status: VOC_STATUS_LABEL[a.status],
              sentence: a.sentence,
              table: a.table ? { columns: a.table.columns, rows: a.table.rows.slice(0, 10) } : null,
              quotes: a.quotes.slice(0, 5).map((x) => clip(x.text, 160)),
              dropped: a.dropped,
              link: a.links.explore,
            },
            note: a.status === "ok" ? clip(a.sentence, 40) : a.status === "failed" ? "没查出来" : a.status === "empty" ? "没有数据" : "这个问题查不了",
          };
        },
      }),
    );
  tools.push(
    defineTool({
      name: "read_data",
      description: `读 Shopilot 里提问人在页面上能看到的数据：从下面的目录里选一项（item），按那一项写的参数给 params。读到的和他打开对应页面看到的一样，按他的角色和负责店铺算；只读。\n${catalogText(ctx)}`,
      tier: "read",
      input: {
        item: z.enum([...DATA_ITEMS.keys()] as [string, ...string[]]).describe("数据项的名字，从目录里选"),
        params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("这一项的参数，名字和取值按目录里写的；没有参数就不传"),
      },
      max: 4,
      run: async ({ item, params }) => {
        const r = await readData(ctx, item, Object.fromEntries(Object.entries(params ?? {}).map(([k, v]) => [k, String(v)])));
        if (!r.ok) throw new ToolRefusal(r.text, r.note);
        return { result: r.result, note: r.note };
      },
    }),
  );
  tools.push(...actionTools(ctx, onProposal));
  return tools;
}

/** 工具照常执行了、但结果是一句给模型的说明（没权限、参数不对、没找到）：原样交给模型，步骤记成没成功 */
export class ToolRefusal extends Error {
  constructor(
    message: string,
    readonly note: string,
  ) {
    super(message);
  }
}

/** 每类页面优先用的专用工具（写进位置行）；search 每页都算。不在表里的页面是订单与会话两样 */
const PAGE_TOOLS: Array<[RegExp, string[]]> = [
  [/^\/wb(\/|$|\?)/, ["read_conversation", "find_orders", "search_knowledge"]],
  [/^\/(orders|tickets)(\/|$|\?)/, ["find_orders", "read_conversation"]],
  [/^\/quality(\/|$|\?)/, ["read_conversation", "find_orders"]],
  [/^\/(voc|dashboard|today)(\/|$|\?)/, ["ask_voc", "find_orders"]],
  [/^\/(knowledge|reception)(\/|$|\?)/, ["search_knowledge"]],
];
const OTHER_PAGE_TOOLS = ["find_orders", "read_conversation"];

/**
 * 当前页面优先用的工具：成员有权限的工具里，通用的 search 加上和这类页面相关的。只用来写位置行；
 * 交给模型的工具清单是成员有权限的全部工具，同一角色在哪个页面都逐字相同（在任何页面都能查任何他看得到的数据，也不因换页丢前缀缓存）
 */
export function toolsForPage(all: AgentTool[], path: string): AgentTool[] {
  const want = new Set(["search", ...(PAGE_TOOLS.find(([re]) => re.test(path))?.[1] ?? OTHER_PAGE_TOOLS)]);
  return all.filter((t) => want.has(t.name));
}

/** 工具在模型请求里的样子：参数结构按 zod 转成 JSON Schema */
export const toolSpecs = (tools: AgentTool[]) => tools.map((t) => ({ name: t.name, description: t.description, parameters: z.toJSONSchema(z.object(t.input)) as Record<string, unknown> }));

/** 按 zod 结构校验参数再执行；参数不对时交给模型的是一句说明 */
export async function runTool(t: AgentTool, rawArgs: string) {
  let args: unknown;
  try {
    args = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return { ok: false as const, text: "参数不是合法的 JSON", note: "参数不对", links: [] };
  }
  const parsed = z.object(t.input).safeParse(args);
  if (!parsed.success) return { ok: false as const, text: `参数不对：${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("；")}`, note: "参数不对", links: [] };
  try {
    const out = await t.run(parsed.data);
    return { ok: true as const, text: toolText(out.result, t.name === "read_data" ? ASSISTANT_LIMIT.dataResultChars : undefined), note: out.note, links: linksIn(out.result) };
  } catch (err) {
    if (err instanceof ProposalRefusal) return { ok: false as const, text: err.message, note: "没准备成", links: [] };
    if (err instanceof ToolRefusal) return { ok: false as const, text: err.message, note: err.note, links: [] };
    const msg = err instanceof Error ? err.message : String(err);
    const notFound = /not.found|没有这个|不存在/i.test(msg) || (err as { status?: number }).status === 404;
    return { ok: false as const, text: notFound ? "没找到，或者你看不到这条" : `出错：${clip(msg, 120)}`, note: notFound ? "没找到" : "出错", links: [] };
  }
}
