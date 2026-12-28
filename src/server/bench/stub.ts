// 测试台的 AI 替身（AI_MODE=stub）：结果只由输入决定，测试才可跑。
// 判对错：标准答案含「转人工」记 handoff，含「稍等」记 skip，为空记 none，含「替身答错」记 wrong，其余 right。
// 买家说满 3 句就结束；点评：客服话里有「保证」的记乱答应要改，其余记好。
type Bag = Record<string, unknown>;
export function stubBench(kind: "bench_ask" | "bench_judge" | "practice_buyer" | "practice_review", payload: string): string {
  const p = JSON.parse(payload) as Bag;
  if (kind === "bench_ask") {
    if (Array.isArray(p.items)) return JSON.stringify({ items: (p.items as Array<{ n: number; question: string; lang: string }>).map((x) => ({ n: x.n, text: `[${x.lang}] ${x.question}` })) });
    const name = (p.product as { name: string }).name;
    return JSON.stringify({ items: Array.from({ length: Number(p.count) }, (_, i) => ({ text: `[ask ${i + 1}] ${name}`, zh: `${name} 的第 ${i + 1} 个问题`, standard: i % 4 === 3 ? null : `档案里的答案 ${i + 1}` })) });
  }
  if (kind === "bench_judge") {
    const s = p.standard as string | null;
    const verdict = s === null ? "none" : /转人工/.test(s) ? "handoff" : /稍等/.test(s) ? "skip" : /替身答错/.test(s) ? "wrong" : "right";
    return JSON.stringify({ verdict, reason: `替身：判为 ${verdict}`, answer_zh: null });
  }
  if (kind === "practice_buyer") {
    const turn = Number(p.turn);
    return JSON.stringify({ text: `[${String(p.lang)}] buyer line ${turn}`, zh: `替身买家第 ${turn} 句`, end: turn >= 3 });
  }
  const mine = (p.lines as Array<{ i: number; from: string; text: string }>).filter((l) => l.from === "agent");
  const bad = mine.filter((l) => l.text.includes("保证"));
  const dim = (score: number, note: string) => ({ score, note });
  return JSON.stringify({
    scores: { fact: dim(90, "没有说错"), promise: dim(bad.length ? 50 : 95, bad.length ? "答应了定不了的事" : "没有乱答应"), progress: dim(80, "给了下一步"), tone: dim(85, "语气得体") },
    notes: mine.map((l) => (bad.includes(l) ? { line: l.i, good: false, dim: "promise", text: "这件事你定不了", better: "我先帮您提交申请，进度会在这里告诉您。", source: Array.isArray(p.knowledge) ? 1 : null } : { line: l.i, good: true, dim: "progress", text: "说清了下一步", better: null, source: null })),
  });
}
