// 发货时间回填（任务 order.ship_backfill，手动触发）：早于「订单存发货时间」同步进来的、状态已到发货的订单没有 shipped_at，
// 按店分批（每批 50 单，一次订单详情调用）重新取订单详情，只写 shipped_at 与 ship_checked_at，不改订单状态、不走 upsertOrder。
// 查过的订单记 ship_checked_at，平台没给发货时间的保留空值、不再重查，所以中断后重跑会从没查过的订单接着做。
// 统计口径缺发货时间时按下单日兜底，见 voc/service.ts shippedDaily。
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/server/db/client";
import { ShopUnavailableError, withShop } from "@/server/platforms/clients";
import { shopeeOrderDetails } from "@/server/platforms/shopee";
import { tiktokGetOrders } from "@/server/platforms/tiktok";
import { SHIPPED_GROUPS } from "./status";

const O = schema.order;
/** 订单详情接口单次最多 50 单（Shopee order_sn_list、TikTok ids 都是 50） */
export const SHIP_BACKFILL_BATCH = 50;
/** 每批之间停一下：单店约每秒 1 次调用，远低于两个平台的限流 */
const PAUSE_MS = 1000;
/** 缺省只回填近 180 天下单的订单（数据保留期最短 180 天） */
const DEFAULT_DAYS = 180;

type Pending = { id: string; externalOrderId: string };

const pendingCond = (shopId: string, since: Date) =>
  and(eq(O.shopId, shopId), isNull(O.shippedAt), isNull(O.shipCheckedAt), inArray(O.statusGroup, [...SHIPPED_GROUPS]), gte(O.platformCreatedAt, since));

export type ShipBackfillShop = { shop: string; pending: number; calls: number; orders: number; filled: number; missing: number; skipped?: string };

async function fillShop(shopId: string, since: Date, maxBatches: number, sleep: (ms: number) => Promise<void>): Promise<Omit<ShipBackfillShop, "shop" | "pending">> {
  const out = { calls: 0, orders: 0, filled: 0, missing: 0 };
  try {
    while (out.calls < maxBatches) {
      const rows: Pending[] = await db()
        .select({ id: O.id, externalOrderId: O.externalOrderId })
        .from(O)
        // 查过的订单记了 ship_checked_at，下一轮自然排除，不需要游标
        .where(pendingCond(shopId, since))
        .orderBy(desc(O.platformCreatedAt), desc(O.id))
        .limit(SHIP_BACKFILL_BATCH);
      if (!rows.length) break;
      const ids = rows.map((r) => r.externalOrderId);
      const fresh = await withShop(shopId, (c) => (c.platform === "shopee" ? shopeeOrderDetails(c.app, c.auth, ids) : tiktokGetOrders(c.app, c.auth, ids)));
      out.calls += 1;
      const shippedAt = new Map(fresh.map((o) => [o.externalOrderId, o.shippedAt]));
      const now = new Date();
      for (const r of rows) {
        const at = shippedAt.get(r.externalOrderId) ?? null;
        await db().update(O).set({ shippedAt: at, shipCheckedAt: now }).where(eq(O.id, r.id));
        if (at) out.filled += 1;
        else out.missing += 1;
      }
      out.orders += rows.length;
      await sleep(PAUSE_MS);
    }
  } catch (e) {
    // 店铺断开或授权失效跳过；其他错误（含被限流）也只停这一家，没查完的订单没记 ship_checked_at，重跑时接着查
    return { ...out, skipped: e instanceof ShopUnavailableError ? e.message : e instanceof Error ? e.message : String(e) };
  }
  return out;
}

/**
 * order.ship_backfill 参数：
 * - dryRun：只数每家店待查的订单和要调的接口次数，不调平台
 * - shopId：只做一家店（缺省全部已连接的店）
 * - days：只查近多少天下单的订单（缺省 180）
 * - maxBatches：每店最多调几次订单详情（缺省不限）
 */
export async function backfillShippedAt(data: Record<string, unknown>, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<ShipBackfillShop[]> {
  const since = new Date(Date.now() - Number(data.days ?? DEFAULT_DAYS) * 86_400_000);
  const maxBatches = data.maxBatches === undefined ? Infinity : Number(data.maxBatches);
  const shops = await db()
    .select({ id: schema.shop.id, name: schema.shop.name })
    .from(schema.shop)
    .where(data.shopId ? eq(schema.shop.id, String(data.shopId)) : eq(schema.shop.status, "connected"));
  const result: ShipBackfillShop[] = [];
  for (const s of shops) {
    const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(O).where(pendingCond(s.id, since));
    const plan = { shop: s.name, pending: n, calls: Math.ceil(n / SHIP_BACKFILL_BATCH), orders: 0, filled: 0, missing: 0 };
    const r = data.dryRun || n === 0 ? plan : { ...plan, ...(await fillShop(s.id, since, maxBatches, sleep)) };
    result.push(r);
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", job: "order.ship_backfill", dryRun: Boolean(data.dryRun), ...r }));
  }
  return result;
}
