// 假数据自洽（INV-VOC-DRILL 的假数据版）：页面上能点的段数，等于点进去的原话列表头上的「计入 N 段」。
// 接口到位、删掉 fixtures/ 时这份测试一起删，同一条不变量由接口的测试保证。
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { VocSegmentList } from "@/contracts/voc";
import type { VocAskAnswer, VocBrief } from "@/contracts/voc-ai";
import type { VocIssueList, VocIssueRow } from "@/contracts/voc-v2";
import { overviewQs, segmentsQs, weekRange, type Evidence } from "../voc-lib";
import { fixtureApi } from "./server";

const BASE = "/api/v1/voc";

beforeAll(() => {
  // 假数据每次请求故意等 120ms，测试里不等
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => {
    queueMicrotask(fn);
    return 0;
  }) as never);
});
afterAll(() => vi.restoreAllMocks());

const counted = async (q: Parameters<typeof segmentsQs>[0], e: Evidence) => (await fixtureApi.get<VocSegmentList>(`${BASE}/segments?${segmentsQs(q, e)}`)).counted;
/** 问题行的键对应的原话限定（和页面下钻用的一样） */
function evidenceOf(row: VocIssueRow): Evidence | null {
  const [kind, a, b] = row.key.split(":");
  if (kind === "cat") return { categoryId: a };
  if (kind === "cell") return { categoryId: a, productId: b };
  if (kind === "sub") return { categoryId: row.categoryId ?? undefined, subcategoryId: a };
  return null;
}

describe.each([1, 4])("近 %i 周", (weeks) => {
  const q = { weeks };

  it("按类别：每一行（含展开的二级）的去重会话 = 原话列表的计入数；合计 = 不加限定的计入数", async () => {
    const list = await fixtureApi.get<VocIssueList>(`${BASE}/issues?${overviewQs(q)}&dim=category`);
    expect(list.rows.length).toBeGreaterThan(0);
    expect(await counted(q, {})).toBe(list.totals.segments.count);
    for (const row of list.rows.flatMap((r) => [r, ...(r.children ?? [])])) {
      const e = evidenceOf(row);
      expect(e, row.key).not.toBeNull();
      expect(await counted(q, e as Evidence), row.name).toBe(row.measure.count);
    }
  });

  it("矩阵：每一格的去重会话 = 原话列表的计入数", async () => {
    const list = await fixtureApi.get<VocIssueList>(`${BASE}/issues?${overviewQs(q)}&dim=cell`);
    expect(list.rows.length).toBeGreaterThan(0);
    for (const row of list.rows) {
      const e = evidenceOf(row);
      expect(e, row.key).not.toBeNull();
      expect(await counted(q, e as Evidence), row.name).toBe(row.measure.count);
    }
  });
});

describe("本周视图", () => {
  it("三件事卡片上的段数、变化榜每一行的段数 = 那一周原话列表的计入数", async () => {
    const brief = await fixtureApi.get<VocBrief>(`${BASE}/brief`);
    const q = { weeks: 1, ...weekRange(brief.week.start) };
    expect(brief.facts.top.length).toBeGreaterThan(0);
    for (const { item } of brief.facts.top) {
      if (!item.categoryId) continue;
      expect(await counted(q, { categoryId: item.categoryId, productId: item.productId ?? undefined }), item.title).toBe(item.latest.count);
    }
    for (const m of [...brief.facts.movers.up, ...brief.facts.movers.down]) {
      const [kind, a, b] = m.key.split(":");
      if (kind !== "cat" && kind !== "cell") continue;
      expect(await counted(q, { categoryId: a, productId: b }), m.name).toBe(m.count);
    }
    expect(await counted(q, {})).toBe(brief.facts.totals.segments.count);
  });
});

describe("提问的替身", () => {
  const ask = (question: string) => fixtureApi.post<VocAskAnswer>(`${BASE}/ask`, { question, context: { weeks: 4 } });

  it("认得出的问题给回答句、图或表和可改的标签；改了标签重算，编号不变", async () => {
    const a = await ask("上周泰国退款最多的是哪个产品");
    expect(a.status).toBe("ok");
    expect(a.view?.type).toBe("bar");
    expect(a.intent).toMatchObject({ metric: "intent", group: "product", period: { weeks: 1 }, filters: { markets: ["TH"] } });
    expect(a.chips.map((c) => c.field)).toEqual(["period", "scope", "metric", "group"]);
    expect(a.quotes.length).toBeLessThanOrEqual(3);
    const next = await fixtureApi.post<VocAskAnswer>(`${BASE}/ask/${a.id}/rerun`, { intent: { ...a.intent, filters: { ...a.intent?.filters, markets: ["MY"] } } });
    expect(next.id).toBe(a.id);
    expect(next.chips.find((c) => c.field === "scope")?.value).not.toBe(a.chips.find((c) => c.field === "scope")?.value);
    expect(await fixtureApi.get<VocAskAnswer>(`${BASE}/ask/${a.id}`)).toEqual(next);
  });

  it("查不了的问题不编答案：一句理由加三个建议", async () => {
    const a = await ask("下个月销量会涨吗");
    expect(a.status).toBe("unsupported");
    expect(a.sentence).toContain("这个问题查不了");
    expect(a.suggestions).toHaveLength(3);
    expect([a.view, a.table]).toEqual([null, null]);
  });

  it("换成问题会话按类别：排行条每一行的数 = 那一类原话列表的计入数", async () => {
    const a = await ask("上周泰国退款最多的是哪个产品");
    const next = await fixtureApi.post<VocAskAnswer>(`${BASE}/ask/${a.id}/rerun`, { intent: { ...a.intent, metric: "segments", group: "category", period: { weeks: 4 }, filters: { ...a.intent?.filters, markets: [], appeal: null } } });
    expect(next.status).toBe("ok");
    expect(next.view?.type).toBe("bar");
    const list = await fixtureApi.get<VocIssueList>(`${BASE}/issues?weeks=4&dim=category`);
    const byName = new Map(list.rows.map((r) => [r.name, r.measure.count]));
    expect(next.table?.rows.length).toBeGreaterThan(0);
    for (const r of next.table?.rows ?? []) expect(byName.get(String(r.name)), String(r.name)).toBe(r.value);
  });
});
