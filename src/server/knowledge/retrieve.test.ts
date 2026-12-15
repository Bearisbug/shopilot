import { describe, expect, it } from "vitest";
import { handoffVerdict, parseModelOutput } from "@/server/ai/draft";
import { citationsFrom, keywordTerms, mergeRoutes, pickDocs, type RetrievalOutcome, type RetrievedChunk, type RouteAttempt, type RouteResult } from "./retrieve";
import { stubChunkTexts } from "./stub";

const chunk = (id: string, doc = `doc-${id}`): RetrievedChunk => ({ chunkId: id, documentId: doc, name: `${doc}.pdf`, fileId: "f", chunkNo: 1, text: id, score: 0.5, vectorScore: 0.5, keywordScore: null });

describe("关键词（§12.8）", () => {
  it("用空格分词的文字按词取（小写，至少两个字，含数字的不限），中文、泰文按相邻两字", () => {
    expect(keywordTerms("Berapa lama waranti? A 2")).toEqual(["berapa", "lama", "waranti", "2"]);
    expect(keywordTerms("Bảo hành bao lâu")).toEqual(["bảo", "hành", "bao", "lâu"]);
    expect(keywordTerms("保修多久")).toEqual(["保修", "修多", "多久"]);
    expect(keywordTerms("รับประกัน")).toEqual(["รั", "ับ", "บป", "ปร", "ระ", "ะก", "กั", "ัน"]);
    expect(keywordTerms("好")).toEqual(["好"]);
  });

  it("文字挨着时按文字切开，重复的只留一个，最多 64 个", () => {
    expect(keywordTerms("Tiny2支持4K，tiny2")).toEqual(["tiny2", "支持", "4k"]);
    expect(keywordTerms("！？…")).toEqual([]);
    expect(keywordTerms("甲乙丙丁戊己庚辛壬癸".repeat(10)).length).toBeLessThanOrEqual(64);
    expect(keywordTerms(Array.from({ length: 100 }, (_, i) => `w${i}`).join(" "))).toHaveLength(64);
  });
});

describe("两路合并（§12.8）", () => {
  it("按名次交替取、改写路在前、按分块去重、最多 8 段并编号 1–8", () => {
    const a = ["a1", "a2", "s", "a3", "a4", "a5", "a6"].map((x) => chunk(x));
    const b = ["b1", "s", "b2", "b3", "b4"].map((x) => chunk(x));
    const merged = mergeRoutes(a, b);
    expect(merged.map((m) => m.chunk.chunkId)).toEqual(["a1", "b1", "a2", "s", "b2", "a3", "b3", "a4"]);
    expect(merged.map((m) => m.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("一路失败时只用另一路", () => {
    expect(mergeRoutes(null, [chunk("b1"), chunk("b2")]).map((m) => m.chunk.chunkId)).toEqual(["b1", "b2"]);
    expect(mergeRoutes([chunk("a1")], null).map((m) => m.n)).toEqual([1]);
  });
});

describe("判分后的资料入选（§12.8「判分与回退」）", () => {
  const ids = (xs: string[]) => xs.map((x) => chunk(x));
  const attempt = (kind: RouteAttempt["kind"], chunks: RetrievedChunk[]): RouteAttempt => ({ kind, mode: "hybrid", latencyMs: 1, error: null, chunks });
  const route = (kind: RouteAttempt["kind"], base: string[], wide: string[] | null): RouteResult => ({ attempt: attempt(kind, ids(base)), chunks: ids(base), wide: wide && ids(wide) });

  it("判分成功：按判分结果编号 1 起，命中明细换成两路扩大候选，入选的分块都在明细里，依据按编号对上", () => {
    const rw = route("rewritten", ["a1", "a2"], ["a1", "a2", "a3", "a4"]);
    const og = route("original", ["b1"], ["b1", "b2", "a3"]);
    const r = pickDocs(rw, og, ids(["a3", "b2", "a1"]));
    expect(r.merged.map((m) => [m.n, m.chunk.chunkId])).toEqual([
      [1, "a3"],
      [2, "b2"],
      [3, "a1"],
    ]);
    expect(r.routes.map((a) => a.chunks.map((c) => c.chunkId))).toEqual([
      ["a1", "a2", "a3", "a4"],
      ["b1", "b2", "a3"],
    ]);
    const shown = new Set(r.routes.flatMap((a) => a.chunks.map((c) => c.chunkId)));
    expect(r.merged.every((m) => shown.has(m.chunk.chunkId))).toBe(true);
    expect(citationsFrom({ merged: r.merged } as RetrievalOutcome, [2, 9])).toEqual([{ n: 2, kind: "document", documentId: "doc-b2", name: "doc-b2.pdf" }]);
  });

  it("判分没开或失败：同不判分，命中明细是两路基础结果，两路交替合并", () => {
    const rw = route("rewritten", ["a1", "a2"], ["a1", "a2", "a3"]);
    const og = route("original", ["b1", "a1"], ["b1", "a1", "b2"]);
    const r = pickDocs(rw, og, null);
    expect(r.routes).toEqual([rw.attempt, og.attempt]);
    expect(r.merged).toEqual(mergeRoutes(rw.chunks, og.chunks));
    const plain = route("rewritten", ["a1"], null);
    expect(pickDocs(plain, null, null)).toEqual({ routes: [plain.attempt], merged: mergeRoutes(plain.chunks, null) });
  });

  it("一路查询出错：这一路明细照旧为空并记失败，另一路照常", () => {
    const failed: RouteResult = { attempt: { ...attempt("rewritten", []), error: "boom" }, chunks: null, wide: null };
    const og = route("original", ["b1"], ["b1", "b2"]);
    const r = pickDocs(failed, og, ids(["b2"]));
    expect(r.routes[0]).toEqual(failed.attempt);
    expect(r.routes[1].chunks.map((c) => c.chunkId)).toEqual(["b1", "b2"]);
    expect(r.merged.map((m) => m.chunk.chunkId)).toEqual(["b2"]);
  });
});

describe("依据与转人工判定", () => {
  const outcome = { merged: mergeRoutes([chunk("a1", "保修"), chunk("a2", "保修")], [chunk("b1", "型号")]) } as RetrievalOutcome;

  it("依据只收合并结果里的编号，按资料去重", () => {
    expect(citationsFrom(outcome, [2, 1, 9, 3])).toEqual([
      { n: 2, kind: "document", documentId: "型号", name: "型号.pdf" },
      { n: 1, kind: "document", documentId: "保修", name: "保修.pdf" },
    ]);
    expect(citationsFrom(null, [1])).toEqual([]);
  });

  it("资料不足时不论阈值一律转人工，原因记 low_confidence（RULE-KB-003）", () => {
    const base = parseModelOutput({ reply: "保修 12 个月", confidence: 0.9, handoff: false, reason: "none", insufficient: false, used_sources: [1, 1, "x", 0] });
    expect(base.usedSources).toEqual([1]);
    expect(handoffVerdict(base, 0.5)).toBeNull();
    expect(handoffVerdict({ ...base, insufficient: true }, 0.5)).toBe("low_confidence");
    expect(handoffVerdict({ ...base, confidence: 0.4 }, 0.5)).toBe("low_confidence");
    expect(handoffVerdict({ ...base, handoff: true, reason: "human_request" }, 0.5)).toBe("human_request");
    expect(handoffVerdict({ ...base, handoff: true, reason: "weird" }, 0.5)).toBe("policy");
    expect(handoffVerdict({ ...base, reply: "" }, 0.5)).toBe("model_error");
  });

  it("旧格式输出（没有 insufficient、used_sources）按资料充足、无依据处理", () => {
    expect(parseModelOutput({ reply: "好的", confidence: 0.8, handoff: false, reason: "none" })).toMatchObject({ insufficient: false, usedSources: [] });
  });
});

describe("检索替身（API-MOCK-010）", () => {
  it("文本类按 1,500 字切块，其余格式生成「替身解析：<文件名>」", () => {
    const text = new TextEncoder().encode("保".repeat(3200));
    expect(stubChunkTexts("d/1.md", text, "说明.md").map((t) => t.length)).toEqual([1500, 1500, 200]);
    expect(stubChunkTexts("d/1.pdf", new Uint8Array([1]), "保修政策.pdf")).toEqual(["替身解析：保修政策.pdf"]);
  });

});
