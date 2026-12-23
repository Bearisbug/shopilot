// 按档位逐项核对：每个模块每升一档，多出来的接口正好是哪些；最低档能调哪些写接口；最高档仍调不了哪些；看得到的店不随档位变。
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/server/db/client";
import { defaultLevels, levelsOf, MODULES, overridesOf, permissionsFor, type Levels } from "@/lib/permissions";
import { call, loadRoute, routeFiles, seedPerm, type Person, type PermSeed } from "./perm-test-seed";

vi.mock("@/server/auth/auth", async () => (await import("./perm-test-seed")).fakeAuth);
vi.mock("@/server/jobs/boss", async (o) => ({ ...(await o<object>()), enqueue: vi.fn(async () => null) }));

const PARAMS: Record<string, string> = { platform: "shopee", stage: "presale", lang: "ms", page: "week", month: "2026-01", scene: "none", token: "x".repeat(20) };
/** 不带正文也会真的动手的，不逐个请求 */
const SKIP = new Set(["DELETE assistant/chats", "POST me/sessions/revoke", "POST merchant/deletion/cancel"]);
const lowest = Object.fromEntries(MODULES.map((m) => [m.id, 1])) as Levels;
const highest = Object.fromEntries(MODULES.map((m) => [m.id, m.levels.length])) as Levels;

describe("档位的算法", () => {
  it("每一档的权限点只增不减，最高档也拿不到只归管理员的", () => {
    const top = permissionsFor("agent", false, { role: "agent", levels: highest });
    expect(top).toEqual(permissionsFor("lead", false, { role: "lead", levels: highest }));
    for (const p of ["wb.allShops", "assessment.manage", "voc.manage", "reception.manage", "shops.manage", "team.manage", "billing.manage", "billing.owner", "settings.manage", "settings.owner"] as const) expect(top).not.toContain(p);
    for (const m of MODULES) {
      let last: string[] = [];
      for (let n = 1; n <= m.levels.length; n++) {
        const now = permissionsFor("agent", false, { role: "agent", levels: { ...lowest, [m.id]: n } });
        expect(now, `${m.id} ${n}`).toEqual(expect.arrayContaining(last));
        last = now;
      }
    }
  });

  it("只存和默认不同的；角色变了旧调整不生效；管理员不受调整影响；越界的档位不认", () => {
    expect(overridesOf("agent", defaultLevels("agent"))).toBeNull();
    const o = overridesOf("agent", { ...defaultLevels("agent"), wb: 2 });
    expect(o).toEqual({ role: "agent", levels: { wb: 2 } });
    expect(levelsOf("lead", o)).toEqual(defaultLevels("lead"));
    expect(levelsOf("admin", { role: "admin", levels: { wb: 1 } })).toEqual(highest);
    expect(levelsOf("agent", { role: "agent", levels: { wb: 9, kb: 0, orders: 1.5 } })).toEqual(defaultLevels("agent"));
  });
});

describe.skipIf(!process.env.DATABASE_URL)("档位对接口的限制（需要数据库）", () => {
  let s: PermSeed;
  let who: Person;
  let other: Person;
  const setLevels = (p: Person, levels: Partial<Levels>, role: "lead" | "agent" = "agent") => db().update(schema.membership).set({ role, levelOverrides: { role, levels } }).where(eq(schema.membership.id, p.membershipId));

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    s = await seedPerm("档位");
    who = await s.addMember("甲", "agent", ["my1"]);
    other = await s.addMember("乙", "agent", ["my1"]);
    for (const shop of ["my1", "my2", "vn"] as const) {
      for (const state of ["bot", "awaiting_human", "closed"] as const) await s.addConversation(shop, state);
      await s.addConversation(shop, "human", s.owner);
      await s.addOrder(shop);
      await s.addTicket(shop, null);
    }
  });
  afterAll(async () => {
    await s.cleanup();
    await pool().end();
  });

  /** 现在被拒绝的接口 */
  async function denied(): Promise<Set<string>> {
    const out = new Set<string>();
    for (const route of routeFiles()) {
      const mod = await loadRoute(route);
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        const key = `${method} ${route}`;
        if (mod[method]?.spec?.auth !== "member" || SKIP.has(key)) continue;
        const params = Object.fromEntries([...route.matchAll(/\[(\w+)\]/g)].map(([, k]) => [k, PARAMS[k] ?? randomUUID()]));
        if ((await call(who, method, route, { params })).status === 403) out.add(key);
      }
    }
    return out;
  }

  it("每升一档多出来的接口、最低档能写的、最高档仍不能调的", async () => {
    const lines: string[] = [];
    await setLevels(who, lowest);
    const floor = await denied();
    const writes: string[] = [];
    for (const route of routeFiles()) {
      const mod = await loadRoute(route);
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) if (mod[method]?.spec?.auth === "member" && !floor.has(`${method} ${route}`)) writes.push(`${method} ${route}`);
    }
    lines.push("全部最低档时能写的", ...writes);
    for (const m of MODULES) {
      let before = floor;
      for (let n = 2; n <= m.levels.length; n++) {
        await setLevels(who, { ...lowest, [m.id]: n });
        const now = await denied();
        expect([...now].filter((k) => !before.has(k)), `${m.name} 升到第 ${n} 档不该少掉接口`).toEqual([]);
        lines.push("", `${m.name}：${m.levels[n - 2].name} → ${m.levels[n - 1].name}`, ...[...before].filter((k) => !now.has(k)));
        before = now;
      }
    }
    await setLevels(who, highest);
    lines.push("", "全部最高档仍不能调的（只归管理员、所有者）", ...(await denied()));
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot("./access-levels.txt");
  }, 600_000);

  it("档位再高也只看得到负责的店；每次请求都读库，改了立即生效", async () => {
    const seen = async () => {
      const get = async (route: string, query = "") => (await call(who, "GET", route, { query })).body;
      const names = new Set<string>();
      for (const view of ["queue", "ai", "mine", "team", "done"]) for (const c of (await get("conversations", `view=${view}`)).items ?? []) names.add(c.buyerName.split(":")[0]);
      for (const r of ["tickets", "orders"]) for (const x of (await get(r)).items ?? []) names.add(x.buyerName.split(":")[0]);
      return [...names];
    };
    await setLevels(who, highest);
    expect(await seen()).toEqual(["my1"]);
    const settings = (await call(who, "GET", "reception")).body;
    expect(Object.keys(settings)).toEqual(["shops"]);
    expect(settings.shops.map((x: { shopId: string }) => x.shopId)).toEqual([s.shops.my1]);
    const list = await call(who, "GET", "shops");
    expect(JSON.stringify(list.body)).not.toMatch(new RegExp([s.shops.my2, s.shops.vn, "app-", "secret"].join("|")));
    expect((await call(who, "GET", "shops/[id]", { params: { id: s.shops.my1 } })).body.appKey).toBeNull();
    expect((await call(who, "GET", "shops/[id]", { params: { id: s.shops.my2 } })).status).toBe(404);

    await setLevels(who, { ...highest, reception: 1, shops: 1 });
    expect((await call(who, "GET", "reception")).status).toBe(403);
    expect((await call(who, "GET", "shops")).status).toBe(403);
  });

  it("接待模式：要有「能改接待模式」，而且只能改负责的店", async () => {
    const put = (shop: string) => call(who, "PUT", "reception/modes", { body: { shops: [{ shopId: shop, modeInHours: "assist", modeOffHours: "assist", readNonText: false }] } });
    await setLevels(who, { reception: 2 });
    expect((await put(s.shops.my1)).status).toBe(403);
    await setLevels(who, { reception: 3 });
    expect((await put(s.shops.my1)).status).toBe(200);
    expect((await put(s.shops.my2)).status).toBe(404);
    expect((await call(who, "PUT", "reception/hours", { body: {} })).status).toBe(403);
    expect((await call(who, "PUT", "reception/prompts", { body: {} })).status).toBe(403);
  });

  it("续期：不能接新店，只能续负责的店，已断开的店要管理员重新接", async () => {
    const auth = (body: object) => call(who, "POST", "platform-apps/[platform]/auth-url", { params: { platform: "shopee" }, body });
    await setLevels(who, { shops: 1 });
    expect((await auth({ shopId: s.shops.my1 })).status).toBe(403);
    await setLevels(who, { shops: 2 });
    expect((await auth({})).status).toBe(403);
    expect((await auth({ shopId: s.shops.my2 })).status).toBe(404);
    expect((await auth({ shopId: s.shops.my1 })).status).toBe(200);
    await db().update(schema.shop).set({ status: "disconnected" }).where(eq(schema.shop.id, s.shops.my1));
    expect((await auth({ shopId: s.shops.my1 })).body.code).toBe("shop_disconnected");
    await db().update(schema.shop).set({ status: "connected" }).where(eq(schema.shop.id, s.shops.my1));
  });

  it("用量：看得到用量，看不到账单、付款方式、开票资料和提醒接收人", async () => {
    await db().update(schema.merchant).set({ invoiceInfo: { title: "测试公司" } as never }).where(eq(schema.merchant.id, s.merchantId));
    await setLevels(who, { usage: 2 });
    const { status, body } = await call(who, "GET", "billing");
    expect(status).toBe(200);
    expect({ statements: body.statements, pay: body.paymentMethod, info: body.invoiceInfo, to: body.alerts.recipients }).toEqual({ statements: [], pay: null, info: null, to: [] });
    expect((await call(who, "PUT", "billing/alerts", { body: {} })).status).toBe(403);
  });

  it("同事处理中的会话：没有「看全部并改派」看不到也动不了，有了才行", async () => {
    const c = await s.addConversation("my1", "human", other);
    const params = { id: c.id };
    const act = async () => [
      (await call(who, "GET", "conversations/[id]", { params })).status,
      (await call(who, "POST", "conversations/[id]/assign", { params, body: { toMembershipId: who.membershipId, version: c.version } })).status,
      (await call(who, "POST", "conversations/[id]/close", { params, body: { version: c.version } })).status,
    ];
    for (const role of ["agent", "lead"] as const) {
      await setLevels(who, { wb: 1 }, role);
      const got = await act();
      expect(got.every((x) => x === 403 || x === 404), `${role} ${got}`).toBe(true);
    }
    expect((await db().select().from(schema.conversation).where(eq(schema.conversation.id, c.id)))[0]).toMatchObject({ claimedBy: other.membershipId, handlingState: "human" });
    await setLevels(who, { wb: 2 });
    expect((await call(who, "GET", "conversations/[id]", { params })).status).toBe(200);
  });

  it("别人的工单：没有「管全部工单」看不到也改不了，有了才行", async () => {
    const t = await s.addTicket("my1", other);
    const params = { id: t.id };
    const act = async () => [
      (await call(who, "GET", "tickets/[id]", { params })).status,
      (await call(who, "POST", "tickets/[id]/status", { params, body: { version: t.version, status: "in_progress" } })).status,
      (await call(who, "POST", "tickets/[id]/notes", { params, body: { text: "x" } })).status,
      (await call(who, "POST", "tickets/[id]/assign", { params, body: { assigneeId: who.membershipId } })).status,
      (await call(who, "PATCH", "tickets/[id]/due", { params, body: { dueAt: new Date(Date.now() + 86400_000).toISOString() } })).status,
      (await call(who, "POST", "tickets/[id]/void", { params, body: { reason: "x" } })).status,
    ];
    await setLevels(who, { tickets: 1 }, "lead");
    const got = await act();
    expect(got.every((x) => x === 403 || x === 404), String(got)).toBe(true);
    expect((await db().select().from(schema.ticket).where(eq(schema.ticket.id, t.id)))[0]).toMatchObject({ assigneeId: other.membershipId, status: "open", version: t.version });
    await setLevels(who, { tickets: 2 });
    expect((await call(who, "GET", "tickets/[id]", { params })).status).toBe(200);
  });

  it("订单只能查：看得到，但取消和售后处理都不给", async () => {
    const [o] = await db().select().from(schema.order).where(and(eq(schema.order.merchantId, s.merchantId), eq(schema.order.shopId, s.shops.my1)));
    await setLevels(who, { orders: 1 });
    const d = await call(who, "GET", "orders/[id]", { params: { id: o.id } });
    expect(d.status).toBe(200);
    expect(d.body.cancel.allowed).toBe(false);
    for (const [method, route] of [["POST", "orders/[id]/cancel"], ["POST", "orders/sync"], ["POST", "invoices"], ["POST", "invoices/extract"], ["POST", "after-sales/[id]/return-decision"], ["POST", "after-sales/[id]/cancellation-decision"]]) {
      expect((await call(who, method, route, { params: { id: o.id } })).status, route).toBe(403);
    }
  });

  it("快捷回复：全商户的只有管理员能加，全组的要能看全部会话", async () => {
    const add = async (scope: string) => (await call(who, "POST", "quick-replies", { body: { title: "问候", text: "你好", stage: "presale", scope } })).status;
    await setLevels(who, { wb: 1 }, "lead");
    expect([await add("team"), await add("merchant")]).toEqual([403, 403]);
    await setLevels(who, highest);
    expect(await add("merchant")).toBe(403);
  });

  it("买家之声里只归管理员的几件事，最高档的人也做不了", async () => {
    await setLevels(who, highest);
    for (const [method, route, body] of [
      ["PUT", "voc/teams", { categoryId: randomUUID(), team: "ops" }],
      ["PUT", "voc/team-contacts", { items: [{ team: "ops", name: "x", note: null }] }],
      ["POST", "voc/brief/regenerate", { week: "2026-01-05" }],
    ] as const) {
      expect((await call(who, method, route, { body })).status, route).toBe(403);
    }
  });
});

