// 买家之声事项（voc2 §7.5，API-VOC-029–033）：把突增、持续偏高、机会变成有主人、有状态、有结局的一件事。
// 状态：待认领 new → 处理中 doing → 已解决 resolved →（满 2 个整周自动回看）已复盘 reviewed；new、doing 可标不处理 dismissed；
// 已解决、已复盘、不处理可重新打开回到处理中。同一商户同一个键只有一件未关闭（部分唯一索引兜底）。
// 自动建：每周一 voc.weekly 判定后，突增（确认与观察）和持续偏高按键找未关闭的事项：
// 有就追加「又达到了」并刷新数字，没有就新建（同键之前处理过的记 previousId）。确认突增新建或由观察升为确认时发通知。
// 机会类（需求、功能、顾虑、场景、竞品）与购买环节、一次解决只能手动转来；它们解决后拿处理前后各 2 周的同一个数比（VOC_REVIEW_PLAIN）。
// 组长只看 shop_ids 和自己负责店铺有交集的事项；范围外的一律 404。
import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { VOC_TEAM_LABEL, VOC_SPIKE, type VocTeam } from "@/contracts/voc";
import {
  VOC_DISMISS_LABEL,
  VOC_ITEM_STATUS,
  VOC_REVIEW,
  VOC_REVIEW_PLAIN,
  VOC_STALE_DAYS,
  VOC_TOP_ITEMS,
  type VocItem,
  type VocItemDetail,
  type VocItemEvent,
  type VocItemList,
  type VocItemStatus,
  type VocMeasure,
  type VocTeamContact,
  vocItemCreate,
  vocItemNote,
  vocItemPatch,
} from "@/contracts/voc-v2";
import type { z } from "zod";
import type { Role } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import { audit, type Actor } from "@/server/core/audit";
import { admins, notify } from "@/server/core/notify";
import { db, schema, type Executor } from "@/server/db/client";
import { conflict, forbidden, notFound, validation } from "@/server/http/problem";
import { dayIn, plusDays } from "./date-period";
import { buildEngine, quoteRefs, weekRange, type Engine } from "./issues";
import { keyAliases, productRoots } from "@/server/products/family";
import { vocScope, type Labeled, type VocScope } from "./service";

const I = schema.vocItem;
const E = schema.vocItemEvent;
const DAY = 86_400_000;
const OPEN: VocItemStatus[] = ["new", "doing"];
const STATE_RANK = { confirm: 0, observe: 1, high: 2, chance: 3 } as const;

type ItemRow = typeof I.$inferSelect;
export type Viewer = { id: string; role: Role };

const href = (id: string) => `/voc?view=follow&item=${id}`;
export const visibleTo = (scope: VocScope, shopIds: string[]) => scope.shopIds === null || shopIds.some((s) => scope.shopIds!.includes(s));

/** 页面上说一个数：按问题率「3.2‰，平时 1.1‰」，按段数「16 段，平时每周 5 段」，和上一段比的「21 段，上一段 8 段」，按比例「32%（40 段），上一段 41%」 */
export function figure(m: VocMeasure): string {
  if (m.basis === "pct") return m.value === null ? "还没有够数的会话" : `${m.value}%（${m.n} 段）${m.base === null ? "" : `，上一段 ${m.base}%`}`;
  if (m.note === "比上一段") return `${m.count} 段，上一段 ${m.base} 段`;
  if (m.basis === "rate" && m.value !== null) return m.base === null ? `${m.value}‰` : `${m.value}‰，平时 ${m.base}‰`;
  return m.base === null ? `${m.count} 段` : `${m.count} 段，平时每周 ${m.base} 段`;
}

async function memberNames(ids: Array<string | null>): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const rows = await db()
    .select({ id: schema.membership.id, name: schema.user.name })
    .from(schema.membership)
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(inArray(schema.membership.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function toItem(r: ItemRow, names: Map<string, string>, viewer: Viewer | null): VocItem {
  const snap = r.snapshot ?? { impact: null, trend: [], quote: null };
  const canAct = viewer !== null && viewer.role !== "agent";
  return {
    id: r.id,
    key: r.key,
    kind: r.kind,
    title: r.title,
    categoryId: r.categoryId,
    productId: r.productId,
    team: r.team,
    contact: r.contact,
    assignee: r.assigneeId ? { id: r.assigneeId, name: names.get(r.assigneeId) ?? "已移除的成员" } : null,
    status: r.status,
    state: r.state,
    firstWeek: r.firstWeek,
    lastWeek: r.lastWeek,
    hitWeeks: r.hitWeeks,
    found: r.found,
    latest: r.latest,
    impact: snap.impact,
    trend: snap.trend,
    quote: snap.quote,
    reportId: r.reportId,
    relapsed: r.relapsed,
    previousId: r.previousId,
    resolution: r.resolution,
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    review: r.review,
    dismiss: r.dismiss,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    can: { claim: canAct && r.status === "new", edit: canAct && (viewer!.role === "admin" || r.assigneeId === viewer!.id) },
    href: href(r.id),
  };
}

const sortItems = (a: VocItem, b: VocItem) =>
  VOC_ITEM_STATUS.indexOf(a.status) - VOC_ITEM_STATUS.indexOf(b.status) ||
  (a.state ? STATE_RANK[a.state] : 9) - (b.state ? STATE_RANK[b.state] : 9) ||
  (b.impact?.amount.cny ?? -1) - (a.impact?.amount.cny ?? -1) ||
  b.updatedAt.localeCompare(a.updatedAt);

/** 键对得上的事项（含产品合并前按规格行建的） */
const sameKey = async (merchantId: string, key: string, ex: Executor = db()) => inArray(I.key, keyAliases(await productRoots(merchantId, ex), key));

/** 这个键最近的一件：未关闭的优先，其次最近更新的；范围外为 null */
export async function itemForKey(scope: VocScope, key: string, viewer: Viewer | null = null): Promise<VocItem | null> {
  const rows = await db().select().from(I).where(and(eq(I.merchantId, scope.merchantId), await sameKey(scope.merchantId, key))).orderBy(desc(I.updatedAt));
  const r = rows.filter((x) => visibleTo(scope, x.shopIds)).sort((a, b) => Number(OPEN.includes(b.status)) - Number(OPEN.includes(a.status)))[0];
  if (!r) return null;
  return toItem(r, await memberNames([r.assigneeId]), viewer);
}

// ---------- 查 ----------

export type VocItemQuery = { status?: VocItemStatus[]; team?: VocTeam; assignee?: string; week?: string };

/** API-VOC-029：counts 按状态数（不受状态筛选，受团队、负责人筛选） */
export async function listVocItems(ctx: MemberContext, q: VocItemQuery): Promise<VocItemList> {
  const scope = vocScope(ctx);
  const assignee = q.assignee === "me" ? ctx.membership.id : q.assignee;
  const rows = (
    await db()
      .select()
      .from(I)
      .where(and(eq(I.merchantId, scope.merchantId), q.team ? eq(I.team, q.team) : undefined, assignee ? eq(I.assigneeId, assignee) : undefined, q.week ? and(lte(I.firstWeek, q.week), sql`${I.lastWeek} >= ${q.week}`) : undefined))
  ).filter((r) => visibleTo(scope, r.shopIds));
  const counts = Object.fromEntries(VOC_ITEM_STATUS.map((s) => [s, rows.filter((r) => r.status === s).length])) as Record<VocItemStatus, number>;
  const picked = q.status?.length ? rows.filter((r) => q.status!.includes(r.status)) : rows;
  const names = await memberNames(picked.map((r) => r.assigneeId));
  const viewer = { id: ctx.membership.id, role: ctx.membership.role };
  return { items: picked.map((r) => toItem(r, names, viewer)).sort(sortItems), counts };
}

async function visibleRow(scope: VocScope, id: string): Promise<ItemRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [r] = await db().select().from(I).where(and(eq(I.id, id), eq(I.merchantId, scope.merchantId))).limit(1);
  if (!r || !visibleTo(scope, r.shopIds)) throw notFound("这件事不存在，或不在你负责的店铺范围里。");
  return r;
}

async function eventsOf(itemId: string): Promise<VocItemEvent[]> {
  const rows = await db().select().from(E).where(eq(E.itemId, itemId)).orderBy(E.createdAt, E.id);
  const names = await memberNames(rows.map((r) => r.by));
  return rows.map((r) => ({ id: r.id, type: r.type as VocItemEvent["type"], by: r.by ? (names.get(r.by) ?? "已移除的成员") : null, at: r.createdAt.toISOString(), text: String(r.data?.text ?? "") }));
}

/** API-VOC-031 */
export async function getVocItem(ctx: MemberContext, id: string): Promise<VocItemDetail> {
  const scope = vocScope(ctx);
  const r = await visibleRow(scope, id);
  return detail(r, { id: ctx.membership.id, role: ctx.membership.role });
}

async function detail(r: ItemRow, viewer: Viewer | null): Promise<VocItemDetail> {
  const [names, events] = await Promise.all([memberNames([r.assigneeId]), eventsOf(r.id)]);
  return { ...toItem(r, names, viewer), events };
}

async function addEvent(tx: Executor, r: Pick<ItemRow, "id" | "merchantId">, type: VocItemEvent["type"], by: string | null, text: string, data: Record<string, unknown> = {}, at?: Date) {
  // 时间一律取应用这边的钟：和库的 now() 混用时，两边差几秒就会把记录顺序排错
  const [e] = await tx.insert(E).values({ merchantId: r.merchantId, itemId: r.id, type, by, data: { text, ...data }, createdAt: at ?? new Date() }).returning();
  return e;
}

// ---------- 建 ----------

async function contactOf(merchantId: string, team: VocTeam, tx: Executor = db()): Promise<string | null> {
  const [c] = await tx.select({ name: schema.vocTeamContact.name }).from(schema.vocTeamContact).where(and(eq(schema.vocTeamContact.merchantId, merchantId), eq(schema.vocTeamContact.team, team))).limit(1);
  return c?.name ?? null;
}

/** 一个候选（来自引擎的一行）：建事项或刷新事项要用的全部 */
export type Candidate = {
  key: string;
  kind: ItemRow["kind"];
  state: NonNullable<ItemRow["state"]>;
  title: string;
  team: VocTeam;
  categoryId: string | null;
  productId: string | null;
  measure: VocMeasure;
  snapshot: NonNullable<ItemRow["snapshot"]>;
  shopIds: string[];
  /** 本期涉及金额（人民币，排序用）；算不了为 null */
  amount: number | null;
  segments: Labeled[];
  hints: string[];
};

/** 引擎里一行 → 候选 */
async function candidateOf(e: Engine, key: string, kind: Candidate["kind"], state: Candidate["state"]): Promise<Candidate | null> {
  const def = e.defOf(key);
  if (!def) return null;
  const impact = await e.loadImpact();
  const row = e.rowOf(def, impact, new Map(), false);
  const segments = e.periodSegs(def);
  const shopName = (id: string) => e.shopById.get(id)?.name ?? "";
  const [quote] = await quoteRefs(e.scope, segments, 1, shopName);
  const sp = e.spikes.get(key);
  const hints: string[] = [];
  if (sp?.spread?.column) hints.push(`整列偏高：${sp.spread.of} 个产品里 ${sp.spread.up} 个一起升`);
  if (sp?.peers && !sp.peers.up) hints.push("同类目其他型号没有一起升");
  const h = e.high.get(key);
  if (h) hints.push(`同类目其他型号平均 ${h.peer}‰`);
  const handed = segments.filter((s) => s.handedOff).length;
  if (sp?.handoff && sp.handoff.base !== null && segments.length && handed / segments.length - sp.handoff.base >= 0.1) hints.push("转人工比平时高 10 个百分点以上，AI 可能答不上来");
  return {
    key,
    kind,
    state,
    title: row.name,
    team: row.team ?? "ops",
    categoryId: row.categoryId,
    productId: row.productId,
    measure: row.measure,
    snapshot: { impact: row.impact, trend: row.trend, quote: quote ?? null },
    shopIds: [...new Set(segments.map((s) => s.shopId))],
    amount: row.impact && row.impact.reliability !== "none" ? row.impact.amount.cny : null,
    segments,
    hints,
  };
}

/**
 * 某一周（周一）自动建事项的候选，全部店铺口径：突增（确认、观察）和持续偏高。
 * 机会类（需求、功能、顾虑）不自动建，由人在周简报或分析里点「加入跟进」
 */
export async function weekCandidates(scope: VocScope, monday: string, now = new Date()): Promise<Candidate[]> {
  const e = await buildEngine(scope, weekRange(scope.tz, monday, now), {}, now);
  const out: Candidate[] = [];
  for (const [key, sp] of e.spikes) {
    const c = await candidateOf(e, key, "spike", sp.state);
    if (c) out.push(c);
  }
  for (const key of e.high.keys()) {
    const c = await candidateOf(e, key, "high", "high");
    if (c) out.push(c);
  }
  return out;
}

/** 一件新事项的标题：之前处理过的同一个键在名称后面标注，由页面按 previousId 显示「处理过」 */
async function insertItem(tx: Executor, merchantId: string, c: Candidate, week: string, by: string | null, previousId: string | null): Promise<ItemRow> {
  const [r] = await tx
    .insert(I)
    .values({
      merchantId,
      key: c.key,
      kind: c.kind,
      categoryId: c.categoryId,
      productId: c.productId,
      title: c.title,
      team: c.team,
      contact: await contactOf(merchantId, c.team, tx),
      state: c.state,
      firstWeek: week,
      lastWeek: week,
      found: c.measure,
      latest: c.measure,
      snapshot: c.snapshot,
      shopIds: c.shopIds,
      previousId,
      createdBy: by,
    })
    .returning();
  return r;
}

/** 同键最近一件已处理过的（已解决、已复盘） */
async function previousOf(tx: Executor, merchantId: string, key: string): Promise<string | null> {
  const [p] = await tx
    .select({ id: I.id })
    .from(I)
    .where(and(eq(I.merchantId, merchantId), await sameKey(merchantId, key, tx), inArray(I.status, ["resolved", "reviewed"])))
    .orderBy(desc(I.updatedAt))
    .limit(1);
  return p?.id ?? null;
}

/**
 * 周一任务：按候选建或刷新事项。同一周重跑不重复（lastWeek 已是这周的跳过）。
 * 返回要发「确认突增」通知的事项：新建的确认突增，和由观察升为确认的
 */
export async function syncItems(merchantId: string, monday: string, candidates: Candidate[], now = new Date()): Promise<ItemRow[]> {
  const notifyList: ItemRow[] = [];
  const roots = await productRoots(merchantId);
  for (const c of candidates) {
    await db().transaction(async (tx) => {
      const [open] = await tx.select().from(I).where(and(eq(I.merchantId, merchantId), inArray(I.key, keyAliases(roots, c.key)), inArray(I.status, OPEN))).limit(1);
      const text = `${monday} 那周：${figure(c.measure)}`;
      if (!open) {
        const r = await insertItem(tx, merchantId, c, monday, null, await previousOf(tx, merchantId, c.key));
        await addEvent(tx, r, "detected", null, `${c.state === "confirm" ? "确认突增" : c.state === "observe" ? "观察中" : c.state === "high" ? "持续偏高" : "机会"}，${text}`, { week: monday }, now);
        if (c.state === "confirm") notifyList.push(r);
        return;
      }
      if (open.lastWeek >= monday) return;
      const upgraded = open.state !== "confirm" && c.state === "confirm";
      const [r] = await tx
        .update(I)
        .set({
          lastWeek: monday,
          hitWeeks: open.hitWeeks + 1,
          latest: c.measure,
          snapshot: c.snapshot,
          state: upgraded || open.state !== "confirm" ? c.state : open.state,
          shopIds: [...new Set([...open.shopIds, ...c.shopIds])],
          updatedAt: now,
        })
        .where(eq(I.id, open.id))
        .returning();
      await addEvent(tx, r, "hit", null, `又达到了，${text}`, { week: monday }, now);
      if (upgraded) {
        await addEvent(tx, r, "upgraded", null, "连续 2 周达到，升为确认突增", { week: monday }, now);
        notifyList.push(r);
      }
    });
  }
  return notifyList;
}

/** 收件人：管理员，加负责店铺和事项有交集的组长 */
async function recipientsOf(merchantId: string, shopIds: string[]): Promise<string[]> {
  const leads = await db()
    .selectDistinct({ id: schema.membership.id })
    .from(schema.membership)
    .innerJoin(schema.membershipShop, eq(schema.membershipShop.membershipId, schema.membership.id))
    .where(and(eq(schema.membership.merchantId, merchantId), eq(schema.membership.role, "lead"), eq(schema.membership.status, "active"), shopIds.length ? inArray(schema.membershipShop.shopId, shopIds) : sql`false`));
  return [...new Set([...(await admins(merchantId)), ...leads.map((l) => l.id)])];
}

/** 确认突增的通知：标题带交给谁、对接人和「待认领」，链接到事项 */
export async function notifyConfirmed(merchantId: string, monday: string, rows: ItemRow[]): Promise<number> {
  let n = 0;
  for (const r of rows) {
    const ids = await recipientsOf(merchantId, r.shopIds);
    n += ids.length;
    const who = `交给${VOC_TEAM_LABEL[r.team]}${r.contact ? `（${r.contact}）` : ""}`;
    await notify({
      merchantId,
      membershipIds: ids,
      event: "voc_spike",
      title: `确认突增：${r.title} · ${who} · ${r.assigneeId ? "处理中" : "待认领"}`,
      body: `${monday} 这周 ${figure(r.latest)}`,
      link: href(r.id),
      dedupeKey: `voc_spike:${monday}:${r.key}`,
    });
  }
  return n;
}

// ---------- 回看与提醒 ----------

/** 解决那天之后的第一个周一（解决当天是周一也从下周一起：那周不是完整的处理后） */
function firstMondayAfter(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return plusDays(day, ((8 - wd) % 7) || 7);
}

/** 解决满 VOC_REVIEW.weeks 个完整周的事项回看一次：有效、又升了、不明显 */
export async function reviewDue(merchant: { id: string; timezone: string }, now = new Date()): Promise<number> {
  const scope: VocScope = { merchantId: merchant.id, tz: merchant.timezone, shopIds: null };
  const today = dayIn(merchant.timezone, now);
  const due = await db().select().from(I).where(and(eq(I.merchantId, merchant.id), eq(I.status, "resolved")));
  let n = 0;
  for (const r of due) {
    if (!r.resolvedAt) continue;
    const start = firstMondayAfter(dayIn(merchant.timezone, r.resolvedAt));
    const end = plusDays(start, 7 * VOC_REVIEW.weeks - 1);
    // 下单率、一次解决要多等 7 天才知道结果
    if ((LATE.has(r.kind) ? plusDays(end, 7) : end) >= today) continue;
    if (PLAIN.has(r.kind)) {
      n += await reviewPlain(scope, r, start, end, now);
      continue;
    }
    const e = await buildEngine(scope, (await import("./date-period")).datesRange(merchant.timezone, start, end, now), {}, now);
    const def = e.defOf(r.key);
    const row = def ? e.rowOf(def, null, new Map(), false) : null;
    const base = r.found.base;
    const sameBasis = row !== null && row.measure.basis === r.found.basis;
    const after = sameBasis ? row.measure.value : null;
    const weeks = row?.trend.slice(-VOC_REVIEW.weeks) ?? [];
    const hit = sameBasis && weeks.some((t) => t.line !== null && t.count >= VOC_SPIKE.minCount && (r.found.basis === "rate" ? (t.rate ?? 0) : t.count) >= t.line);
    const result: "effective" | "relapsed" | "unclear" = hit ? "relapsed" : after !== null && base !== null && after <= base * VOC_REVIEW.effectiveMultiple ? "effective" : "unclear";
    const unit = r.found.basis === "rate" ? "‰" : " 段";
    const review = { result, before: r.found.value, after, base, at: now.toISOString() };
    const text =
      result === "effective"
        ? `处理后回到了平时水平：${r.found.value}${unit} → ${after}${unit}`
        : result === "relapsed"
          ? `处理后又升了：解决后 ${VOC_REVIEW.weeks} 周里仍达到突增线`
          : "变化不明显";
    const upd = await db().transaction(async (tx) => {
      const [u] = await tx
        .update(I)
        .set(result === "relapsed" ? { status: "doing", relapsed: true, review, updatedAt: now } : { status: "reviewed", review, updatedAt: now })
        .where(and(eq(I.id, r.id), eq(I.status, "resolved")))
        .returning();
      if (!u) return null;
      await addEvent(tx, u, "reviewed", null, text, { result }, now);
      return u;
    });
    if (!upd) continue;
    n += 1;
    if (result === "unclear") continue;
    const to = result === "relapsed" ? [...(await admins(merchant.id)), ...(r.assigneeId ? [r.assigneeId] : [])] : r.assigneeId ? [r.assigneeId] : [];
    await notify({ merchantId: merchant.id, membershipIds: to, event: "voc_item", title: `${r.title}${result === "effective" ? "处理后回到了平时水平" : "处理后又升了"}`, body: text, link: href(r.id), dedupeKey: `voc_item:review:${r.id}` });
  }
  return n;
}

/** 不按突增线回看的事项：需求、功能、顾虑、痛点、场景、竞品、购买环节、一次解决 */
const PLAIN = new Set<ItemRow["kind"]>(["need", "feature", "concern", "scene", "rival", "stage", "solve", "pain"]);
const LATE = new Set<ItemRow["kind"]>(["scene", "solve"]);

/** 处理前后各 2 周的同一个数：比例看高没高，段数看少没少；处理前样本不够的不判 */
export function plainResult(kind: "pct" | "count", before: { value: number | null; n: number }, after: { value: number | null; n: number }): "effective" | "unclear" {
  if (before.value === null || after.value === null || before.n < VOC_REVIEW_PLAIN.min) return "unclear";
  if (kind === "pct") return after.n >= VOC_REVIEW_PLAIN.min && after.value - before.value >= VOC_REVIEW_PLAIN.upPp ? "effective" : "unclear";
  return after.value <= before.value * (1 - VOC_REVIEW_PLAIN.lessBy) ? "effective" : "unclear";
}

/** 处理前 = 解决那周之前的 2 个整周，处理后 = 解决那周之后的 2 个整周 */
async function reviewPlain(scope: VocScope, r: ItemRow, start: string, end: string, now: Date): Promise<number> {
  const { datesRange } = await import("./date-period");
  const measure = async (from: string, to: string) => {
    const e = await buildEngine(scope, datesRange(scope.tz, from, to, now), {}, now);
    await e.loadFor([r.key]);
    const def = e.defOf(r.key);
    const m = def && e.rowOf(def, null, new Map(), false).measure;
    if (!m) return { basis: "count" as const, value: null, n: 0 };
    return m.basis === "pct" ? { basis: "pct" as const, value: m.value, n: m.n ?? 0 } : { basis: "count" as const, value: Math.round((m.count / VOC_REVIEW.weeks) * 10) / 10, n: m.count };
  };
  const days = 7 * VOC_REVIEW.weeks;
  const [before, after] = await Promise.all([measure(plusDays(start, -7 - days), plusDays(start, -8)), measure(start, end)]);
  const result = plainResult(after.basis === "pct" || before.basis === "pct" ? "pct" : "count", before, after);
  const unit = before.basis === "pct" ? "%" : " 段/周";
  const text = before.value === null || after.value === null ? "处理前后的会话不够，比不出来" : `处理前 2 周 ${before.value}${unit}，处理后 2 周 ${after.value}${unit}，${result === "effective" ? "有改善" : before.n < VOC_REVIEW_PLAIN.min ? "样本少，不下结论" : "没有明显变化"}`;
  const done = await db().transaction(async (tx) => {
    const [u] = await tx.update(I).set({ status: "reviewed", review: { result, before: before.value, after: after.value, base: null, at: now.toISOString() }, updatedAt: now }).where(and(eq(I.id, r.id), eq(I.status, "resolved"))).returning();
    if (!u) return false;
    await addEvent(tx, u, "reviewed", null, text, { result }, now);
    return true;
  });
  if (!done) return 0;
  if (result === "effective" && r.assigneeId) await notify({ merchantId: r.merchantId, membershipIds: [r.assigneeId], event: "voc_item", title: `${r.title}处理后有改善`, body: text, link: href(r.id), dedupeKey: `voc_item:review:${r.id}` });
  return 1;
}

/** 确认突增建的事项 VOC_STALE_DAYS 个自然日没人认领：提醒管理员一次 */
export async function remindStale(merchantId: string, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - VOC_STALE_DAYS * DAY);
  const rows = await db()
    .select()
    .from(I)
    .where(and(eq(I.merchantId, merchantId), eq(I.status, "new"), eq(I.state, "confirm"), isNull(I.staleNotifiedAt), lte(I.createdAt, before)));
  if (!rows.length) return 0;
  const to = await admins(merchantId);
  for (const r of rows) {
    const done = await db().transaction(async (tx) => {
      const [u] = await tx.update(I).set({ staleNotifiedAt: now }).where(and(eq(I.id, r.id), isNull(I.staleNotifiedAt))).returning();
      if (!u) return false;
      await addEvent(tx, u, "stale", null, `${VOC_STALE_DAYS} 天没人认领，已提醒管理员`, {}, now);
      return true;
    });
    if (done) await notify({ merchantId, membershipIds: to, event: "voc_item_stale", title: `${VOC_STALE_DAYS} 天没人认领：${r.title}`, body: `交给${VOC_TEAM_LABEL[r.team]}${r.contact ? `（${r.contact}）` : ""}`, link: href(r.id), dedupeKey: `voc_item_stale:${r.id}` });
  }
  return rows.length;
}

// ---------- 首屏三件事（线 B 的事实包用） ----------

export type TopItem = { rank: number; item: VocItem; reason: string; hints: string[]; segments: Labeled[] };

/**
 * §6.4 最该处理的几件：那一周达到过的未关闭事项，数字按查看范围重算；样本少的不进。
 * 先按判定分档（确认突增 > 观察中 > 持续偏高 > 机会），同档按涉及金额（算不了的排后面，彼此按段数）
 */
export async function topItems(scope: VocScope, monday: string, team: VocTeam | null, opts: { now?: Date; viewer?: Viewer | null; limit?: number } = {}): Promise<TopItem[]> {
  const now = opts.now ?? new Date();
  const rows = (
    await db()
      .select()
      .from(I)
      .where(and(eq(I.merchantId, scope.merchantId), inArray(I.status, OPEN), eq(I.lastWeek, monday), team ? eq(I.team, team) : undefined))
  ).filter((r) => r.state !== null && visibleTo(scope, r.shopIds));
  if (!rows.length) return [];
  const spikeE = await buildEngine(scope, weekRange(scope.tz, monday, now), {}, now);
  const needChance = rows.some((r) => r.state === "chance");
  const chanceE = needChance ? await buildEngine(scope, (await import("./date-period")).datesRange(scope.tz, plusDays(monday, -21), plusDays(monday, 6), now), {}, now) : null;
  if (chanceE) await chanceE.loadFor(rows.map((r) => r.key));
  const names = await memberNames(rows.map((r) => r.assigneeId));
  const list: Array<{ r: ItemRow; c: Candidate }> = [];
  for (const r of rows) {
    const e = r.state === "chance" ? chanceE! : spikeE;
    const c = await candidateOf(e, r.key, r.kind, r.state!);
    if (!c || c.measure.reliability === "low") continue;
    list.push({ r, c });
  }
  const tier = (x: { r: ItemRow }) => STATE_RANK[x.r.state!];
  list.sort((a, b) => tier(a) - tier(b) || (a.c.amount === null ? 1 : 0) - (b.c.amount === null ? 1 : 0) || (b.c.amount ?? 0) - (a.c.amount ?? 0) || b.c.measure.count - a.c.measure.count);
  const label = { confirm: "确认突增", observe: "观察中", high: "持续偏高", chance: "机会" } as const;
  return list.slice(0, opts.limit ?? VOC_TOP_ITEMS).map((x, i) => {
    const sameTier = list.filter((y) => tier(y) === tier(x));
    const pos = sameTier.indexOf(x) + 1;
    const reason = x.c.amount === null ? `${label[x.r.state!]}里按段数排第 ${pos}` : pos === 1 ? `${label[x.r.state!]}里涉及金额最高` : `${label[x.r.state!]}里涉及金额第 ${pos}`;
    const item = toItem({ ...x.r, latest: x.c.measure, snapshot: x.c.snapshot }, names, opts.viewer ?? null);
    return { rank: i + 1, item, reason, hints: x.c.hints, segments: x.c.segments };
  });
}

// ---------- 改 ----------

type Patch = z.infer<typeof vocItemPatch>;

/** 能指派的人：本商户启用的组长或管理员 */
async function assignable(merchantId: string, id: string): Promise<string | null> {
  const [m] = await db()
    .select({ id: schema.membership.id, name: schema.user.name })
    .from(schema.membership)
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(schema.membership.id, id), eq(schema.membership.merchantId, merchantId), eq(schema.membership.status, "active"), inArray(schema.membership.role, ["admin", "lead"])))
    .limit(1);
  return m?.name ?? null;
}

const ALLOWED: Record<Patch["action"], VocItemStatus[]> = {
  claim: ["new"],
  assign: ["new", "doing"],
  edit: ["new", "doing", "resolved", "reviewed", "dismissed"],
  resolve: ["new", "doing"],
  dismiss: ["new", "doing"],
  reopen: ["resolved", "reviewed", "dismissed"],
};

/** API-VOC-032：状态机见文件头；认领、重新打开组长和管理员都能做，其余要负责人或管理员 */
export async function patchVocItem(ctx: MemberContext, id: string, body: Patch, now = new Date()): Promise<VocItemDetail> {
  const scope = vocScope(ctx);
  const r = await visibleRow(scope, id);
  const me = ctx.membership.id;
  const isAdmin = ctx.membership.role === "admin";
  if (body.action !== "claim" && body.action !== "reopen" && !isAdmin && r.assigneeId !== me) throw forbidden("只有负责人或管理员能改这件事。", "voc_item_forbidden");
  if (!ALLOWED[body.action].includes(r.status)) throw conflict(`这件事现在是「${r.status}」，不能这样操作，请刷新后再看。`, undefined, "voc_item_state");
  const actor: Actor = ctx.actor;
  let notifyTo: { id: string; text: string } | null = null;
  const set: Partial<ItemRow> = { updatedAt: now };
  let event: { type: VocItemEvent["type"]; text: string } = { type: "note", text: "" };
  switch (body.action) {
    case "claim":
      Object.assign(set, { assigneeId: me, status: "doing" });
      event = { type: "claimed", text: `${ctx.user.name} 认领` };
      break;
    case "assign": {
      if (!body.assigneeId) throw validation("请选要转给谁。", { assigneeId: "必填" });
      const name = await assignable(scope.merchantId, body.assigneeId);
      if (!name) throw validation("只能转给本商户启用的组长或管理员。", { assigneeId: "不能转给这个人" });
      Object.assign(set, { assigneeId: body.assigneeId, status: "doing" });
      event = { type: "assigned", text: `${ctx.user.name} 转给 ${name}` };
      if (body.assigneeId !== me) notifyTo = { id: body.assigneeId, text: `${ctx.user.name} 把「${r.title}」转给你` };
      break;
    }
    case "edit": {
      if (body.team === undefined && body.contact === undefined) throw validation("没有要改的内容。");
      if (body.team !== undefined) set.team = body.team;
      if (body.contact !== undefined) set.contact = body.contact || null;
      const team = body.team ?? r.team;
      const contact = body.contact !== undefined ? body.contact || null : r.contact;
      event = { type: "team", text: `改为交给${VOC_TEAM_LABEL[team]}${contact ? `，对接人 ${contact}` : ""}` };
      break;
    }
    case "resolve":
      if (!body.resolution) throw validation("请写做了什么。", { resolution: "必填" });
      Object.assign(set, { status: "resolved", resolution: body.resolution, resolvedAt: now, assigneeId: r.assigneeId ?? me });
      event = { type: "resolved", text: `标已解决：${body.resolution}` };
      break;
    case "dismiss":
      if (!body.reason) throw validation("请选为什么不处理。", { reason: "必填" });
      if (body.reason === "other" && !body.note) throw validation("选了「其他」要写一句理由。", { note: "必填" });
      Object.assign(set, { status: "dismissed", dismiss: { reason: body.reason, note: body.note || null } });
      event = { type: "dismissed", text: `不处理：${VOC_DISMISS_LABEL[body.reason]}${body.note ? `，${body.note}` : ""}` };
      break;
    case "reopen": {
      const [other] = await db().select({ id: I.id }).from(I).where(and(eq(I.merchantId, scope.merchantId), await sameKey(scope.merchantId, r.key), inArray(I.status, OPEN))).limit(1);
      if (other) throw conflict("同一个问题已经有一件未关闭的事项，请在那一件里跟进。", { itemId: other.id }, "voc_item_state");
      Object.assign(set, { status: "doing", assigneeId: r.assigneeId ?? me });
      event = { type: "reopened", text: `${ctx.user.name} 重新打开` };
      break;
    }
  }
  const updated = await db().transaction(async (tx) => {
    const [u] = await tx
      .update(I)
      .set(set)
      .where(and(eq(I.id, r.id), eq(I.status, r.status)))
      .returning();
    if (!u) throw conflict("这件事刚被别人改过，请刷新后再看。", undefined, "voc_item_state");
    await addEvent(tx, u, event.type, me, event.text);
    if (body.action === "resolve" && body.annotate) {
      await tx.insert(schema.vocAnnotation).values({ merchantId: scope.merchantId, day: body.annotate.day, label: body.annotate.label, productId: r.productId, market: r.key.startsWith("mcell:") ? r.key.split(":")[2] : null, createdBy: me });
    }
    await audit(actor, { module: "reception", action: `voc_item_${body.action}`, summary: `买家之声事项「${r.title}」：${event.text}`, targetType: "voc_item", targetId: r.id, data: { status: u.status } }, tx);
    return u;
  });
  if (notifyTo) await notify({ merchantId: scope.merchantId, membershipIds: [notifyTo.id], event: "voc_item", title: notifyTo.text, link: href(r.id), dedupeKey: `voc_item:assign:${r.id}:${now.getTime()}` });
  return detail(updated, { id: me, role: ctx.membership.role });
}

/** API-VOC-033 */
export async function addVocItemNote(ctx: MemberContext, id: string, body: z.infer<typeof vocItemNote>): Promise<VocItemEvent> {
  const scope = vocScope(ctx);
  const r = await visibleRow(scope, id);
  const e = await db().transaction(async (tx) => {
    const ev = await addEvent(tx, r, "note", ctx.membership.id, body.text);
    await tx.update(I).set({ updatedAt: new Date() }).where(eq(I.id, r.id));
    await audit(ctx.actor, { module: "reception", action: "voc_item_note", summary: `买家之声事项「${r.title}」写了备注`, targetType: "voc_item", targetId: r.id }, tx);
    return ev;
  });
  return { id: e.id, type: "note", by: ctx.user.name, at: e.createdAt.toISOString(), text: body.text };
}

/**
 * API-VOC-030：手动加入跟进。键指的东西要存在；同键已有未关闭的直接返回那一件（created = false）。
 * 数字按最近一个完整周、全部店铺口径定格（机会类、购买环节、一次解决按近 4 周）
 */
export async function createVocItem(ctx: MemberContext, body: z.infer<typeof vocItemCreate>, now = new Date()): Promise<{ item: VocItemDetail; created: boolean }> {
  const scope = vocScope(ctx);
  const viewer = { id: ctx.membership.id, role: ctx.membership.role };
  const [open] = await db().select().from(I).where(and(eq(I.merchantId, scope.merchantId), await sameKey(scope.merchantId, body.key), inArray(I.status, OPEN))).limit(1);
  if (open) {
    if (!visibleTo(scope, open.shopIds)) throw notFound("这件事不存在，或不在你负责的店铺范围里。");
    return { item: await detail(open, viewer), created: false };
  }
  const { completeWeeks } = await import("./calc");
  const monday = completeWeeks(scope.tz, 1, now)[0].start;
  const [prefix] = body.key.split(":");
  const chance = ["need", "feature", "concern", "scene", "rival", "pain"].includes(prefix);
  const recent = chance || prefix === "stage" || prefix === "once";
  const all: VocScope = { ...scope, shopIds: null };
  const range = recent ? (await import("./date-period")).datesRange(scope.tz, plusDays(monday, -21), plusDays(monday, 6), now) : weekRange(scope.tz, monday, now);
  const e = await buildEngine(all, range, {}, now);
  await e.loadFor([body.key]);
  const kind: Candidate["kind"] = prefix === "once" ? "solve" : recent ? (prefix as Candidate["kind"]) : "manual";
  const c = await candidateOf(e, body.key, kind, "chance");
  if (!c) throw notFound("要跟进的这一项不存在，请刷新后重选。");
  // 范围里没有这类会话时，记成查看人负责的店铺，保证他自己看得到
  if (!c.shopIds.length) c.shopIds = scope.shopIds ?? [];
  const r = await db().transaction(async (tx) => {
    const row = await insertItem(tx, scope.merchantId, { ...c }, monday, ctx.membership.id, await previousOf(tx, scope.merchantId, body.key));
    const [u] = await tx.update(I).set({ state: chance ? "chance" : null }).where(eq(I.id, row.id)).returning();
    await addEvent(tx, u, "detected", ctx.membership.id, `${ctx.user.name} 加入跟进：${figure(c.measure)}`, { week: monday });
    if (body.note) await addEvent(tx, u, "note", ctx.membership.id, body.note);
    await audit(ctx.actor, { module: "reception", action: "voc_item_create", summary: `买家之声：「${c.title}」加入跟进`, targetType: "voc_item", targetId: u.id, data: { key: body.key } }, tx);
    return u;
  });
  return { item: await detail(r, viewer), created: true };
}

/** 事项记录里记一条「出专题」「分享」（突增专题、分享那边调） */
export async function noteItemEvent(merchantId: string, key: string, type: "report" | "shared", by: string | null, text: string, reportId?: string): Promise<void> {
  const [open] = await db().select().from(I).where(and(eq(I.merchantId, merchantId), await sameKey(merchantId, key), inArray(I.status, OPEN))).limit(1);
  if (!open) return;
  await db().transaction(async (tx) => {
    if (reportId) await tx.update(I).set({ reportId, updatedAt: new Date() }).where(eq(I.id, open.id));
    await addEvent(tx, open, type, by, text);
  });
}

/** 侧栏角标：待认领的确认突增事项数（组长只算有交集的） */
export async function unclaimedConfirmed(scope: VocScope): Promise<number> {
  const rows = await db().select({ shopIds: I.shopIds }).from(I).where(and(eq(I.merchantId, scope.merchantId), eq(I.status, "new"), eq(I.state, "confirm")));
  return rows.filter((r) => visibleTo(scope, r.shopIds)).length;
}

/** 今日看板：未关闭与其中待认领的件数，和排在前面的几件 */
export async function itemsSummary(scope: VocScope): Promise<{ open: number; unclaimed: number; top: Array<{ title: string; team: string; status: VocItemStatus; href: string }> }> {
  const rows = (await db().select().from(I).where(and(eq(I.merchantId, scope.merchantId), inArray(I.status, OPEN)))).filter((r) => visibleTo(scope, r.shopIds));
  const names = await memberNames([]);
  const items = rows.map((r) => toItem(r, names, null)).sort(sortItems);
  return {
    open: rows.length,
    unclaimed: rows.filter((r) => r.status === "new").length,
    top: items.filter((x) => x.state !== null).slice(0, VOC_TOP_ITEMS).map((x) => ({ title: x.title, team: VOC_TEAM_LABEL[x.team], status: x.status, href: x.href })),
  };
}

/** 周简报存下的事项换成现在的状态、负责人与按查看人算的权限（数字仍是生成那一刻的）；查看人范围外的不在返回里 */
export async function liveItems(scope: VocScope, items: VocItem[], viewer: Viewer): Promise<Map<string, VocItem>> {
  if (!items.length) return new Map();
  const rows = (await db().select().from(I).where(and(eq(I.merchantId, scope.merchantId), inArray(I.id, items.map((x) => x.id))))).filter((r) => visibleTo(scope, r.shopIds));
  const names = await memberNames(rows.map((r) => r.assigneeId));
  const out = new Map<string, VocItem>();
  for (const r of rows) {
    const now = toItem(r, names, viewer);
    const kept = items.find((x) => x.id === r.id)!;
    out.set(r.id, { ...kept, status: now.status, assignee: now.assignee, resolution: now.resolution, resolvedAt: now.resolvedAt, review: now.review, dismiss: now.dismiss, updatedAt: now.updatedAt, can: now.can });
  }
  return out;
}

/** 本周视图 W8 跟进进度：待认领、处理中、解决后待回看的件数，和最近 3 条状态变化（组长只算有交集的；team 给了只算交给这个团队的） */
export async function followOf(scope: VocScope, team: VocTeam | null): Promise<{ unclaimed: number; doing: number; awaitingReview: number; recent: Array<{ title: string; text: string; at: string }> }> {
  const rows = (await db().select().from(I).where(and(eq(I.merchantId, scope.merchantId), team ? eq(I.team, team) : undefined))).filter((r) => visibleTo(scope, r.shopIds));
  const title = new Map(rows.map((r) => [r.id, r.title]));
  const events = rows.length
    ? await db()
        .select({ itemId: E.itemId, data: E.data, at: E.createdAt })
        .from(E)
        .where(and(eq(E.merchantId, scope.merchantId), inArray(E.itemId, [...title.keys()]), inArray(E.type, ["claimed", "assigned", "resolved", "reviewed", "dismissed", "reopened"])))
        .orderBy(desc(E.createdAt))
        .limit(3)
    : [];
  return {
    unclaimed: rows.filter((r) => r.status === "new").length,
    doing: rows.filter((r) => r.status === "doing").length,
    awaitingReview: rows.filter((r) => r.status === "resolved").length,
    recent: events.map((e) => ({ title: title.get(e.itemId)!, text: String(e.data?.text ?? ""), at: e.at.toISOString() })),
  };
}

// ---------- 团队对接人 ----------

export async function listTeamContacts(ctx: MemberContext): Promise<{ items: VocTeamContact[] }> {
  const scope = vocScope(ctx);
  const rows = await db().select().from(schema.vocTeamContact).where(eq(schema.vocTeamContact.merchantId, scope.merchantId));
  const teams = Object.keys(VOC_TEAM_LABEL) as VocTeam[];
  return { items: teams.map((team) => ({ team, name: rows.find((r) => r.team === team)?.name ?? null, note: rows.find((r) => r.team === team)?.note ?? null })) };
}

export async function saveTeamContacts(ctx: MemberContext, body: { items: VocTeamContact[] }): Promise<{ items: VocTeamContact[] }> {
  vocScope(ctx);
  if (ctx.membership.role !== "admin") throw forbidden("只有管理员能改团队对接人。", "voc_contact_forbidden");
  const T = schema.vocTeamContact;
  await db().transaction(async (tx) => {
    for (const it of body.items) {
      const set = { name: it.name || null, note: it.note || null, updatedBy: ctx.membership.id, updatedAt: new Date() };
      await tx.insert(T).values({ merchantId: ctx.merchant.id, team: it.team, ...set }).onConflictDoUpdate({ target: [T.merchantId, T.team], set });
    }
    await audit(ctx.actor, { module: "reception", action: "voc_contacts_set", summary: `买家之声团队对接人：${body.items.map((i) => `${VOC_TEAM_LABEL[i.team]} ${i.name ?? "（空）"}`).join("、")}`, targetType: "merchant", targetId: ctx.merchant.id }, tx);
  });
  return listTeamContacts(ctx);
}
