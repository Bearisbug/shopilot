// 权限改造前后用同一份基线对照：四种身份请求每个接口是「可」还是「拒」（403），以及各自看得到哪些店的会话、工单、订单。
// 第一版是按角色判断权限时录下的。改成按人配置后重录，差别只有三处：考核目标收回给管理员、多了主负责人接口、
// 缩小范围后自己手上没处理完的会话仍看得到。以后有别的差别，先确认是有意改的再更新。
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { remindUnclaimed } from "@/server/conversations/jobs";
import { db, pool, schema } from "@/server/db/client";
import { createTicket } from "@/server/tickets/engine";
import { ticketScan } from "@/server/tickets/jobs";
import { call, loadRoute, migrateMembers, routeFiles, seedPerm, type Person, type PermSeed } from "./perm-test-seed";

vi.mock("@/server/auth/auth", async () => (await import("./perm-test-seed")).fakeAuth);
vi.mock("@/server/jobs/boss", async (o) => ({ ...(await o<object>()), enqueue: vi.fn(async () => null) }));

const PARAMS: Record<string, string> = { platform: "shopee", stage: "presale", lang: "ms", page: "week", month: "2026-01", scene: "none", token: "x".repeat(20) };
/** 不带正文也会真的动手的，另有专门用例，不在这里逐个请求 */
const SKIP = new Set(["DELETE assistant/chats", "POST me/sessions/revoke", "POST merchant/deletion/cancel"]);

describe.skipIf(!process.env.DATABASE_URL)("权限基线", () => {
  let s: PermSeed;
  let people: Record<"所有者" | "管理员" | "组长" | "员工", Person>;

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    s = await seedPerm("权限基线");
    const lead = await s.addMember("组长", "lead", ["my1", "th"]);
    const agent = await s.addMember("员工", "agent", ["my1", "th"]);
    people = { 所有者: s.owner, 管理员: await s.addMember("管理员", "admin"), 组长: lead, 员工: agent };
    await migrateMembers(s.merchantId);
    for (const shop of ["my1", "my2", "th", "vn"] as const) {
      await s.addConversation(shop, "bot");
      await s.addConversation(shop, "awaiting_human");
      await s.addConversation(shop, "human", null);
      await s.addConversation(shop, "human", lead);
      if (shop !== "vn" && shop !== "my2") await s.addConversation(shop, "human", agent);
      await s.addConversation(shop, "closed", lead);
      await s.addConversation(shop, "closed", agent);
      await s.addOrder(shop);
      await s.addTicket(shop, null);
      if (shop !== "vn" && shop !== "my2") await s.addTicket(shop, agent);
    }
  });
  afterAll(async () => {
    await s.cleanup();
    await pool().end();
  });

  it("接口与可见范围", async () => {
    const lines: string[] = [];
    const names = Object.keys(people) as Array<keyof typeof people>;
    for (const route of routeFiles()) {
      const mod = await loadRoute(route);
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        if (mod[method]?.spec?.auth !== "member" || SKIP.has(`${method} ${route}`)) continue;
        const params = Object.fromEntries([...route.matchAll(/\[(\w+)\]/g)].map(([, k]) => [k, PARAMS[k] ?? randomUUID()]));
        const marks: string[] = [];
        for (const n of names) marks.push(`${n}${(await call(people[n], method, route, { params })).status === 403 ? "拒" : "可"}`);
        lines.push(`${method} ${route} ${marks.join(" ")}`);
      }
    }
    lines.push("", "看得到的内容");
    for (const n of names) {
      const get = async (route: string, query = "") => (await call(people[n], "GET", route, { query })).body;
      const me = await get("me");
      lines.push(`${n} 店铺：${me.active.shops.map((x: { name: string }) => x.name).sort()}`);
      for (const view of ["queue", "ai", "mine", "team", "done"]) {
        const d = await get("conversations", `view=${view}`);
        lines.push(`${n} 会话 ${view}（${d.counts[view]}）：${d.items.map((x: { buyerName: string }) => x.buyerName).sort()}`);
      }
      lines.push(`${n} 工单：${(await get("tickets")).items.map((x: { buyerName: string }) => x.buyerName).sort()}`);
      lines.push(`${n} 订单：${(await get("orders")).items.map((x: { buyerName: string }) => x.buyerName).sort()}`);
      const today = await get("today");
      lines.push(`${n} 今日看板：${today.role}，${today.shops.map((x: { name: string; segments: number; waiting: number }) => `${x.name} 段${x.segments} 等${x.waiting}`).sort()}，指标 ${today.metrics.map((x: { key: string; value: number | null }) => `${x.key}=${x.value}`)}`);
      const dash = await call(people[n], "GET", "dashboard");
      lines.push(`${n} 看板：${dash.status === 403 ? "拒" : JSON.stringify(dash.body, (k, v) => (/At$|^at$|Id$|^id$|date|start|end|from|to$|days|label/i.test(k) ? undefined : v))}`);
    }
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot("./access-baseline.txt");
  }, 300_000);

  it("工单给谁、提醒谁", async () => {
    const r = await seedPerm("找人基线");
    try {
      const admin = await r.addMember("管理员", "admin");
      const first = await r.addMember("先来的组长", "lead", ["my1", "my2", "th"]);
      const second = await r.addMember("后来的组长", "lead", ["my1", "my2"]);
      const agent = await r.addMember("员工", "agent", ["my1", "my2", "th"]);
      await migrateMembers(r.merchantId);
      const nameOf = new Map([[r.owner, "所有者"], [admin, "管理员"], [first, "先来的组长"], [second, "后来的组长"], [agent, "员工"]].map(([p, n]) => [(p as Person).membershipId, n as string]));
      const old = new Date(Date.now() - 5 * 3600_000);
      const lines: string[] = [];
      for (const shop of ["my1", "my2", "th", "vn"] as const) {
        const { ticket } = await createTicket(db(), { merchantId: r.merchantId, type: "logistics", origin: "manual", dedupeKey: shop, shopId: r.shops[shop], platform: "shopee", dueAt: old });
        lines.push(`${shop} 新工单给：${nameOf.get(ticket!.assigneeId!)}`);
        const c = await r.addConversation(shop, "awaiting_human");
        await db().update(schema.message).set({ sentAt: old }).where(eq(schema.message.conversationId, c.id));
      }
      await ticketScan({ merchantId: r.merchantId });
      await remindUnclaimed();
      const sent = await db().select({ event: schema.notification.event, title: schema.notification.title, body: schema.notification.body, to: schema.notification.membershipId, link: schema.notification.link }).from(schema.notification).where(eq(schema.notification.merchantId, r.merchantId));
      const shopOf = new Map<string, string>();
      for (const [key, id] of Object.entries(r.shops)) {
        for (const t of await db().select({ id: schema.ticket.id }).from(schema.ticket).where(eq(schema.ticket.shopId, id))) shopOf.set(`/tickets/${t.id}`, key);
        for (const c of await db().select({ id: schema.conversation.id }).from(schema.conversation).where(eq(schema.conversation.shopId, id))) shopOf.set(`/wb/${c.id}`, key);
      }
      lines.push(...sent.map((n) => `${shopOf.get(n.link!)} ${n.event} 通知：${nameOf.get(n.to)}`).sort());
      await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot("./routing-baseline.txt");
    } finally {
      await r.cleanup();
    }
  }, 60_000);
});
