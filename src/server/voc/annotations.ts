// 趋势图标注（voc2 §7.7，API-VOC-035）：管理员、组长在某一天记一件事（「12-01 固件 1.2.3」「12-12 大促」），可限定产品或市场；
// 所有趋势图在那一周画竖虚线。删除只能创建人或管理员。
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import type { VocAnnotation, vocAnnotationBody } from "@/contracts/voc-v2";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { forbidden, notFound, validation } from "@/server/http/problem";
import { annotationsIn } from "./issues";
import { checkDates } from "./date-period";
import { vocScope } from "./service";

const A = schema.vocAnnotation;

export async function listVocAnnotations(ctx: MemberContext, q: { from: string; to: string }): Promise<{ items: VocAnnotation[] }> {
  const scope = vocScope(ctx);
  checkDates(scope.tz, q.from, q.to);
  return { items: await annotationsIn(scope.merchantId, q.from, q.to, null, null) };
}

export async function createVocAnnotation(ctx: MemberContext, body: z.infer<typeof vocAnnotationBody>): Promise<VocAnnotation> {
  const scope = vocScope(ctx);
  if (body.productId) {
    const [p] = await db().select({ id: schema.product.id }).from(schema.product).where(and(eq(schema.product.id, body.productId), eq(schema.product.merchantId, scope.merchantId))).limit(1);
    if (!p) throw validation("产品不在产品清单里，请刷新后重选。", { productId: "产品不存在" });
  }
  const row = await db().transaction(async (tx) => {
    const [r] = await tx.insert(A).values({ merchantId: scope.merchantId, day: body.day, label: body.label, productId: body.productId ?? null, market: body.market ?? null, createdBy: ctx.membership.id }).returning();
    await audit(ctx.actor, { module: "reception", action: "voc_annotation_create", summary: `买家之声标注：${body.day} ${body.label}`, targetType: "voc_annotation", targetId: r.id }, tx);
    return r;
  });
  return { id: row.id, day: row.day, label: row.label, productId: row.productId, market: row.market, createdBy: ctx.user.name };
}

export async function deleteVocAnnotation(ctx: MemberContext, id: string): Promise<void> {
  const scope = vocScope(ctx);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [r] = await db().select().from(A).where(and(eq(A.id, id), eq(A.merchantId, scope.merchantId))).limit(1);
  if (!r) throw notFound();
  if (ctx.membership.role !== "admin" && r.createdBy !== ctx.membership.id) throw forbidden("只有加这条标注的人或管理员能删。", "voc_annotation_forbidden");
  await db().transaction(async (tx) => {
    await tx.delete(A).where(eq(A.id, id));
    await audit(ctx.actor, { module: "reception", action: "voc_annotation_delete", summary: `删除买家之声标注：${r.day} ${r.label}`, targetType: "voc_annotation", targetId: id }, tx);
  });
}
