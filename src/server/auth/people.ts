// 按权限找人：负责某家店、并且有某项权限的启用成员。权限按「角色默认 + 个人调整」算，不看角色名。
import { and, asc, eq, ne } from "drizzle-orm";
import { can, type Permission } from "@/lib/permissions";
import { db, schema, type Executor } from "../db/client";

const m = schema.membership;

/** 不含管理员；按加入先后排 */
export async function shopPeople(merchantId: string, shopId: string, perm: Permission, tx: Executor = db()): Promise<string[]> {
  const rows = await tx
    .select({ id: m.id, role: m.role, overrides: m.levelOverrides })
    .from(m)
    .innerJoin(schema.membershipShop, eq(schema.membershipShop.membershipId, m.id))
    .where(and(eq(m.merchantId, merchantId), ne(m.role, "admin"), eq(m.status, "active"), eq(schema.membershipShop.shopId, shopId)))
    .orderBy(asc(m.createdAt), asc(m.id));
  return rows.filter((r) => can(r.role, false, perm, r.overrides)).map((r) => r.id);
}

/** 全商户里有某项权限的启用成员，不含管理员，附各自负责的店 */
export async function peopleWith(merchantId: string, perm: Permission, tx: Executor = db()): Promise<Array<{ id: string; shopIds: string[] }>> {
  const rows = await tx
    .select({ id: m.id, role: m.role, overrides: m.levelOverrides, shopId: schema.membershipShop.shopId })
    .from(m)
    .leftJoin(schema.membershipShop, eq(schema.membershipShop.membershipId, m.id))
    .where(and(eq(m.merchantId, merchantId), ne(m.role, "admin"), eq(m.status, "active")))
    .orderBy(asc(m.createdAt), asc(m.id));
  const out = new Map<string, string[]>();
  for (const r of rows) {
    if (!can(r.role, false, perm, r.overrides)) continue;
    out.set(r.id, [...(out.get(r.id) ?? []), ...(r.shopId ? [r.shopId] : [])]);
  }
  return [...out].map(([id, shopIds]) => ({ id, shopIds }));
}
