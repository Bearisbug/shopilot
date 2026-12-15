// shop.backfill（REQ-SHOP-013）：接入后按店回补会话约 90 天、订单 180 天；order.sync 增量同步；logistics.scan 物流异常扫描。
import { and, eq, inArray, sql } from "drizzle-orm";
import { systemActor } from "@/server/core/audit";
import { enqueuePendingBundles } from "@/server/conversations/bundle";
import { backfillConversation } from "@/server/conversations/ingest";
import { db, schema } from "@/server/db/client";
import { enqueue } from "@/server/jobs/boss";
import { syncTiktokTracking, syncTracking, upsertAfterSale, upsertOrder } from "@/server/orders/mirror";
import { shopClient, ShopUnavailableError, withShop, type ShopClient } from "@/server/platforms/clients";
import { shopeeConversations, shopeeMessages, shopeeOrderDetails, shopeeOrderSns, shopeeReturnDetail, shopeeReturnSns } from "@/server/platforms/shopee";
import { tiktokConversations, tiktokMessages, tiktokSearchAfterSales, tiktokSearchOrders } from "@/server/platforms/tiktok";
import { PlatformError, type NormalizedMessage } from "@/server/platforms/types";
import { logisticsTicket, syncAfterSaleTicket } from "@/server/tickets/platform";

const DAY = 86400_000;
const PUSH_GRACE_MS = 3 * 60_000;

export async function backfillShop(data: Record<string, unknown>): Promise<void> {
  const startedAt = Date.now();
  const shopId = String(data.shopId ?? "");
  const [shop] = await db().select().from(schema.shop).where(eq(schema.shop.id, shopId)).limit(1);
  if (!shop || shop.status !== "connected") return;
  await db().update(schema.shop).set({ backfill: { state: "running", conversations: 0, orders: 0 } }).where(eq(schema.shop.id, shopId));
  try {
    const c = await shopClient(shopId);
    // Shopee 消息只精确到秒。普通店把接入同秒及之后的消息留给推送，避免历史回补先占用消息编号。
    let initialBefore: Date | undefined;
    if (c.platform === "shopee" && !c.appRow.readOnly) {
      initialBefore = c.shop.connectedAt ? new Date(Math.floor(c.shop.connectedAt.getTime() / 1000) * 1000) : new Date(startedAt - PUSH_GRACE_MS);
    }
    const orders = await backfillOrders(c, new Date(Date.now() - 180 * DAY));
    // 先补订单：回补期间进来的新消息要按订单镜像判阶段
    await db().update(schema.shop).set({ backfill: { state: "running", conversations: 0, orders } }).where(eq(schema.shop.id, shopId));
    // 店铺没有聊天权限（如 Shopee PH）时只跳过会话，订单照常回补
    const conversations = c.shop.capabilities.chat
      ? await backfillConversations(c, new Date(Date.now() - 90 * DAY), { initialBefore }).catch((e) => {
          if (e instanceof PlatformError && e.kind === "forbidden") return 0;
          throw e;
        })
      : 0;
    await db().update(schema.shop).set({ backfill: { state: "done", conversations, orders } }).where(eq(schema.shop.id, shopId));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await db().update(schema.shop).set({ backfill: { state: "failed", conversations: 0, orders: 0, error: error.slice(0, 300) } }).where(eq(schema.shop.id, shopId));
    if (!(e instanceof ShopUnavailableError)) throw e;
  }
}

// 普通店靠推送实时接待。定期在历史回补通道核对漏单，和只读店的实时轮询互斥。
export async function reconcileShopee(data: Record<string, unknown>): Promise<void> {
  if (data.shopId) {
    await reconcileShopeeShop(String(data.shopId));
    return;
  }
  const shops = await db()
    .select({ id: schema.shop.id, capabilities: schema.shop.capabilities })
    .from(schema.shop)
    .innerJoin(schema.platformApp, eq(schema.platformApp.id, schema.shop.platformAppId))
    .where(and(eq(schema.shop.status, "connected"), eq(schema.shop.platform, "shopee"), eq(schema.platformApp.readOnly, false)));
  for (const { id, capabilities } of shops) {
    if (capabilities.chat) await enqueue("inbound.reconcile", { shopId: id }, { singletonKey: id });
  }
}

/** 手动追溯也走同一条幂等路径。预留 3 分钟让推送先到，重叠 20 分钟涵盖延迟可见的记录。 */
export async function reconcileShopeeShop(shopId: string, from?: Date): Promise<number> {
  return withShop(shopId, async (c) => {
    if (c.platform !== "shopee" || c.appRow.readOnly || !c.shop.capabilities.chat || c.shop.backfill?.state === "running") return 0;
    const until = new Date(Date.now() - PUSH_GRACE_MS);
    const since = from ?? new Date(c.shop.pullCursorAt ? c.shop.pullCursorAt.getTime() - 20 * 60_000 : until.getTime() - 14 * DAY);
    const count = await backfillConversations(c, since, { until });
    // 全部页及卡片任务成功后才推进。手工指定窗口不移动自动任务游标。
    if (!from) {
      await db().update(schema.shop)
        .set({ pullCursorAt: sql`greatest(${schema.shop.pullCursorAt}, ${until.toISOString()}::timestamptz)` })
        .where(and(eq(schema.shop.id, shopId), eq(schema.shop.status, "connected"), eq(schema.shop.platformAppId, c.shop.platformAppId)));
    }
    return count;
  });
}

// 初次回补不含接入秒。定期核对包含截止点，只有核对需要严格翻完所有页才可推进游标。
async function backfillConversations(c: ShopClient, since: Date, { initialBefore, until }: { initialBefore?: Date; until?: Date }): Promise<number> {
  let count = 0;
  if (c.platform === "shopee") {
    let cursor: string | null = null;
    const cursors = new Set<string>();
    for (let page = 0; page < 50; page++) {
      const res = await shopeeConversations(c.app, c.auth, cursor);
      for (const conv of res.items) {
        if (conv.lastMessageAt < since) continue;
        const batch = await collect(async (offset) => {
          const r = await shopeeMessages(c.app, c.auth, conv.conversationId, offset);
          return { items: r.items, next: r.nextOffset };
        }, since, Boolean(until));
        const messages = batch.filter((m) => (!initialBefore || m.sentAt < initialBefore) && (!until || m.sentAt <= until) && m.payload.platformType !== "notification");
        if (!messages.length) continue;
        const n = await db().transaction((tx) => backfillConversation(tx, c.shop, { externalConversationId: conv.conversationId, buyerExternalId: conv.buyerId, buyerName: conv.buyerName, affiliate: false, avatarUrl: conv.buyerAvatar }, messages));
        if (n > 0) count++;
        if (messages.some((m) => m.payload.platformType === "bundle_message")) await enqueuePendingBundles(c.shop.id, conv.conversationId);
      }
      if (!res.nextCursor || (res.items.length && res.items.every((item) => item.lastMessageAt < since))) return count;
      if (cursors.has(res.nextCursor)) throw new Error("Shopee 会话分页游标重复");
      cursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }
    if (until) throw new Error("Shopee 会话核对未翻完，保留游标");
    return count;
  }
  let token: string | null = null;
  for (let page = 0; page < 100; page++) {
    const res = await tiktokConversations(c.app, c.auth, token);
    for (const conv of res.items) {
      if (conv.lastMessageAt && conv.lastMessageAt < since) return count;
      const messages = await collect(async (t) => {
        const r = await tiktokMessages(c.app, c.auth, conv.conversationId, t);
        return { items: r.items, next: r.nextPageToken };
      }, since);
      const n = await db().transaction((tx) =>
        backfillConversation(tx, c.shop, { externalConversationId: conv.conversationId, buyerExternalId: conv.buyerUserId ?? conv.buyerImId ?? "", buyerName: conv.buyerName, affiliate: conv.affiliate, avatarUrl: conv.buyerAvatar }, messages),
      );
      if (n > 0) count++;
    }
    if (!res.nextPageToken) break;
    token = res.nextPageToken;
  }
  return count;
}

/** 翻页取消息（新 → 旧）直到早于 since */
export async function collect(fetchPage: (cursor: string | null) => Promise<{ items: NormalizedMessage[]; next: string | null }>, since: Date, strict = false): Promise<NormalizedMessage[]> {
  const out: NormalizedMessage[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 30; i++) {
    const page = await fetchPage(cursor);
    out.push(...page.items.filter((m) => m.sentAt >= since));
    if (!page.next || page.items.some((m) => m.sentAt < since)) return out;
    if (strict && page.next === cursor) throw new Error("Shopee 消息分页游标重复");
    cursor = page.next;
  }
  if (strict) throw new Error("Shopee 消息核对未翻完，保留游标");
  return out;
}

async function backfillOrders(c: ShopClient, since: Date): Promise<number> {
  const actor = systemActor(c.shop.merchantId);
  let count = 0;
  if (c.platform === "shopee") {
    const sns = await shopeeOrderSns(c.app, c.auth, since, new Date(), "create_time");
    for (let i = 0; i < sns.length; i += 50) {
      for (const o of await shopeeOrderDetails(c.app, c.auth, sns.slice(i, i + 50))) {
        await upsertOrder(db(), c.shop, o);
        count++;
      }
    }
    for (const sn of await shopeeReturnSns(c.app, c.auth, since, new Date())) {
      const a = await upsertAfterSale(db(), c.shop, await shopeeReturnDetail(c.app, c.auth, sn));
      const [order] = await db().select().from(schema.order).where(and(eq(schema.order.shopId, c.shop.id), eq(schema.order.externalOrderId, a.externalOrderId))).limit(1);
      await db().transaction((tx) => syncAfterSaleTicket(tx, c.shop, a, order ?? null, actor));
    }
    return count;
  }
  let token: string | null = null;
  for (let page = 0; page < 100; page++) {
    const res = await tiktokSearchOrders(c.app, c.auth, { createTimeGe: since }, token);
    for (const o of res.items) {
      await upsertOrder(db(), c.shop, o);
      count++;
    }
    if (!res.nextPageToken) break;
    token = res.nextPageToken;
  }
  await syncTiktokAfterSales(c, since);
  return count;
}

async function syncTiktokAfterSales(c: ShopClient, since: Date) {
  if (c.platform !== "tiktok") return;
  const actor = systemActor(c.shop.merchantId);
  for (const kind of ["return", "cancel"] as const) {
    let token: string | null = null;
    for (let page = 0; page < 50; page++) {
      const res = await tiktokSearchAfterSales(c.app, c.auth, kind, { updateTimeGe: since }, token);
      for (const item of res.items) {
        const a = await upsertAfterSale(db(), c.shop, item);
        const [order] = await db().select().from(schema.order).where(and(eq(schema.order.shopId, c.shop.id), eq(schema.order.externalOrderId, a.externalOrderId))).limit(1);
        await db().transaction((tx) => syncAfterSaleTicket(tx, c.shop, a, order ?? null, actor));
      }
      if (!res.nextPageToken) break;
      token = res.nextPageToken;
    }
  }
}

/**
 * order.sync：定时（每小时）对全部已连接店铺补拉最近 2 小时更新的订单与售后，兜住漏推送；
 * 带 shopId 时为「立即同步」，补拉最近 24 小时。
 * 平台出错时任务失败，由 pg-boss 按队列配置重试（§17）；全量任务先跑完所有店，再在末尾汇总抛出。
 * 授权失效的店（ShopUnavailableError）重试也不会好，只记日志。
 */
export async function syncRecentOrders(data: Record<string, unknown>): Promise<void> {
  const shops = data.shopId
    ? await db().select().from(schema.shop).where(and(eq(schema.shop.id, String(data.shopId)), eq(schema.shop.status, "connected")))
    : await db().select().from(schema.shop).where(eq(schema.shop.status, "connected"));
  const since = new Date(Date.now() - (data.shopId ? 24 : 2) * 3600_000);
  const failed: string[] = [];
  for (const shop of shops) {
    try {
      await withShop(shop.id, async (c) => {
        if (c.platform === "shopee") {
          const sns = await shopeeOrderSns(c.app, c.auth, since, new Date(), "update_time");
          for (let i = 0; i < sns.length; i += 50) for (const o of await shopeeOrderDetails(c.app, c.auth, sns.slice(i, i + 50))) await upsertOrder(db(), c.shop, o);
          const actor = systemActor(c.shop.merchantId);
          for (const sn of await shopeeReturnSns(c.app, c.auth, since, new Date())) {
            const a = await upsertAfterSale(db(), c.shop, await shopeeReturnDetail(c.app, c.auth, sn));
            const [order] = await db().select().from(schema.order).where(and(eq(schema.order.shopId, c.shop.id), eq(schema.order.externalOrderId, a.externalOrderId))).limit(1);
            await db().transaction((tx) => syncAfterSaleTicket(tx, c.shop, a, order ?? null, actor));
          }
        } else {
          let token: string | null = null;
          for (let page = 0; page < 20; page++) {
            const res = await tiktokSearchOrders(c.app, c.auth, { updateTimeGe: since }, token);
            for (const o of res.items) await syncTiktokTracking(c, await upsertOrder(db(), c.shop, o));
            if (!res.nextPageToken) break;
            token = res.nextPageToken;
          }
          await syncTiktokAfterSales(c, since);
        }
      });
    } catch (e) {
      console.error(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "order.sync shop failed", shopId: shop.id, err: e instanceof Error ? e.message : String(e) }));
      if (!(e instanceof ShopUnavailableError)) failed.push(shop.id);
    }
  }
  if (failed.length) throw new Error(`order.sync 有 ${failed.length} 家店同步失败：${failed.join(", ")}`);
}

/**
 * logistics.scan（每小时，TikTok 店）：运输中的单超过 delivery_sla_time 仍未送达，或 72 小时无新轨迹 → 物流异常工单。
 * 时限取 shipping_due_time / collection_due_time / delivery_due_time 中尚未过去的，无则按类型配置。
 */
export async function scanLogistics(): Promise<void> {
  const rows = await db()
    .select({ order: schema.order, shop: schema.shop })
    .from(schema.order)
    .innerJoin(schema.shop, eq(schema.shop.id, schema.order.shopId))
    .where(and(eq(schema.shop.platform, "tiktok"), eq(schema.shop.status, "connected"), inArray(schema.order.platformStatus, ["AWAITING_COLLECTION", "IN_TRANSIT"])));
  const now = Date.now();
  for (const { order, shop } of rows) {
    const d = order.deadlines ?? {};
    const sla = d.delivery_sla_time ? new Date(d.delivery_sla_time).getTime() : null;
    let why: string | null = sla && sla < now ? "超过平台送达时限仍未送达" : null;
    if (!why) {
      try {
        const fresh = await withShop(shop.id, (c) => syncTracking(c, order));
        const last = (fresh.tracking?.events ?? []).map((e) => new Date(e.at).getTime()).sort((a, b) => b - a)[0];
        if (last && now - last > 72 * 3600_000) why = "72 小时没有新的物流轨迹";
      } catch {
        continue;
      }
    }
    if (!why) continue;
    const due = ["shipping_due_time", "collection_due_time", "delivery_due_time"].map((k) => (d[k] ? new Date(d[k]) : null)).find((x) => x && x.getTime() > now) ?? null;
    await db().transaction((tx) => logisticsTicket(tx, shop, order, why!, systemActor(shop.merchantId), due));
  }
}
