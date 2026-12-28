// pnpm kb:dup-eval <导出.json> <对照答案.ts> [--real] [--weekly 40] [--drafts 200]
// 重复内容建议的评测（REQ-KB-021）：把一份只读导出里的相似对交给线上同一个 advise()，和人写的建议比对，并估每月费用。
// 导出与对照答案是商户的真实内容，只从命令行给路径，不进仓库。
// 默认要求 AI_MODE=stub（只看流程与规则，不花钱）；--real 才允许真模型。--weekly 每周新出现的相似对数，--drafts 每月让 AI 补外语版的条数。
// 导出：{ qa: [{ id, q, a, stage, productIds }], cards: [{ id, title, conditions, stage, productIds }], qaPairs / cardPairs: [[甲, 乙, 相似度]], products: { id: 名字 }, qaHits30: { id: 次数 } }
// 对照答案每行一对：["甲末 6 位", "乙末 6 位", "merge|check|distinct", "理由", "留哪条的末 6 位"]
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { DupKind } from "@/contracts/kb-check";
import { pairFacts } from "@/lib/kb-diff";
import { env } from "@/server/env";
import { tokensOf } from "@/server/issues/reextract";
import { ADVICE_PROMPT, advicePayload, advise, type AdviceSide } from "@/server/knowledge/dup-advice";

/** 元 / 百万 token：未命中缓存的输入、命中的输入、输出；高峰时段（工作时间）翻倍，按翻倍估 */
const PRICE = { miss: 1, hit: 0.02, out: 4, peak: 2 };
const yuan = (miss: number, hit: number, out: number) => (PRICE.peak * (miss * PRICE.miss + hit * PRICE.hit + out * PRICE.out)) / 1e6;

type Item = { id: string; q?: string[]; a?: string; title?: string; conditions?: string[]; stage: string; productIds?: string[] };
type Export = { qa: Item[]; cards: Item[]; qaPairs: Array<[string, string, number]>; cardPairs: Array<[string, string, number]>; products: Record<string, string>; qaHits30?: Record<string, number> };

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { real: { type: "boolean" }, weekly: { type: "string", default: "40" }, drafts: { type: "string", default: "200" } } });
  if (positionals.length !== 2) throw new Error("用法：pnpm kb:dup-eval <导出.json> <对照答案.ts> [--real]");
  const mode = env().AI_MODE;
  if (mode !== "stub" && !values.real) throw new Error(`AI_MODE=${mode} 会花钱，确认要跑就加 --real`);
  if (mode === "stub" && values.real) throw new Error("--real 要把 AI_MODE 换成真模型");
  const data = JSON.parse(readFileSync(positionals[0], "utf8")) as Export;
  const answers = new Map([...readFileSync(positionals[1], "utf8").matchAll(/^\s*\["(\w{6})", "(\w{6})", "(merge|check|distinct)", "(?:.*?)"(?:, "(\w{6})")?\]/gm)].map((m) => [[m[1], m[2]].sort().join(), { do: m[3], keep: m[4] }]));
  const side = (list: Item[], id: string): AdviceSide => {
    const x = list.find((y) => y.id === id)!;
    return { questions: x.q ?? [], name: x.title ?? x.q?.[0] ?? "", answer: x.a ?? "", conditions: x.conditions ?? [], steps: [], products: (x.productIds ?? []).map((p) => data.products[p] ?? ""), stage: x.stage, markets: ["ALL"], hits: data.qaHits30?.[id] ?? 0 };
  };
  const all = [...data.qaPairs.map((p) => ["qa", ...p] as const), ...data.cardPairs.map((p) => ["card", ...p] as const)] as Array<readonly [DupKind, string, string, number]>;
  const system = tokensOf(ADVICE_PROMPT);
  const total = { n: 0, right: 0, keep: 0, keepRight: 0, unsafe: 0, failed: 0, in: 0, hit: 0, out: 0 };
  for (const [kind, x, y, sim] of all) {
    const want = answers.get([x.slice(-6), y.slice(-6)].sort().join());
    if (!want) continue;
    const list = kind === "qa" ? data.qa : data.cards;
    const [a, b] = [side(list, x), side(list, y)];
    total.n++;
    try {
      const { advice, usage } = await advise(kind, a, b);
      const ok = advice.do === want.do;
      total.right += ok ? 1 : 0;
      // 人说要核对或分开，AI 却说直接合并：最要紧的一种错
      if (advice.do === "merge" && want.do !== "merge") total.unsafe++;
      if (ok && want.keep) {
        total.keep++;
        if ((advice.keep === "a" ? x : y).slice(-6) === want.keep) total.keepRight++;
      }
      total.in += usage?.inputTokens ?? system + tokensOf(advicePayload(kind, a, b, pairFacts(kind, a, b)));
      total.hit += usage?.cacheHitTokens ?? system;
      total.out += usage?.outputTokens ?? 90;
      console.log(`${ok ? "对" : "错"} ${kind} ${sim} 人=${want.do} AI=${advice.do} ${ok ? "" : advice.why}`);
    } catch (e) {
      total.failed++;
      console.log(`败 ${kind} ${sim} ${e instanceof Error ? e.message : e}`);
    }
  }
  const done = Math.max(1, total.n - total.failed);
  const each = yuan((total.in - total.hit) / done, total.hit / done, total.out / done);
  // 补一条外语版 = 翻译一次 + 回译比对一次；按问答回复的平均长度估，外语每字的 token 按中文的 1.5 倍
  const answer = data.qa.reduce((n, q) => n + tokensOf(q.a ?? ""), 0) / Math.max(1, data.qa.length);
  const draft = yuan(200 + answer + 400 + answer * 2.5, 0, answer * 1.5 + answer + 80);
  console.log(`\n${mode === "stub" ? "替身模型（只看流程与规则，不代表真模型的判断）" : "真模型"}：${total.n} 对，结论一致 ${total.right}（${Math.round((total.right / Math.max(1, total.n)) * 100)}%），该留哪边一致 ${total.keepRight}/${total.keep}，不该合并却建议合并 ${total.unsafe}，失败 ${total.failed}`);
  console.log(`每对输入 ${Math.round(total.in / done)} token（命中缓存 ${Math.round(total.hit / done)}）、输出 ${Math.round(total.out / done)}，按高峰价约 ${each.toFixed(5)} 元；这次评测约 ${(each * done).toFixed(3)} 元`);
  console.log(`每月估算：每周 ${values.weekly} 对新的或改过的 → ${(each * Number(values.weekly) * 4.35).toFixed(3)} 元；补 ${values.drafts} 条外语版 → ${(draft * Number(values.drafts)).toFixed(3)} 元`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
