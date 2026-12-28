// 权限的连库测试共用的数据：一个商户，马来西亚 Shopee 两家、泰国 TikTok 一家、越南 Shopee 一家；每家店各种状态的会话、工单、订单与售后。
// 成员只写角色和负责店铺（迁移前的样子），个人权限与负责范围由各测试自己加。请求走真实的路由处理函数，只把登录会话换成请求头里的用户。
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { encrypt } from "@/server/core/crypto";
import { db, schema } from "@/server/db/client";
import type { RouteHandler } from "@/server/http/route";
import { provisionMerchant } from "@/server/merchants/provision";
import type { Role } from "@/lib/permissions";

export const USER_HEADER = "x-test-user";
/** vi.mock("@/server/auth/auth") 用：请求头写的用户就是登录的人。会话编号每次都新，不受每个会话的限流影响 */
export const fakeAuth = {
  auth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const id = headers.get(USER_HEADER);
        if (!id) return null;
        const [u] = await db().select().from(schema.user).where(eq(schema.user.id, id));
        const [m] = await db().select().from(schema.membership).where(eq(schema.membership.userId, id));
        return u && m ? { user: { ...u, twoFactorEnabled: false }, session: { id: `s-${randomUUID()}`, createdAt: new Date(), activeMerchantId: m.merchantId } } : null;
      },
    },
  }),
};

export type ShopKey = "my1" | "my2" | "th" | "vn";
export type Person = { userId: string; membershipId: string };

const API = path.resolve(import.meta.dirname, "../../app/api/v1");
export const routeFiles = () =>
  (readdirSync(API, { recursive: true }) as string[])
    .filter((f) => f.endsWith("route.ts"))
    .map((f) => f.replace(/\/route\.ts$/, ""))
    .sort();

export const loadRoute = async (route: string) => (await import(path.join(API, route, "route.ts"))) as Record<string, RouteHandler>;

/** 以某个人的身份请求一个接口，返回状态码与正文 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 各接口返回形状不同，断言按需取字段
export async function call(who: Person, method: string, route: string, opts: { params?: Record<string, string>; query?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
  const mod = await loadRoute(route);
  const url = `http://127.0.0.1/api/v1/${route.replace(/\[(\w+)\]/g, (_, k: string) => opts.params?.[k] ?? k)}${opts.query ? `?${opts.query}` : ""}`;
  const res = await mod[method](
    new Request(url, { method, headers: { [USER_HEADER]: who.userId }, ...(method === "GET" ? {} : { body: JSON.stringify(opts.body ?? {}) }) }),
    { params: Promise.resolve(opts.params ?? {}) },
  );
  const text = await res.text();
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
}

/** 对一个商户执行上线迁移里补数据的那几句（直接读迁移文件）。用同名临时视图把范围收在这个商户，不碰库里别的数据 */
export async function migrateMembers(merchantId: string) {
  const file = readFileSync(path.resolve(import.meta.dirname, "../../../drizzle/0044_perfect_mad_thinker.sql"), "utf8");
  const statements = file.split("--> statement-breakpoint").filter((q) => /^(UPDATE|INSERT)/m.test(q));
  const scoped = ["membership", "shop", "invitation"];
  await db().transaction(async (tx) => {
    for (const t of scoped) await tx.execute(sql.raw(`CREATE TEMP VIEW "${t}" AS SELECT * FROM public."${t}" WHERE merchant_id = '${merchantId}'`));
    for (const q of statements) await tx.execute(sql.raw(q));
    for (const t of scoped) await tx.execute(sql.raw(`DROP VIEW pg_temp."${t}"`));
  });
}

export async function seedPerm(label: string) {
  const userIds: string[] = [];
  const user = async (name: string) => {
    const id = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id, name, email: `${id}@test.invalid` });
    userIds.push(id);
    return id;
  };
  const ownerId = await user("所有者");
  const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: label, timezone: "Asia/Kuala_Lumpur", ownerUserId: ownerId }));
  const merchantId = merchant.id;
  const owner: Person = { userId: ownerId, membershipId: membership.id };

  const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
  const appOf = async (platform: "shopee" | "tiktok") =>
    (await db().insert(schema.platformApp).values({ merchantId, platform, appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://127.0.0.1:9", region: "sg", status: "verified" }).returning())[0].id;
  const apps = { shopee: await appOf("shopee"), tiktok: await appOf("tiktok") };
  const addShop = async (platform: "shopee" | "tiktok", market: string, name: string) =>
    (
      await db()
        .insert(schema.shop)
        .values({ merchantId, platformAppId: apps[platform], platform, externalShopId: `s-${randomUUID()}`, name, market, accessTokenEnc: encrypt("t"), capabilities: caps, connectedAt: new Date() })
        .returning()
    )[0].id;
  const shops: Record<ShopKey, string> = {
    my1: await addShop("shopee", "MY", "my1"),
    my2: await addShop("shopee", "MY", "my2"),
    th: await addShop("tiktok", "TH", "th"),
    vn: await addShop("shopee", "VN", "vn"),
  };

  let joined = Date.now() - 100 * 86400_000;
  const addMember = async (name: string, role: Role, keys: ShopKey[] = []): Promise<Person> => {
    const userId = await user(name);
    const [m] = await db()
      .insert(schema.membership)
      .values({ merchantId, userId, role, createdAt: new Date((joined += 86400_000)) })
      .returning();
    if (keys.length) await db().insert(schema.membershipShop).values(keys.map((k) => ({ membershipId: m.id, shopId: shops[k] })));
    return { userId, membershipId: m.id };
  };

  /** 一段会话：state 为 human 时 by 是处理人（null = 平台后台处理），closed 时 by 是首个认领人 */
  const addConversation = async (shop: ShopKey, state: "bot" | "awaiting_human" | "human" | "closed", by: Person | null = null) => {
    const name = `${shop}:${state}`;
    const at = new Date(Date.now() - 60_000);
    const [c] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId: shops[shop], platform: shop === "th" ? "tiktok" : "shopee", externalConversationId: randomUUID(), buyerExternalId: randomUUID(), buyerName: name, handlingState: state, claimedBy: state === "human" ? (by?.membershipId ?? null) : null, lastMessageAt: at, lastBuyerAt: at })
      .returning();
    const [s] = await db().insert(schema.segment).values({ merchantId, conversationId: c.id, stage: "presale", startedAt: at, endedAt: state === "closed" ? new Date() : null, firstClaimedBy: by?.membershipId ?? null }).returning();
    await db().update(schema.conversation).set({ currentSegmentId: s.id }).where(eq(schema.conversation.id, c.id));
    await db().insert(schema.message).values({ merchantId, conversationId: c.id, segmentId: s.id, externalMessageId: randomUUID(), direction: "in", senderRole: "buyer", type: "text", text: "hello", sentAt: at });
    return c;
  };
  const addOrder = async (shop: ShopKey, buyerExternalId: string = randomUUID()) =>
    (
      await db()
        .insert(schema.order)
        .values({ merchantId, shopId: shops[shop], platform: shop === "th" ? "tiktok" : "shopee", externalOrderId: `o-${shop}-${randomUUID().slice(0, 8)}`, buyerExternalId, buyerName: `${shop}:order`, platformStatus: "COMPLETED", statusGroup: "completed", totalAmount: "10.00", currency: "MYR", platformCreatedAt: new Date() })
        .returning()
    )[0];
  let n = 0;
  const addTicket = async (shop: ShopKey, assignee: Person | null, more: Partial<typeof schema.ticket.$inferInsert> = {}) =>
    (
      await db()
        .insert(schema.ticket)
        .values({ merchantId, number: `T-${shop}-${++n}`, type: "internal", origin: "manual", dedupeKey: randomUUID(), shopId: shops[shop], platform: shop === "th" ? "tiktok" : "shopee", buyerName: `${shop}:${assignee ? "assigned" : "none"}`, status: "open", assigneeId: assignee?.membershipId ?? null, ...more })
        .returning()
    )[0];

  return {
    merchant,
    merchantId,
    owner,
    shops,
    apps,
    addShop,
    addMember,
    addConversation,
    addOrder,
    addTicket,
    cleanup: async () => {
      await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
      await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    },
  };
}
export type PermSeed = Awaited<ReturnType<typeof seedPerm>>;
