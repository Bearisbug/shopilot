// 负责范围、主负责人与成员权限（REQ-TEAM-002、003、007）：上线迁移前后看到的店不变，改动受限并留记录，工单按主负责人走。
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { defaultLevels, levelsOf, type Levels } from "@/lib/permissions";
import { call, loadRoute, migrateMembers, seedPerm, USER_HEADER, type Person, type PermSeed } from "@/server/auth/perm-test-seed";
import { sha256 } from "@/server/core/crypto";
import { db, pool, schema } from "@/server/db/client";
import { createTicket } from "@/server/tickets/engine";
import { joinShopToScopes, warnHeadAfterReconnect } from "./scope";

vi.mock("@/server/auth/auth", async () => (await import("@/server/auth/perm-test-seed")).fakeAuth);
vi.mock("@/server/jobs/boss", async (o) => ({ ...(await o<object>()), enqueue: vi.fn(async () => null) }));

describe.skipIf(!process.env.DATABASE_URL)("负责范围与主负责人（需要数据库）", () => {
  let s: PermSeed;
  const seeds: PermSeed[] = [];
  beforeAll(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  beforeEach(async () => {
    s = await seedPerm("负责范围");
    seeds.push(s);
  });
  afterAll(async () => {
    for (const x of seeds) await x.cleanup();
    await pool().end();
  });

  const shopsOf = async (p: Person) => ((await call(p, "GET", "me")).body.active.shops as Array<{ name: string }>).map((x) => x.name).sort();
  const cellsOf = async (p: Person) => (await db().select().from(schema.membershipScope).where(eq(schema.membershipScope.membershipId, p.membershipId))).map((c) => `${c.market}:${c.platform}`).sort();
  const heads = async () => Object.fromEntries((await db().select().from(schema.marketHead).where(eq(schema.marketHead.merchantId, s.merchantId))).map((h) => [`${h.market}:${h.platform}`, h.membershipId]));
  const row = async (p: Person) => (await db().select().from(schema.membership).where(eq(schema.membership.id, p.membershipId)))[0];
  const edit = (p: Person, body: object, by = s.owner) => call(by, "PATCH", "members/[id]", { params: { id: p.membershipId }, body });
  const setHead = (cell: string, membershipId: string | null, by = s.owner) => call(by, "PUT", "market-heads", { body: { cell, membershipId } });
  const audits = async () => (await db().select().from(schema.auditLog).where(and(eq(schema.auditLog.merchantId, s.merchantId), eq(schema.auditLog.module, "team"))).orderBy(asc(schema.auditLog.createdAt), asc(schema.auditLog.id))).map((a) => a.action);
  const ticketTo = async (shop: "my1" | "my2" | "th" | "vn") => (await createTicket(db(), { merchantId: s.merchantId, type: "logistics", origin: "manual", dedupeKey: randomUUID(), shopId: s.shops[shop], platform: "shopee" })).ticket!.assigneeId;
  const scope = (cells: string[], plus: string[] = [], minus: string[] = []) => ({ scope: { cells, plus, minus } });

  it("迁移：每个人看到的店和迁移前一样；整格负责的勾上，部分负责的不勾；老组长知识库保持能改共用内容", async () => {
    const people = {
      整格: await s.addMember("整格", "lead", ["my1", "my2"]),
      半格: await s.addMember("半格", "lead", ["my1", "th"]),
      员工: await s.addMember("员工", "agent", ["my2", "vn"]),
      没有店: await s.addMember("没有店", "agent"),
    };
    const gone = await s.addShop("shopee", "MY", "已断开");
    await db().update(schema.shop).set({ status: "disconnected" }).where(eq(schema.shop.id, gone));
    await db().insert(schema.membershipShop).values({ membershipId: people.员工.membershipId, shopId: gone });
    const list = () => db().select().from(schema.membershipShop).where(inArray(schema.membershipShop.membershipId, Object.values(people).map((p) => p.membershipId))).orderBy(asc(schema.membershipShop.membershipId), asc(schema.membershipShop.shopId));
    const stored = await list();
    const before = Object.fromEntries(await Promise.all(Object.entries(people).map(async ([k, p]) => [k, await shopsOf(p)])));
    const [inv] = await db().insert(schema.invitation).values({ merchantId: s.merchantId, email: `${randomUUID()}@test.invalid`, role: "lead", shopIds: [s.shops.my1, s.shops.my2, s.shops.th], tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 86400_000), invitedBy: s.owner.membershipId }).returning();

    await migrateMembers(s.merchantId);
    await migrateMembers(s.merchantId);

    expect(before).toEqual({ 整格: ["my1", "my2"], 半格: ["my1", "th"], 员工: ["my2", "vn"], 没有店: [] });
    expect(Object.fromEntries(await Promise.all(Object.entries(people).map(async ([k, p]) => [k, await shopsOf(p)])))).toEqual(before);
    expect(await list()).toEqual(stored);
    expect(await Promise.all(Object.values(people).map(cellsOf))).toEqual([["MY:shopee"], ["TH:tiktok"], ["VN:shopee"], []]);
    expect((await db().select().from(schema.invitation).where(eq(schema.invitation.id, inv.id)))[0].cells.sort()).toEqual(["MY:shopee", "TH:tiktok"]);
    const old = await row(people.整格);
    expect(levelsOf(old.role, old.levelOverrides)).toEqual({ ...defaultLevels("lead"), kb: 3 });
    expect(old.legacyLead).toBe(true);
    const staff = await row(people.员工);
    expect([staff.levelOverrides, staff.legacyLead]).toEqual([null, false]);
    const fresh = await row(await s.addMember("迁移后的组长", "lead"));
    expect(levelsOf(fresh.role, fresh.levelOverrides).kb).toBe(2);
  });

  it("迁移预填主负责人：整格都落在同一位最早的组长时填他；去向不同、有店没组长、组长停用时留空", async () => {
    const a = await s.addMember("先来", "lead", ["my1", "my2", "th"]);
    await s.addMember("后来", "lead", ["my1", "my2", "th", "vn"]);
    const off = await s.addMember("停用的", "lead", ["vn"]);
    await db().update(schema.membership).set({ status: "disabled" }).where(eq(schema.membership.id, off.membershipId));
    await migrateMembers(s.merchantId);
    const h = await heads();
    expect(h["MY:shopee"]).toBe(a.membershipId);
    expect(h["TH:tiktok"]).toBe(a.membershipId);
    expect(h["VN:shopee"]).not.toBe(off.membershipId);

    const t = await seedPerm("去向不同");
    seeds.push(t);
    await t.addMember("只管一家", "lead", ["my1"]);
    await t.addMember("管两家", "lead", ["my1", "my2"]);
    await migrateMembers(t.merchantId);
    expect(await db().select().from(schema.marketHead).where(eq(schema.marketHead.merchantId, t.merchantId))).toEqual([]);
  });

  it("只有管理员能改成员和主负责人；自己和所有者都改不了", async () => {
    const admin = await s.addMember("管理员", "admin");
    const lead = await s.addMember("组长", "lead", ["my1", "my2"]);
    const agent = await s.addMember("员工", "agent", ["my1"]);
    const top = Object.fromEntries(Object.keys(defaultLevels("admin")).map((k) => [k, defaultLevels("admin")[k as keyof Levels]])) as Levels;
    await db().update(schema.membership).set({ levelOverrides: { role: "lead", levels: top } }).where(eq(schema.membership.id, lead.membershipId));
    for (const by of [lead, agent]) {
      expect((await edit(agent, { role: "lead" }, by)).status).toBe(403);
      expect((await edit(by, { levels: top }, by)).status).toBe(403);
      expect((await setHead("MY:shopee", lead.membershipId, by)).status).toBe(403);
      expect((await call(by, "GET", "members")).status).toBe(403);
      expect((await call(by, "POST", "invitations", { body: { emails: ["a@test.invalid"], role: "agent" } })).status).toBe(403);
      for (const act of ["disable", "enable", "reset-password"]) expect((await call(by, "POST", `members/[id]/${act}`, { params: { id: agent.membershipId } })).status).toBe(403);
    }
    expect((await edit(admin, { role: "agent" }, admin)).body.code).toBe("self");
    expect((await edit(s.owner, { role: "agent" }, admin)).body.code).toBe("owner_locked");
    const other = await seedPerm("别的商户");
    seeds.push(other);
    const stranger = await other.addMember("别家员工", "agent");
    expect((await edit(stranger, { role: "admin" })).status).toBe(404);
    expect((await edit(agent, scope([], [other.shops.my1]))).status).toBe(422);
    expect((await setHead("MY:shopee", other.owner.membershipId)).body.code).toBe("head_not_eligible");
    expect(await row(agent)).toMatchObject({ role: "agent", levelOverrides: null });
    expect(await audits()).not.toContain("member_role_changed");
  });

  it("改档位和范围：立即生效并留记录；换角色后按新角色的默认；没变化不记", async () => {
    const p = await s.addMember("员工", "agent");
    const levels = { ...defaultLevels("agent"), wb: 2, orders: 1 };
    expect((await edit(p, { levels, ...scope(["MY:shopee"], [s.shops.th], [s.shops.my2]) })).status).toBe(200);
    expect(await shopsOf(p)).toEqual(["my1", "th"]);
    const perms = async () => (await call(p, "GET", "me")).body.active.permissions as string[];
    expect(await perms()).toContain("wb.team");
    expect(await perms()).not.toContain("orders.use");
    expect((await audits()).filter((a) => a.startsWith("member_"))).toEqual(["member_levels_changed", "member_shops_changed"]);

    await edit(p, { levels, ...scope(["MY:shopee"], [s.shops.th], [s.shops.my2]) });
    expect((await audits()).filter((a) => a.startsWith("member_"))).toHaveLength(2);
    await edit(p, { role: "lead" });
    expect((await row(p)).levelOverrides).toBeNull();
    expect(await perms()).toContain("orders.use");
    expect(await shopsOf(p)).toEqual(["my1", "th"]);
    await edit(p, { role: "admin" });
    expect((await call(p, "GET", "me")).body.active.shops).toHaveLength(4);
    await edit(p, { role: "agent" });
    expect(await shopsOf(p)).toEqual(["my1", "th"]);
  });

  it("没有店的格子不能勾；原来勾着、后来店都断开的可以留着", async () => {
    const p = await s.addMember("员工", "agent");
    expect((await edit(p, scope(["SG:shopee"]))).body.code).toBe("empty_cell");
    await edit(p, scope(["VN:shopee"]));
    await db().update(schema.shop).set({ status: "disconnected" }).where(eq(schema.shop.id, s.shops.vn));
    expect((await edit(p, scope(["VN:shopee", "MY:shopee"]))).status).toBe(200);
    const q = await s.addMember("另一位", "agent");
    expect((await edit(q, scope(["VN:shopee"]))).body.code).toBe("empty_cell");
  });

  it("新接的店：勾了这一格的人和邀请自动带上，逐家选的不带；某格第一次接店只提醒管理员一次", async () => {
    const whole = await s.addMember("整格", "agent");
    const some = await s.addMember("逐家", "agent", ["my1"]);
    await edit(whole, scope(["MY:shopee"], [], [s.shops.my2]));
    const [inv] = await db().insert(schema.invitation).values({ merchantId: s.merchantId, email: `${randomUUID()}@test.invalid`, role: "agent", cells: ["MY:shopee"], shopIds: [s.shops.my1], tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 86400_000), invitedBy: s.owner.membershipId }).returning();
    const my3 = { id: await s.addShop("shopee", "MY", "my3"), name: "my3", market: "MY", platform: "shopee" as const };
    await db().transaction((tx) => joinShopToScopes(tx, s.merchantId, my3));
    expect(await shopsOf(whole)).toEqual(["my1", "my3"]);
    expect(await shopsOf(some)).toEqual(["my1"]);
    expect((await db().select().from(schema.invitation).where(eq(schema.invitation.id, inv.id)))[0].shopIds).toEqual([s.shops.my1, my3.id]);
    const told = () => db().select().from(schema.notification).where(and(eq(schema.notification.merchantId, s.merchantId), eq(schema.notification.event, "shop_scope_unassigned")));
    expect(await told()).toEqual([]);

    const sg = { id: await s.addShop("tiktok", "SG", "sg"), name: "sg", market: "SG", platform: "tiktok" as const };
    for (let i = 0; i < 2; i++) await db().transaction((tx) => joinShopToScopes(tx, s.merchantId, sg));
    expect((await told()).map((n) => n.membershipId)).toEqual([s.owner.membershipId]);
  });

  it("断开的店重新接回：主负责人不管这家店时提醒管理员，管着就不提醒", async () => {
    const lead = await s.addMember("组长", "lead", ["my1", "my2"]);
    await setHead("MY:shopee", lead.membershipId);
    const told = async () => (await db().select().from(schema.notification).where(and(eq(schema.notification.merchantId, s.merchantId), eq(schema.notification.event, "shop_scope_unassigned")))).map((n) => [n.membershipId, n.title]);
    await db().transaction((tx) => warnHeadAfterReconnect(tx, s.merchantId, { id: s.shops.my2, name: "my2", market: "MY", platform: "shopee" }));
    expect(await told()).toEqual([]);
    const back = await s.addShop("shopee", "MY", "接回的店");
    await db().transaction((tx) => warnHeadAfterReconnect(tx, s.merchantId, { id: back, name: "接回的店", market: "MY", platform: "shopee" }));
    expect(await told()).toEqual([[s.owner.membershipId, "马来西亚 Shopee 的主负责人要重新指定"]]);
  });

  it("主负责人：要负责整格并且能管全部工单，或是管理员；没设或不再符合时工单给所有者", async () => {
    const lead = await s.addMember("组长", "lead", ["my1", "my2"]);
    const half = await s.addMember("半格", "lead", ["my1"]);
    const agent = await s.addMember("员工", "agent", ["my1", "my2"]);
    const admin = await s.addMember("管理员", "admin");
    expect(await ticketTo("my1")).toBe(s.owner.membershipId);
    for (const p of [half, agent]) expect((await setHead("MY:shopee", p.membershipId)).body.code).toBe("head_not_eligible");
    expect((await setHead("MY:shopee", lead.membershipId)).status).toBe(200);
    expect(await ticketTo("my2")).toBe(lead.membershipId);
    expect(await ticketTo("th")).toBe(s.owner.membershipId);
    expect((await setHead("TH:tiktok", admin.membershipId)).status).toBe(200);
    expect(await ticketTo("th")).toBe(admin.membershipId);

    // 直接在库里收走一家店（旧版本的分店接口就是这样写的）：不再符合，暂由所有者接
    await db().delete(schema.membershipShop).where(and(eq(schema.membershipShop.membershipId, lead.membershipId), eq(schema.membershipShop.shopId, s.shops.my2)));
    expect(await ticketTo("my1")).toBe(s.owner.membershipId);
    await setHead("TH:tiktok", null);
    expect(await ticketTo("th")).toBe(s.owner.membershipId);
    expect((await audits()).filter((a) => a === "market_head_changed")).toHaveLength(3);
  });

  it("改完不再符合主负责人条件：交给指定的人，没指定就空着；指定的人不符合时整次不保存", async () => {
    const a = await s.addMember("甲", "lead", ["my1", "my2", "th"]);
    const b = await s.addMember("乙", "lead", ["my1", "my2"]);
    await setHead("MY:shopee", a.membershipId);
    await setHead("TH:tiktok", a.membershipId);
    const levels = { ...defaultLevels("lead"), tickets: 1 };
    expect((await edit(a, { levels, heirs: { "TH:tiktok": b.membershipId } })).body.code).toBe("head_not_eligible");
    expect((await row(a)).levelOverrides).toBeNull();
    expect((await edit(a, { levels, heirs: { "MY:shopee": b.membershipId } })).status).toBe(200);
    expect(await heads()).toEqual({ "MY:shopee": b.membershipId });
  });

  it("停用主负责人：未结工单给所有者，格子空出来；停用别人时工单给主负责人", async () => {
    const head = await s.addMember("主负责人", "lead", ["my1", "my2"]);
    const agent = await s.addMember("员工", "agent", ["my1"]);
    await setHead("MY:shopee", head.membershipId);
    const t = await s.addTicket("my1", agent);
    const assignee = async () => (await db().select().from(schema.ticket).where(eq(schema.ticket.id, t.id)))[0].assigneeId;
    expect((await call(s.owner, "POST", "members/[id]/disable", { params: { id: agent.membershipId } })).status).toBe(200);
    expect(await assignee()).toBe(head.membershipId);
    await call(s.owner, "POST", "members/[id]/disable", { params: { id: head.membershipId } });
    expect(await assignee()).toBe(s.owner.membershipId);
    expect(await heads()).toEqual({});
  });

  it("缩小范围后：手上没处理完的会话和工单仍能打开、处理完，新的不再进来", async () => {
    const p = await s.addMember("员工", "agent", ["my1", "th"]);
    const mine = await s.addConversation("th", "human", p);
    const done = await s.addConversation("th", "closed", p);
    const queued = await s.addConversation("th", "awaiting_human");
    const ticket = await s.addTicket("th", p);
    const closed = await s.addTicket("th", p, { status: "resolved" });
    await edit(p, scope([], [s.shops.my1]));
    const open = async (route: string, id: string) => (await call(p, "GET", route, { params: { id } })).status;
    expect(await open("conversations/[id]", mine.id)).toBe(200);
    expect(await open("conversations/[id]", queued.id)).toBe(404);
    expect(await open("conversations/[id]", done.id)).toBe(404);
    expect(await open("tickets/[id]", ticket.id)).toBe(200);
    expect(await open("tickets/[id]", closed.id)).toBe(404);
    expect((await call(p, "GET", "conversations", { query: "view=mine" })).body.items.map((x: { id: string }) => x.id)).toEqual([mine.id]);
    expect((await call(p, "GET", "conversations", { query: "view=queue" })).body.items).toEqual([]);
    expect((await call(p, "POST", "conversations/[id]/claim", { params: { id: queued.id }, body: { version: queued.version } })).status).toBe(404);

    expect((await call(p, "POST", "tickets/[id]/status", { params: { id: ticket.id }, body: { status: "in_progress", version: ticket.version } })).status).toBe(200);
    const now = (await db().select().from(schema.conversation).where(eq(schema.conversation.id, mine.id)))[0];
    expect((await call(p, "POST", "conversations/[id]/close", { params: { id: mine.id }, body: { version: now.version } })).status).toBe(200);
    expect(await open("conversations/[id]", mine.id)).toBe(404);
  });

  it("邀请：范围和档位跟着邀请走，接受后照样生效", async () => {
    const levels = { ...defaultLevels("agent"), tickets: 2 };
    const guest = await seedPerm("受邀人自己的商户");
    seeds.push(guest);
    const [u] = await db().select().from(schema.user).where(eq(schema.user.id, guest.owner.userId));
    const sent = await call(s.owner, "POST", "invitations", { body: { emails: [u.email], role: "agent", ...scope(["MY:shopee"], [s.shops.vn], [s.shops.my1]), levels } });
    expect(sent.status).toBe(201);
    const [inv] = await db().select().from(schema.invitation).where(eq(schema.invitation.merchantId, s.merchantId));
    expect(inv).toMatchObject({ cells: ["MY:shopee"], levelOverrides: { role: "agent", levels: { tickets: 2 } } });
    expect([...inv.shopIds].sort()).toEqual([s.shops.my2, s.shops.vn].sort());
    const token = "t".repeat(32);
    await db().update(schema.invitation).set({ tokenHash: sha256(token) }).where(eq(schema.invitation.id, inv.id));
    const accept = (await loadRoute("invitations/accept")).POST;
    const res = await accept(new Request("http://127.0.0.1/api/v1/invitations/accept", { method: "POST", headers: { [USER_HEADER]: guest.owner.userId }, body: JSON.stringify({ token }) }), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const id = (await res.json()).membership.id as string;
    const got = await row({ userId: u.id, membershipId: id });
    expect(levelsOf(got.role, got.levelOverrides)).toEqual(levels);
    expect(await cellsOf({ userId: u.id, membershipId: id })).toEqual(["MY:shopee"]);
    expect((await db().select().from(schema.membershipShop).where(eq(schema.membershipShop.membershipId, id))).map((x) => x.shopId).sort()).toEqual([s.shops.my2, s.shops.vn].sort());
  });

  it("旧版本还在跑的时候：只写店铺清单、不认识格子和档位，新版本照样按店铺清单算", async () => {
    const p = await s.addMember("员工", "agent");
    await edit(p, scope(["MY:shopee"]));
    await db().delete(schema.membershipShop).where(eq(schema.membershipShop.membershipId, p.membershipId));
    await db().insert(schema.membershipShop).values([s.shops.my1, s.shops.th].map((shopId) => ({ membershipId: p.membershipId, shopId })));
    expect(await shopsOf(p)).toEqual(["my1", "th"]);
    await db().update(schema.membership).set({ role: "lead" }).where(inArray(schema.membership.id, [p.membershipId]));
    const now = await row(p);
    expect(levelsOf(now.role, now.levelOverrides)).toEqual(defaultLevels("lead"));
  });
});
