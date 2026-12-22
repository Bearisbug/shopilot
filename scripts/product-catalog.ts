// pnpm products:catalog --merchant <商户 ID> --dry-run | --apply [--restore-file <路径>] | --restore <路径，- 读标准输入>
// 按 scripts/data/obsbot-catalog.ts 整理 OBSBOT 的产品库：系列、产品、颜色、编码和短编码套装。只新增和修改，不删行；人工关联、人确认过的套装不动；再跑一次没有改动。
// --dry-run 列出要新增、要改的每一行（带改之前的值）和对平台商品、各产品订单数的影响，不写库；--apply 写库，最后一行 RESTORE 开头的 JSON 是还原用的，要存下来。
// 生产上在 worker 容器里跑：node --import tsx scripts/product-catalog.ts --merchant … --dry-run（环境变量由容器提供）。
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { BundleItem } from "@/contracts/products";
import { pool } from "@/server/db/client";
import { applyCatalog, merchantName, planCatalog, planSize, restoreCatalog, type CatalogPlan, type CatalogRestore } from "@/server/products/catalog-seed";
import { OBSBOT_CATALOG } from "./data/obsbot-catalog";

function print(x: CatalogPlan) {
  const { orders, listings } = x;
  /** 行编号换成物料编码；套装写成「编码×数量（主／配）」 */
  const show = ({ items, ...r }: { items?: BundleItem[] } & object) =>
    JSON.stringify({ ...r, ...(items ? { items: items.map((i) => `${x.codes.get(i.productId) ?? i.productId}×${i.qty}${i.role === "main" ? "（主）" : "（配）"}`).join(" ") } : {}) }, (k, v) => (k === "id" ? undefined : k === "parentId" && v ? (x.codes.get(v) ?? v) : v));
  console.log(`\n新增编码 ${x.addProducts.length} 行`);
  for (const { code, ...r } of x.addProducts) console.log(`  + ${code}  ${show(r)}`);
  console.log(`\n修改编码 ${x.changeProducts.length} 行`);
  for (const c of x.changeProducts) console.log(`  ~ ${c.key}  ${c.id}\n      原来 ${show(c.before)}\n      改成 ${show(c.after)}`);
  console.log(`\n新增套装 ${x.addBundles.length} 个`);
  for (const { sku, ...r } of x.addBundles) console.log(`  + ${sku}  ${show(r)}`);
  console.log(`\n修改套装 ${x.changeBundles.length} 个`);
  for (const c of x.changeBundles) console.log(`  ~ ${c.key}  ${c.id}\n      原来 ${show(c.before)}\n      改成 ${show(c.after)}`);
  if (x.notes.length) console.log(`\n不动或要留意 ${x.notes.length} 条\n${x.notes.map((n) => `  · ${n}`).join("\n")}`);
  console.log(`\n平台商品（按卖家 SKU 计）：共 ${listings.total}，对得上产品的 ${listings.before} → ${listings.after}`);
  console.log("\n近 90 天有效订单里含这款产品的单数（一单含几款时每款各算一次）");
  for (const o of orders) console.log(`  ${o.code}  ${o.name}：${o.before} → ${o.after}`);
}

const text = async (path: string) => {
  if (path !== "-") return readFile(path, "utf8");
  const parts: Buffer[] = [];
  for await (const c of process.stdin) parts.push(c as Buffer);
  return Buffer.concat(parts).toString("utf8");
};

async function main() {
  const { values: v } = parseArgs({ options: { merchant: { type: "string" }, "dry-run": { type: "boolean" }, apply: { type: "boolean" }, restore: { type: "string" }, "restore-file": { type: "string" } } });
  const modes = [v["dry-run"], v.apply, v.restore !== undefined].filter(Boolean).length;
  if (!v.merchant || !/^[0-9a-f-]{36}$/i.test(v.merchant) || modes !== 1) {
    console.error("用法：pnpm products:catalog --merchant <商户 ID> --dry-run | --apply [--restore-file <路径>] | --restore <路径，- 读标准输入>");
    process.exit(2);
  }
  const name = await merchantName(v.merchant);
  if (!name) throw new Error(`没有这个商户：${v.merchant}`);
  console.log(`商户「${name}」 ${v.merchant}`);
  if (v.restore !== undefined) {
    const data = JSON.parse((await text(v.restore)).trim().replace(/^RESTORE /, "")) as CatalogRestore;
    if (data.merchantId !== v.merchant) throw new Error("还原文件是另一个商户的");
    const r = await restoreCatalog(data);
    console.log(`已还原：写回 ${r.restored} 行，去掉 ${r.removed} 行${r.kept.length ? `；留着没去掉的：${r.kept.join("、")}` : ""}`);
    return;
  }
  if (v["dry-run"]) {
    const plan = await planCatalog(v.merchant, OBSBOT_CATALOG);
    print(plan);
    console.log(`\n只是预览，没有写库。要写 ${planSize(plan)} 行。`);
    return;
  }
  const { plan, restore } = await applyCatalog(v.merchant, OBSBOT_CATALOG);
  print(plan);
  console.log(`\n已写库 ${planSize(plan)} 行。`);
  if (!planSize(plan)) return;
  const line = `RESTORE ${JSON.stringify(restore)}`;
  if (v["restore-file"]) await writeFile(v["restore-file"], line);
  console.log(`下面这一行存下来，还原时用 --restore：\n${line}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
