// 新接的店按格子归入（REQ-TEAM-003）：勾了这个国家 × 平台的成员自动负责它，待接受的邀请一并带上。
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { cellName, cellOf, type ScopeShop } from "@/lib/scope";
import { admins, notify } from "../core/notify";
import { schema, type Tx } from "../db/client";
import { eligibleHeads } from "./heads";

export async function joinShopToScopes(tx: Tx, merchantId: string, shop: Pick<ScopeShop, "id" | "name" | "market" | "platform">) {
  const s = schema.membershipScope;
  const cell = cellOf(shop);
  const people = await tx
    .select({ membershipId: s.membershipId })
    .from(s)
    .innerJoin(schema.membership, eq(schema.membership.id, s.membershipId))
    .where(and(eq(schema.membership.merchantId, merchantId), eq(s.market, shop.market), eq(s.platform, shop.platform)));
  if (people.length) await tx.insert(schema.membershipShop).values(people.map((p) => ({ ...p, shopId: shop.id }))).onConflictDoNothing();
  const inv = schema.invitation;
  await tx
    .update(inv)
    .set({ shopIds: sql`${inv.shopIds} || ${JSON.stringify([shop.id])}::jsonb` })
    .where(and(eq(inv.merchantId, merchantId), inArray(inv.status, ["pending", "expired"]), sql`${inv.cells} ? ${cell}`, sql`not (${inv.shopIds} ? ${shop.id})`));

  const [other] = await tx
    .select({ id: schema.shop.id })
    .from(schema.shop)
    .where(and(eq(schema.shop.merchantId, merchantId), eq(schema.shop.market, shop.market), eq(schema.shop.platform, shop.platform), ne(schema.shop.id, shop.id)))
    .limit(1);
  if (other) return;
  await notify(
    {
      merchantId,
      membershipIds: await admins(merchantId, tx),
      event: "shop_scope_unassigned",
      title: `${cellName(cell)} 第一次接店，还没分配负责人`,
      body: `「${shop.name}」现在只有管理员看得到。到「团队与权限」把这一格勾给成员，再指定主负责人。`,
      link: "/team",
      dedupeKey: `shop_scope_unassigned:${shop.id}`,
    },
    tx,
  );
}

/** 断开的店重新接回后，这一格的主负责人可能不管这家店，工单会改给所有者：告诉管理员。不自动把店分给他，断开前也许是特意去掉的 */
export async function warnHeadAfterReconnect(tx: Tx, merchantId: string, shop: Pick<ScopeShop, "id" | "name" | "market" | "platform">) {
  const h = schema.marketHead;
  const cell = cellOf(shop);
  const [head] = await tx
    .select({ id: h.membershipId, name: schema.user.name })
    .from(h)
    .innerJoin(schema.membership, eq(schema.membership.id, h.membershipId))
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(h.merchantId, merchantId), eq(h.market, shop.market), eq(h.platform, shop.platform)));
  if (!head || (await eligibleHeads(tx, merchantId, cell, [head.id])).has(head.id)) return;
  await notify(
    {
      merchantId,
      membershipIds: await admins(merchantId, tx),
      event: "shop_scope_unassigned",
      title: `${cellName(cell)} 的主负责人要重新指定`,
      body: `「${shop.name}」重新接入了，${head.name} 没有负责这家店，这一格的工单暂时转给所有者。到「团队与权限」把店分给 TA，或换一位主负责人。`,
      link: "/team",
      dedupeKey: `market_head_lost:${shop.id}:${Date.now()}`,
    },
    tx,
  );
}
