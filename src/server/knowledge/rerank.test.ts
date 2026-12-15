// SAG2 出稿候选判分（§12.8「判分与回退」）：同站点（MY）合成候选，假 fetch 代替 Jev，不出网、不读环境变量、不需要数据库。
// 覆盖：乱序返回与同分、拒绝、超时、返回不完整、网络出错、请求只带问题与候选并去掉联系方式、没开判分时回退。
import { afterEach, describe, expect, it, vi } from "vitest";
import { createJevScorer, interleave, JEV_MODEL, JEV_TIMEOUT_MS, JEV_URL, jevRequest, jevScores, pickTop, ranker, scorerFor, scrubContacts, type Scorer } from "./rerank";

const asFetch = (f: (url: string | URL | Request, init?: RequestInit) => Promise<Response>) => f as unknown as typeof fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** 同站点（MY）合成候选；概率按「#n」取，#1 与 #4 同分 */
const candidates = ["#1 马来西亚站 Tail 2 保修 12 个月", "#2 马来西亚站运费说明", "#3 Tail 2 保修需要购买凭证", "#4 马来西亚站签收 7 天内可退货", "#5 Tail 2 保修期内换新"];
const PROB: Record<string, number> = { "#1": 0.4, "#2": 0.05, "#3": 0.9, "#4": 0.4, "#5": 0.7 };
const probOf = (text: string) => PROB[/#\d/.exec(text)?.[0] ?? ""] ?? 0;

type Sent = { url: string; init: RequestInit };
/** 假 Jev：按候选内容给概率，answers 的键倒序返回（乱序） */
function fakeJev(sent: Sent[] = []) {
  return asFetch(async (url, init) => {
    sent.push({ url: String(url), init: init! });
    const req = JSON.parse(String(init!.body)) as { questions: Record<string, { instructions: string }> };
    const answers = Object.fromEntries(
      Object.entries(req.questions)
        .reverse()
        .map(([k, v]) => [k, { noul: probOf(v.instructions) }]),
    );
    return json({ answers });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("判分请求与返回解析", () => {
  it("请求体：model 固定 jev-latest，state 放问题，每条候选一个 noul 问题，instructions 含候选与判分问题，criteria 分 true / false", () => {
    const req = jevRequest("qa", "Tail 2 保修多久", candidates);
    expect(req.model).toBe(JEV_MODEL);
    expect(req.state).toEqual({ question: "Tail 2 保修多久" });
    expect(Object.keys(req.questions)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
    for (const [i, q] of Object.values(req.questions).entries()) {
      expect(q.type).toBe("noul");
      expect(q.instructions).toContain(candidates[i]);
      expect(q.instructions).toContain("判分问题");
      expect(q.criteria.true).toBeTruthy();
      expect(q.criteria.false).toBeTruthy();
    }
  });

  it("按 c<i> 取概率，不看键的顺序；缺一条、超出 0–1、不是数、没有 answers 时整类算不完整", () => {
    expect(jevScores({ answers: { c2: { noul: 0.3 }, c0: { noul: 1 }, c1: { noul: 0 } } }, 3)).toEqual([1, 0, 0.3]);
    expect(jevScores({ answers: { c0: { noul: 0.5 }, c2: { noul: 0.5 } } }, 3)).toBeNull();
    expect(jevScores({ answers: { c0: { noul: 1.2 } } }, 1)).toBeNull();
    expect(jevScores({ answers: { c0: { noul: -0.1 } } }, 1)).toBeNull();
    expect(jevScores({ answers: { c0: { noul: "0.5" } } }, 1)).toBeNull();
    expect(jevScores({ answers: { c0: null } }, 1)).toBeNull();
    expect(jevScores({ refusal: "cannot comply" }, 1)).toBeNull();
    expect(jevScores(null, 1)).toBeNull();
  });

  it("按概率从高到低取前 keep 个，同分保留原顺序", () => {
    expect(pickTop(["a", "b", "c", "d"], [0.2, 0.8, 0.2, 0.8], 3)).toEqual(["b", "d", "a"]);
    expect(pickTop(["a", "b"], [0.5, 0.5], 6)).toEqual(["a", "b"]);
  });

  it("两路交替取、前一路在前、按 key 去重、最多 keep 个", () => {
    expect(interleave(["a1", "s", "a2", "a3"], ["b1", "s", "b2"], (x) => x, 5)).toEqual(["a1", "b1", "s", "a2", "b2"]);
    expect(interleave([], ["b1"], (x) => x, 3)).toEqual(["b1"]);
  });
});

describe("去掉联系方式", () => {
  it("电话、邮箱、纯数字与字母数字混排的订单号、链接换成占位", () => {
    expect(scrubContacts("我的电话 +60 12-345 6789，邮箱 buyer.ali@gmail.com，订单 576839201847261 和 2412150ABCD12，链接 https://shopee.com.my/x?a=1 谢谢")).toBe(
      "我的电话 [号码]，邮箱 [邮箱]，订单 [号码] 和 [号码]，链接 [链接] 谢谢",
    );
    expect(scrubContacts("联系13800138000或a@b.co谢谢")).toBe("联系[号码]或[邮箱]谢谢");
  });

  it("点分号码、带空白的分组、无协议链接、下划线旁的订单号和邮箱也去掉", () => {
    expect(scrubContacts("090.123.4567，090 - 123 - 4567，a_b@example.vn，shop.example.vn/a，_AB12345678_")).toBe("[号码]，[号码]，[邮箱]，[链接]，_[号码]_");
    expect(scrubContacts("15-12-2026 10:30")).toBe("15-12-2026 10:30");
  });

  it("同一问题相同候选只判一次，改过的内容重新判", async () => {
    let count = 0;
    const rank = ranker("售后", async () => { count += 1; return [0.1, 0.9]; });
    const run = (last: string) => rank("cards", ["甲", last], (x) => x, 1);
    expect(await Promise.all([run("乙"), run("乙")])).toEqual([["乙"], ["乙"]]);
    expect(count).toBe(1);
    expect(await run("丙")).toEqual(["丙"]);
    expect(count).toBe(2);
  });

  it("规格、价格、日期、型号不动", () => {
    const text = "Tail 2 支持 4K 和 1080p，保修 12 个月，价格 RM 1,299.00，2024-12-15 起生效，型号 XK9000";
    expect(scrubContacts(text)).toBe(text);
  });
});

describe("Jev 判分调用（同站点合成候选）", () => {
  it("乱序返回：按概率重排取原定数量，同分保留原顺序", async () => {
    const rank = ranker("Tail 2 保修多久", createJevScorer({ apiKey: "k-test", fetchImpl: fakeJev() }));
    expect(await rank("qa", candidates, (t) => t, 3)).toEqual([candidates[2], candidates[4], candidates[0]]);
    expect(await rank("docs", candidates, (t) => t, 4)).toEqual([candidates[2], candidates[4], candidates[0], candidates[3]]);
  });

  it("隔离：固定地址与 Bearer，只发问题与这一类候选，问题与候选里的联系方式已去掉；请求体与日志里没有 key，日志不记内容", async () => {
    const sent: Sent[] = [];
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    const rank = ranker("Tail 2 保修多久？我的电话 +60 12-345 6789", createJevScorer({ apiKey: "k-test", fetchImpl: fakeJev(sent) }));
    const items = [...candidates.slice(0, 2), "#3 售后邮箱 service@shop.my"];
    expect(await rank("docs", items, (t) => t, 8)).toHaveLength(3);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(JEV_URL);
    expect(sent[0].init.method).toBe("POST");
    expect(new Headers(sent[0].init.headers).get("authorization")).toBe("Bearer k-test");
    const body = String(sent[0].init.body);
    const req = JSON.parse(body) as { model: string; state: { question: string }; questions: Record<string, { instructions: string }> };
    expect(req.model).toBe(JEV_MODEL);
    expect(req.state).toEqual({ question: "Tail 2 保修多久？我的电话 [号码]" });
    expect(Object.keys(req.questions)).toEqual(["c0", "c1", "c2"]);
    expect(req.questions.c2.instructions).toContain("#3 售后邮箱 [邮箱]");
    expect(body).not.toContain("k-test");
    expect(body).not.toContain("6789");
    expect(body).not.toContain("service@shop.my");
    expect(logs.join("\n")).not.toContain("k-test");
    expect(logs.join("\n")).not.toContain("保修");
    expect(JSON.parse(logs.at(-1)!)).toMatchObject({ msg: "jev rerank", kind: "docs", n: 3, ok: true, error: null });
  });

  it("拒绝：HTTP 403、429，或 200 但没有 answers，该类返回 null（调用方沿用基础检索）", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (const res of [() => json({ error: "forbidden" }, 403), () => json({ error: "rate limited" }, 429), () => json({ refusal: "cannot comply" })]) {
      const rank = ranker("Tail 2 保修多久", createJevScorer({ apiKey: "k-test", fetchImpl: asFetch(async () => res()) }));
      expect(await rank("qa", candidates, (t) => t, 6)).toBeNull();
    }
  });

  it("返回不完整、不是 JSON、网络出错：该类返回 null", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const partial = asFetch(async () => json({ answers: { c0: { noul: 0.9 }, c1: { noul: 0.1 } } }));
    const notJson = asFetch(async () => new Response("<html>bad gateway</html>", { status: 200 }));
    const down = asFetch(async () => {
      throw new TypeError("fetch failed");
    });
    for (const f of [partial, notJson, down]) {
      const rank = ranker("Tail 2 保修多久", createJevScorer({ apiKey: "k-test", fetchImpl: f }));
      expect(await rank("cards", candidates, (t) => t, 3)).toBeNull();
    }
  });

  it("超时：默认 3 秒；到点中止请求，该类返回 null 并记 timeout", async () => {
    expect(JEV_TIMEOUT_MS).toBe(3_000);
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    const hang = asFetch((_url, init) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))));
    const t0 = Date.now();
    const scores = await createJevScorer({ apiKey: "k-test", fetchImpl: hang, timeoutMs: 30 })("qa", "Tail 2 保修多久", candidates);
    expect(scores).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(JSON.parse(logs.at(-1)!)).toMatchObject({ ok: false, error: "timeout" });
  });
});

describe("回退：不判分时同基础检索", () => {
  it("没配 key、key 为空、AI_MODE 或 KNOWLEDGE_MODE 为 stub 时不判分；都配好才判分", () => {
    expect(scorerFor({ JEV_API_KEY: undefined, AI_MODE: "deepseek", KNOWLEDGE_MODE: "cloudflare" })).toBeNull();
    expect(scorerFor({ JEV_API_KEY: "", AI_MODE: "deepseek", KNOWLEDGE_MODE: "cloudflare" })).toBeNull();
    expect(scorerFor({ JEV_API_KEY: "k-test", AI_MODE: "stub", KNOWLEDGE_MODE: "cloudflare" })).toBeNull();
    expect(scorerFor({ JEV_API_KEY: "k-test", AI_MODE: "deepseek", KNOWLEDGE_MODE: "stub" })).toBeNull();
    expect(typeof scorerFor({ JEV_API_KEY: "k-test", AI_MODE: "deepseek", KNOWLEDGE_MODE: "cloudflare" })).toBe("function");
  });

  it("没有候选时不调用、返回 null；只有一条时不调用、原样返回", async () => {
    const scorer = vi.fn<Scorer>(async () => [1]);
    const rank = ranker("Tail 2 保修多久", scorer);
    expect(await rank("qa", [], (t: string) => t, 6)).toBeNull();
    expect(await rank("qa", ["#1 唯一候选"], (t) => t, 6)).toEqual(["#1 唯一候选"]);
    expect(scorer).not.toHaveBeenCalled();
  });
});
