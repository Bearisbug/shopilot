// 悬浮助手的数据目录（DESIGN §8「悬浮助手」「数据目录」）：
// 目录和 src/app/api/v1 下的 GET 接口一一对应（新接口要么进目录、要么写明不进的原因）；
// 连库时目录里每一项都以管理员身份跑一遍，不能报错；员工读管理员才能看的项被拒绝，组长只读到负责的店铺。
// DATABASE_URL 未设置时跳过连库部分（set -a && . ./.env && set +a && pnpm exec vitest run src/server/assistant/catalog.test.ts）。
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const API_ROOT = join(process.cwd(), "src/app/api/v1");

/** src/app/api/v1 下所有导出 GET 的接口目录，如 shops/[id] */
function getRoutes(dir = API_ROOT): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return getRoutes(p);
    return e.name === "route.ts" && /export (const|async function) GET\b/.test(readFileSync(p, "utf8")) ? [relative(API_ROOT, dir)] : [];
  });
}

describe.skipIf(!process.env.DATABASE_URL)("数据目录（需要数据库）", async () => {
  const { pool } = await import("@/server/db/client");
  const { seedVocAi } = await import("@/server/voc/ai-test-seed");
  const { CATALOG, DATA_ITEMS, NOT_IN_CATALOG, catalogText, itemsForPage, readData, whoCanRead } = await import("./catalog");
  const { assistantTools, runTool } = await import("./tools");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  let s: Seed;
  const NO_SUCH = "00000000-0000-4000-8000-000000000000";
  /** 必填的查询参数给一个合法的样例值；路径里的编号一律给一个不存在的，接口应当回「没找到」而不是报错 */
  const SAMPLE: Record<string, Record<string, string>> = {
    dashboard_issue_segments: { categoryId: NO_SUCH },
    conversation_search: { q: "退款" },
    invoice_preview: { orderId: NO_SUCH },
    quality_judgements: { week: "2026-12-14" },
    voc_issue_detail: { key: `cat:${NO_SUCH}` },
    voc_diagnosis: { key: `cat:${NO_SUCH}` },
    voc_impact: { key: `cat:${NO_SUCH}` },
    voc_subcategories: { categoryId: NO_SUCH },
    voc_annotations: { from: "2026-11-01", to: "2026-12-21" },
    voc_month: { month: "2026-11" },
  };

  beforeAll(async () => {
    s = await seedVocAi("数据目录测试商户");
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("目录和 GET 接口一一对应：每个接口要么在目录里，要么写明不进目录的原因", () => {
    const routes = getRoutes().sort();
    const listed = new Set(CATALOG.flatMap((g) => g.items).map((i) => i.api));
    const excluded = new Set(Object.keys(NOT_IN_CATALOG));
    expect(routes.filter((r) => !listed.has(r) && !excluded.has(r)), "这些 GET 接口还没进数据目录，也没写进 NOT_IN_CATALOG").toEqual([]);
    expect([...listed, ...excluded].filter((r) => !routes.includes(r)), "目录或 NOT_IN_CATALOG 里有已经不存在的接口").toEqual([]);
    expect([...listed].filter((r) => excluded.has(r)), "同一个接口不能既在目录里又在 NOT_IN_CATALOG 里").toEqual([]);
  });

  it("数据项名不重复，每项都是成员路由，都有标题和说明", () => {
    const items = CATALOG.flatMap((g) => g.items);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    for (const i of items) {
      expect(i.route.spec.auth, i.key).toBe("member");
      expect(i.title && i.answers, i.key).toBeTruthy();
      expect(whoCanRead(i), i.key).not.toBe("");
    }
  });

  it("每一项都以管理员身份跑得通：读到数据，或者干净地回「没找到」「读不了」，不报错、不被拒绝", async () => {
    for (const i of DATA_ITEMS.values()) {
      const args = { ...Object.fromEntries((i.path ?? []).map((p) => [p, NO_SUCH])), ...SAMPLE[i.key] };
      const r = await readData(s.admin, i.key, args);
      const where = `${i.key}：${r.ok ? "" : r.text}`;
      if (r.ok) expect(JSON.stringify(r.result).length, where).toBeGreaterThan(0);
      else expect(["没找到", "读不了"], where).toContain(r.note);
    }
  });

  it("读到的和页面一样按身份算：员工读不了看板和店铺与连接，组长的看板只有负责的店铺", async () => {
    for (const key of ["dashboard", "dashboard_platform", "shops", "members", "billing", "reception"]) {
      const r = await readData(s.agent, key, {});
      expect(r.ok, key).toBe(false);
      expect(r.note, key).toBe("没有权限");
    }
    const lead = await readData(s.lead, "dashboard_platform", {});
    const admin = await readData(s.admin, "dashboard_platform", {});
    expect(lead.ok && admin.ok).toBe(true);
    expect(JSON.stringify(lead.ok && lead.result)).toContain("店铺甲 MY");
    expect(JSON.stringify(lead.ok && lead.result)).not.toContain("店铺乙 TH");
    expect(JSON.stringify(admin.ok && admin.result)).toContain("店铺乙 TH");
  });

  it("没有的数据项、缺路径参数、参数不合法：回一句给模型的说明", async () => {
    expect(await readData(s.admin, "no_such_item", {})).toMatchObject({ ok: false, note: "没有这项数据" });
    expect(await readData(s.admin, "ticket", {})).toMatchObject({ ok: false, note: "缺参数" });
    expect(await readData(s.admin, "dashboard", { range: "去年" })).toMatchObject({ ok: false, note: "参数不对" });
    // 导出格式、翻页游标不让模型传：带了也照常读 JSON
    expect((await readData(s.admin, "dashboard", { format: "csv" })).ok).toBe(true);
  });

  it("密钥类字段、各种地址不交给模型；时间换成商户时区；枚举值换成页面上的叫法", async () => {
    const shops = await readData(s.admin, "shops", {});
    const text = JSON.stringify(shops.ok && shops.result);
    expect(text).toContain("店铺甲 MY");
    expect(text).toContain('"平台":"Shopee"');
    expect(text).not.toMatch(/appKey|webhookUrl|secret|token/i);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("目录文字按角色给：管理员逐项都有，员工只有自己读得了的，读不了的只列名字", () => {
    const admin = catalogText(s.admin);
    const agent = catalogText(s.agent);
    for (const i of DATA_ITEMS.values()) expect(admin, i.key).toContain(`- ${i.key}：`);
    expect(agent).toContain("- tickets：");
    expect(agent).not.toContain("- shops：");
    expect(agent).not.toContain("- dashboard：");
    expect(agent).toMatch(/读不了这些.*数据.*店铺与连接/);
    // 参数说明从接口自己的结构读出来
    expect(admin).toMatch(/- shops：.*platform（all\|shopee\|tiktok）/);
    expect(admin).toMatch(/- dashboard_platform：.*参数同 dashboard/);
  });

  it("当前页面对应的数据项：数据看板页是数据的几块加看板，员工只有看板", () => {
    expect(itemsForPage(s.admin, "/dashboard").map((i) => i.key)).toEqual(["dashboard", "dashboard_platform", "dashboard_trend", "dashboard_shops", "dashboard_people", "dashboard_issues", "today"]);
    expect(itemsForPage(s.agent, "/dashboard").map((i) => i.key)).toEqual(["today"]);
    expect(itemsForPage(s.admin, "/orders/invoices").map((i) => i.key)).toEqual(["invoices"]);
  });

  it("read_data 工具：三种角色都有；读到的数带站内链接；员工越权时步骤记成没成功", async () => {
    const tool = (ctx: Seed["admin"]) => assistantTools(ctx, { params: {} }).find((t) => t.name === "read_data")!;
    expect(tool(s.agent).tier).toBe("read");
    const ok = await runTool(tool(s.admin), JSON.stringify({ item: "dashboard_platform", params: { range: "7d" } }));
    expect(ok.ok).toBe(true);
    expect(ok.text).toContain("平台口径");
    expect(ok.links.map((l) => l.href)).toContain("/dashboard");
    const denied = await runTool(tool(s.agent), JSON.stringify({ item: "shops" }));
    expect(denied).toMatchObject({ ok: false, note: "没有权限" });
    expect(denied.text).toContain("看不到");
    expect((await runTool(tool(s.admin), JSON.stringify({ item: "不存在" }))).ok).toBe(false);
  });
});
