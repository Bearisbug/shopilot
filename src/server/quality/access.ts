// 质检的角色与范围（FLOW-QUALITY、REQ-OPS-001）：lib/permissions 没有质检行，角色在服务里校验。
// 复核类操作只给管理员与组长；范围是当前商户，组长、员工再收窄到当前负责的店铺，没有负责店铺时什么都看不到。
import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { MemberContext } from "@/server/auth/context";
import { Problem } from "@/server/http/problem";

export const isReviewer = (ctx: MemberContext) => ctx.membership.role === "admin" || ctx.membership.role === "lead";

export function requireReviewer(ctx: MemberContext) {
  if (!isReviewer(ctx)) throw new Problem("forbidden", { detail: "质检复核只对管理员和组长开放。" });
}

/** 当前商户；组长、员工再收窄到当前负责的店铺 */
export function scopeOf(ctx: MemberContext, cols: { merchantId: PgColumn; shopId: PgColumn }): SQL {
  const conds: SQL[] = [eq(cols.merchantId, ctx.merchant.id)];
  if (ctx.shopIds !== null) conds.push(ctx.shopIds.length ? inArray(cols.shopId, ctx.shopIds) : sql`false`);
  return and(...conds)!;
}

/** 商户时区的某一天：offset = 0 是今天，-1 是昨天 */
export function localDay(tz: string, offset: number, now = new Date()): string {
  return format(addDays(new TZDate(now.getTime(), tz), offset), "yyyy-MM-dd");
}

export const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
