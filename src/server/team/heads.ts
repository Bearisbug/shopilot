// 主负责人（REQ-TEAM-007）：每个国家 × 平台一位。没指定负责人、需升级、原负责人被停用的工单给他；没设或已不符合条件时给所有者。
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { levelsOf } from "@/lib/permissions";
import { canHead, cellOf, type Cell, type ScopeShop } from "@/lib/scope";
import { schema, type Executor } from "../db/client";

const m = schema.membership;
const h = schema.marketHead;

/** 某些人里，谁能当这一格的主负责人（启用中、负责这一格全部在用的店且能管全部工单，或管理员） */
export async function eligibleHeads(tx: Executor, merchantId: string, cell: Cell, membershipIds: string[]): Promise<Set<string>> {
  if (membershipIds.length === 0) return new Set();
  const people = await tx.select({ id: m.id, role: m.role, overrides: m.levelOverrides }).from(m).where(and(eq(m.merchantId, merchantId), eq(m.status, "active"), inArray(m.id, membershipIds)));
  const shops = await merchantShops(tx, merchantId);
  const owned = await tx.select().from(schema.membershipShop).where(inArray(schema.membershipShop.membershipId, membershipIds));
  return new Set(
    people
      .filter((p) => canHead({ role: p.role, tickets: levelsOf(p.role, p.overrides).tickets, shopIds: owned.filter((o) => o.membershipId === p.id).map((o) => o.shopId) }, cell, shops))
      .map((p) => p.id),
  );
}

export async function merchantShops(tx: Executor, merchantId: string): Promise<Array<ScopeShop & { status: NonNullable<ScopeShop["status"]> }>> {
  return tx
    .select({ id: schema.shop.id, name: schema.shop.name, market: schema.shop.market, platform: schema.shop.platform, status: schema.shop.status })
    .from(schema.shop)
    .where(eq(schema.shop.merchantId, merchantId))
    .orderBy(asc(schema.shop.platform), asc(schema.shop.name));
}

/** 这家店所在格子现在的主负责人；except：正在停用的人不算 */
export async function shopHead(tx: Executor, merchantId: string, shopId: string, except?: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: h.membershipId, market: h.market, platform: h.platform })
    .from(h)
    .innerJoin(schema.shop, and(eq(schema.shop.market, h.market), eq(schema.shop.platform, h.platform)))
    .where(and(eq(h.merchantId, merchantId), eq(schema.shop.merchantId, merchantId), eq(schema.shop.id, shopId), except ? ne(h.membershipId, except) : undefined))
    .limit(1);
  if (!row) return null;
  return (await eligibleHeads(tx, merchantId, cellOf(row), [row.id])).has(row.id) ? row.id : null;
}

/** 主负责人 → 所有者 → 最早加入的管理员 */
export async function shopHeadOrOwner(tx: Executor, merchantId: string, shopId: string, except?: string): Promise<string | null> {
  const head = await shopHead(tx, merchantId, shopId, except);
  if (head) return head;
  const admins = await tx
    .select({ id: m.id, userId: m.userId, ownerUserId: schema.merchant.ownerUserId })
    .from(m)
    .innerJoin(schema.merchant, eq(schema.merchant.id, m.merchantId))
    .where(and(eq(m.merchantId, merchantId), eq(m.role, "admin"), eq(m.status, "active")))
    .orderBy(asc(m.createdAt));
  return (admins.find((a) => a.userId === a.ownerUserId) ?? admins[0])?.id ?? null;
}
