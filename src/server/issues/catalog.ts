// 提取用的几份清单：二级问题类别、按产品类目的功能清单（管理员维护），归并后的需求与竞品（提取时自动建）。
import { and, asc, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { ISSUE_SUBCATEGORY_LIMIT, type IssueSubcategory } from "@/contracts/issues";
import { VOC_FEATURE_PRESETS } from "@/contracts/voc-facets";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema, type Executor } from "@/server/db/client";
import { Problem, notAllowed, notFound } from "@/server/http/problem";

const SC = schema.issueSubcategory;
const F = schema.vocFeature;
const N = schema.vocNeed;
const K = schema.vocCompetitor;

/** 归并用的键：小写，去掉空白、标点与符号 */
export const facetKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");

const uuidOk = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const duplicate = (existingId: string) => new Problem("duplicate", { detail: "已有同名的一项。", code: "name_duplicate", extra: { existingId } });
const lock = (tx: Executor, key: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);

// ---------- 二级问题类别 ----------

export async function subcategoriesOf(merchantId: string, tx: Executor = db()): Promise<IssueSubcategory[]> {
  return tx.select({ id: SC.id, categoryId: SC.categoryId, name: SC.name }).from(SC).where(eq(SC.merchantId, merchantId)).orderBy(asc(SC.position), asc(SC.createdAt), asc(SC.id));
}

async function loadSub(merchantId: string, id: string, tx: Executor) {
  if (!uuidOk(id)) throw notFound();
  const [row] = await tx.select().from(SC).where(and(eq(SC.id, id), eq(SC.merchantId, merchantId))).limit(1);
  if (!row) throw notFound();
  return row;
}

/** 一级下同名 409 duplicate；一级下满 ISSUE_SUBCATEGORY_LIMIT 个 409 not-allowed */
export async function createSubcategory(ctx: MemberContext, categoryId: string, name: string): Promise<IssueSubcategory> {
  const merchantId = ctx.merchant.id;
  if (!uuidOk(categoryId)) throw notFound();
  return db().transaction(async (tx) => {
    await lock(tx, `issue-subcategory:${categoryId}`);
    const [cat] = await tx
      .select({ id: schema.issueCategory.id, name: schema.issueCategory.name })
      .from(schema.issueCategory)
      .where(and(eq(schema.issueCategory.id, categoryId), eq(schema.issueCategory.merchantId, merchantId)))
      .limit(1);
    if (!cat) throw notFound();
    const [same] = await tx.select({ id: SC.id }).from(SC).where(and(eq(SC.categoryId, categoryId), eq(SC.name, name))).limit(1);
    if (same) throw duplicate(same.id);
    const [n] = await tx.select({ n: count(), max: sql<number>`coalesce(max(${SC.position}), -1)::int` }).from(SC).where(eq(SC.categoryId, categoryId));
    if (n.n >= ISSUE_SUBCATEGORY_LIMIT) throw notAllowed(`每个问题类别最多 ${ISSUE_SUBCATEGORY_LIMIT} 个二级。`, "subcategory_quota");
    const [row] = await tx.insert(SC).values({ merchantId, categoryId, name, position: n.max + 1 }).returning();
    await audit(ctx.actor, { module: "reception", action: "issue_subcategory_created", summary: `「${cat.name}」新增二级「${name}」`, targetType: "issue_subcategory", targetId: row.id }, tx);
    return { id: row.id, categoryId, name };
  });
}

export async function renameSubcategory(ctx: MemberContext, id: string, name: string): Promise<IssueSubcategory> {
  const merchantId = ctx.merchant.id;
  return db().transaction(async (tx) => {
    const cur = await loadSub(merchantId, id, tx);
    await lock(tx, `issue-subcategory:${cur.categoryId}`);
    if (cur.name === name) return { id: cur.id, categoryId: cur.categoryId, name };
    const [same] = await tx.select({ id: SC.id }).from(SC).where(and(eq(SC.categoryId, cur.categoryId), eq(SC.name, name))).limit(1);
    if (same) throw duplicate(same.id);
    await tx.update(SC).set({ name, updatedAt: new Date() }).where(eq(SC.id, id));
    await audit(ctx.actor, { module: "reception", action: "issue_subcategory_renamed", summary: `二级「${cur.name}」改名为「${name}」`, targetType: "issue_subcategory", targetId: id }, tx);
    return { id, categoryId: cur.categoryId, name };
  });
}

/** 删除后其中会话段的二级置空（算「未细分」），不重新提取；纠错里改成它的也置空 */
export async function deleteSubcategory(ctx: MemberContext, id: string): Promise<{ movedSegments: number }> {
  const merchantId = ctx.merchant.id;
  return db().transaction(async (tx) => {
    const cur = await loadSub(merchantId, id, tx);
    const moved = await tx.update(schema.segment).set({ issueSubcategoryId: null }).where(eq(schema.segment.issueSubcategoryId, id)).returning({ id: schema.segment.id });
    await tx.delete(SC).where(eq(SC.id, id));
    await audit(ctx.actor, { module: "reception", action: "issue_subcategory_deleted", summary: `删除二级「${cur.name}」，${moved.length} 个会话段改为未细分`, targetType: "issue_subcategory", targetId: id, data: { moved_segments: moved.length } }, tx);
    return { movedSegments: moved.length };
  });
}

// ---------- 功能清单 ----------

export type FeatureRef = { id: string; category: string; name: string };

/** 本商户产品清单里填过的类目（去重、按名字排） */
export async function productCategories(merchantId: string): Promise<string[]> {
  const rows = await db()
    .selectDistinct({ c: schema.product.category })
    .from(schema.product)
    .where(and(eq(schema.product.merchantId, merchantId), isNotNull(schema.product.category)))
    .orderBy(asc(schema.product.category));
  return rows.map((r) => r.c!.trim()).filter(Boolean);
}

/** 功能清单；在用的类目还没有功能、且类目名命中预置时先放进预置那组 */
export async function featuresOf(merchantId: string): Promise<FeatureRef[]> {
  const cats = await productCategories(merchantId);
  const existing = await db().selectDistinct({ c: F.category }).from(F).where(eq(F.merchantId, merchantId));
  const have = new Set(existing.map((r) => r.c));
  const seed = cats.flatMap((category) => {
    if (have.has(category)) return [];
    const preset = VOC_FEATURE_PRESETS.find((p) => p.match.test(category));
    return preset ? preset.features.map((name, position) => ({ merchantId, category, name, position })) : [];
  });
  if (seed.length) await db().insert(F).values(seed).onConflictDoNothing();
  return db().select({ id: F.id, category: F.category, name: F.name }).from(F).where(eq(F.merchantId, merchantId)).orderBy(asc(F.category), asc(F.position), asc(F.createdAt));
}

async function loadFeature(merchantId: string, id: string, tx: Executor) {
  if (!uuidOk(id)) throw notFound();
  const [row] = await tx.select().from(F).where(and(eq(F.id, id), eq(F.merchantId, merchantId))).limit(1);
  if (!row) throw notFound();
  return row;
}

export async function createFeature(ctx: MemberContext, category: string, name: string): Promise<FeatureRef> {
  const merchantId = ctx.merchant.id;
  return db().transaction(async (tx) => {
    await lock(tx, `voc-feature:${merchantId}`);
    const [same] = await tx.select({ id: F.id }).from(F).where(and(eq(F.merchantId, merchantId), eq(F.category, category), eq(F.name, name))).limit(1);
    if (same) throw duplicate(same.id);
    const [n] = await tx.select({ max: sql<number>`coalesce(max(${F.position}), -1)::int` }).from(F).where(and(eq(F.merchantId, merchantId), eq(F.category, category)));
    const [row] = await tx.insert(F).values({ merchantId, category, name, position: n.max + 1 }).returning();
    await audit(ctx.actor, { module: "reception", action: "voc_feature_created", summary: `功能清单「${category}」新增「${name}」`, targetType: "voc_feature", targetId: row.id }, tx);
    return { id: row.id, category, name };
  });
}

/** 改名后已提取的段按功能 id 记，跟着显示新名字，不重新提取 */
export async function renameFeature(ctx: MemberContext, id: string, name: string): Promise<FeatureRef> {
  const merchantId = ctx.merchant.id;
  return db().transaction(async (tx) => {
    await lock(tx, `voc-feature:${merchantId}`);
    const cur = await loadFeature(merchantId, id, tx);
    if (cur.name === name) return { id, category: cur.category, name };
    const [same] = await tx.select({ id: F.id }).from(F).where(and(eq(F.merchantId, merchantId), eq(F.category, cur.category), eq(F.name, name))).limit(1);
    if (same) throw duplicate(same.id);
    await tx.update(F).set({ name, updatedAt: new Date() }).where(eq(F.id, id));
    await audit(ctx.actor, { module: "reception", action: "voc_feature_renamed", summary: `功能「${cur.name}」改名为「${name}」`, targetType: "voc_feature", targetId: id }, tx);
    return { id, category: cur.category, name };
  });
}

/** 删除后已提取的段里提到它的记为清单外（按原名字显示） */
export async function deleteFeature(ctx: MemberContext, id: string): Promise<void> {
  const merchantId = ctx.merchant.id;
  await db().transaction(async (tx) => {
    const cur = await loadFeature(merchantId, id, tx);
    await tx.delete(F).where(eq(F.id, id));
    await audit(ctx.actor, { module: "reception", action: "voc_feature_deleted", summary: `功能清单「${cur.category}」删除「${cur.name}」`, targetType: "voc_feature", targetId: id }, tx);
  });
}

// ---------- 需求与竞品（提取时自动归并） ----------

/** 给 AI 对照的已有需求、竞品：最近出现过的在前 */
export async function recentNeeds(merchantId: string, limit: number) {
  return db().select({ id: N.id, name: N.name }).from(N).where(eq(N.merchantId, merchantId)).orderBy(desc(N.lastSeenAt)).limit(limit);
}
export async function recentCompetitors(merchantId: string, limit: number) {
  return db().select({ id: K.id, name: K.name, aliases: K.aliases }).from(K).where(eq(K.merchantId, merchantId)).orderBy(desc(K.lastSeenAt)).limit(limit);
}

/** 需求名 → 条目 id：键相同的沿用旧条目（刷新最近出现时间），否则新建 */
export async function resolveNeeds(merchantId: string, names: string[], at = new Date()): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const name of names) {
    const key = facetKey(name);
    if (!key || out.has(name)) continue;
    const [row] = await db()
      .insert(N)
      .values({ merchantId, name, key, lastSeenAt: at })
      .onConflictDoUpdate({ target: [N.merchantId, N.key], set: { lastSeenAt: sql`greatest(${N.lastSeenAt}, excluded.last_seen_at)` } })
      .returning({ id: N.id });
    out.set(name, row.id);
  }
  return out;
}

/** 竞品名 → 条目 id：名字或别名的键对上就沿用（新写法记进别名），否则新建 */
export async function resolveCompetitors(merchantId: string, names: string[], at = new Date()): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!names.some((n) => facetKey(n))) return out;
  // 一个商户的竞品不多，全取出来在这里比键（名字和每个别名都按 facetKey 比）
  const known = await db().select({ id: K.id, name: K.name, key: K.key, aliases: K.aliases }).from(K).where(eq(K.merchantId, merchantId));
  for (const name of names) {
    const key = facetKey(name);
    if (!key || out.has(name)) continue;
    const hit = known.find((k) => k.key === key || k.aliases.some((a) => facetKey(a) === key));
    if (hit) {
      await db()
        .update(K)
        .set({ lastSeenAt: sql`greatest(${K.lastSeenAt}, ${at})`, ...(hit.name !== name && !hit.aliases.includes(name) ? { aliases: sql`array_append(${K.aliases}, ${name})` } : {}) })
        .where(eq(K.id, hit.id));
      out.set(name, hit.id);
      continue;
    }
    const [row] = await db()
      .insert(K)
      .values({ merchantId, name, key, lastSeenAt: at })
      .onConflictDoUpdate({ target: [K.merchantId, K.key], set: { lastSeenAt: sql`greatest(${K.lastSeenAt}, excluded.last_seen_at)` } })
      .returning({ id: K.id, name: K.name, key: K.key, aliases: K.aliases });
    known.push(row);
    out.set(name, row.id);
  }
  return out;
}
