// 买家之声「市场」页签的场景与售前顾虑（FLOW-VOC、REQ-OPS-002）：多语言用途与顾虑识别、去噪、样本门槛与涨得快、满 168 小时口径、原文同口径筛段。
// 全是纯函数，不连数据库；只取买家文字消息（客服推荐、商品卡标题不进来）由 segmentSignals 的查询保证，库里的部分随主控集成后的接口测试覆盖。
import { describe, expect, it } from "vitest";
import { VOC_SCENE_MIN, vocInsightPick } from "@/contracts/voc-insights";
import { buildInsights, classifySegment, concernsIn, matchesPick, presaleMaturity, risingShare, scenesIn, topNeeds, type InsightSeg, type SegmentSignal } from "./insights";

const NOW = new Date("2026-12-16T04:00:00Z");
const DAY = 86_400_000;
const scenes = (t: string) => [...scenesIn(t)].sort();

describe("使用场景：只认买家明确说出的用途", () => {
  it.each([
    ["我想用来直播带货，能跟着人转吗", ["live"]],
    ["视频会议时能兼容 Mac 吗？", ["meeting"]],
    ["Need a webcam for video meetings", ["meeting"]],
    ["会议室的视频会议能支持 Mac 吗？", ["meeting"]],
    ["Can I use it for zoom meetings?", ["meeting"]],
    ["Boleh tak guna untuk live jualan?", ["live"]],
    ["อยากใช้ไลฟ์ขายของ ได้ไหมคะ", ["live"]],
    ["Mình muốn dùng để họp online", ["meeting"]],
    ["Bisa dipakai buat kelas online?", ["class"]],
    ["I'm planning to use it for game streaming on Twitch", ["game"]],
    ["想当监控看家里的猫", ["care"]],
    ["Nak guna untuk live boleh?", ["stream"]],
    ["拍 vlog 用的，防抖怎么样", ["vlog"]],
    ["Vou usar para gravar podcast", ["podcast"]],
  ])("%s → %j", (text, want) => {
    expect(scenes(text)).toEqual(want);
  });

  it("没说用途、只是提到名词或卖家的直播，不算", () => {
    for (const t of ["这个摄像头多少钱", "我在你们直播间看到的，有优惠吗", "Harga live tadi berapa?", "I saw your live yesterday, is the price still the same?", "Is there a discount for live?", "giá live bao nhiêu vậy shop", "ราคาไลฟ์เท่าไหร่", "Where do you live?"]) {
      expect(scenes(t), t).toEqual([]);
    }
  });

  it("否定的用途不算；能不能、boleh tak 这类问句不当否定", () => {
    expect(scenes("不是用来直播的，就是开会用")).toEqual(["meeting"]);
    expect(scenes("I don't need it for streaming, only for video calls")).toEqual(["meeting"]);
    expect(scenes("这个能不能用来直播")).toEqual(["stream"]);
    expect(scenes("boleh tak guna untuk mesyuarat online")).toEqual(["meeting"]);
  });

  it("像商品标题的消息不算：带【】，或一条里堆了三个以上场景", () => {
    expect(scenes("【OBSBOT】Tiny 2 Lite 4K webcam for streaming, video call")).toEqual([]);
    expect(scenes("4K Webcam for live streaming, video call, online class and vlog")).toEqual([]);
  });

  it("说了具体直播，泛泛的直播不另算；同一句说了两个具体用途时两个都认", () => {
    expect(scenes("I want to stream my games, live streaming every night")).toEqual(["game"]);
    expect(scenes("Mainly live selling every night")).toEqual(["live"]);
    expect(scenes("想用来直播带货和开会")).toEqual(["live", "meeting"]);
    expect(scenes("I want to use it for live selling and zoom meetings")).toEqual(["live", "meeting"]);
  });

  it("粘贴的商品标题提到两个场景、却没有买家在说自己或提问的线索时不算", () => {
    expect(scenes("Webcam 1080P for PC Laptop Live Streaming Video Call")).toEqual([]);
  });

  it("「有没有、特别、不错」不是否定；上一句的问句和下一句的优惠不影响这一句的用途", () => {
    expect(scenes("有没有适合直播带货的款")).toEqual(["live"]);
    expect(scenes("特别适合直播带货吗")).toEqual(["live"]);
    expect(scenes("画质不错，开会用够吗")).toEqual(["meeting"]);
    expect(scenes("Ada stok tak? Nak guna untuk mesyuarat online")).toEqual(["meeting"]);
    expect(scenes("Want to use it for meetings, any discount?")).toEqual(["meeting"]);
    expect(scenes("Can't wait to use it for zoom meetings")).toEqual(["meeting"]);
  });

  it("链接里的字不算", () => {
    expect(scenes("https://shop.example.com/webcam-for-video-call-and-online-class")).toEqual([]);
  });
});

describe("一段只算一个主要场景，原文优先、译文补认", () => {
  it("提到次数多的为主；一样多取先说的；同一场景重复说只算一段", () => {
    const sig = classifySegment(
      [
        { text: "I use it for zoom meetings", translation: null },
        { text: "Also want to use it for TikTok live selling", translation: null },
        { text: "Mainly live selling every night", translation: null },
        { text: "live selling with my sister", translation: null },
      ],
      false,
    );
    expect(sig.scene).toBe("live");
    expect(sig.quote?.text).toBe("Also want to use it for TikTok live selling");
    expect(classifySegment([{ text: "开会用", translation: null }, { text: "直播带货用", translation: null }], false).scene).toBe("meeting");
  });

  it("只按原文分类，保留已有译文供对照", () => {
    const sig = classifySegment([{ text: "会議に使えますか", translation: "可以用来开会吗" }], false);
    expect(sig.scene).toBe("meeting");
    expect(sig.quote).toEqual({ text: "会議に使えますか", translation: "可以用来开会吗" });
    expect(classifySegment([{ text: "hello", translation: "想直播带货，请问有货吗" }], true)).toEqual({ scene: null, quote: null, concern: null });
    const both = classifySegment([{ text: "我要用来开会", translation: null }, { text: "多少钱", translation: null }], true);
    expect(both.quote?.text).toBe("我要用来开会");
    expect(both.concernQuote?.text).toBe("多少钱");
    expect(classifySegment([{ text: "for online class", translation: "用来直播带货" }], false).scene).toBe("class");
  });

  it("没有用途时为空，不猜", () => {
    expect(classifySegment([{ text: "hello shop", translation: "你好" }], true)).toEqual({ scene: null, quote: null, concern: null });
  });
});

describe("售前顾虑", () => {
  it.each([
    ["Does it work with Mac and Zoom?", "compat"],
    ["Harga berapa? ada diskon?", "price"],
    ["C2 和 C2 Lite 有什么区别", "compare"],
    ["còn hàng không shop", "stock"],
    ["ความละเอียดเท่าไหร่ครับ", "spec"],
    ["保修多久", "warranty"],
    ["Is this original?", "authentic"],
    ["Sesuai untuk kelas online tak?", "fit"],
  ])("%s → %s", (text, want) => {
    expect(concernsIn(text)).toContain(want);
  });

  it("只有售前段判顾虑；问得最多的为主，一样多取先问的", () => {
    const texts = [
      { text: "how much is it", translation: null },
      { text: "does it work with mac?", translation: null },
      { text: "is it compatible with windows too", translation: null },
    ];
    expect(classifySegment(texts, true).concern).toBe("compat");
    expect(classifySegment(texts, false).concern).toBeNull();
    expect(classifySegment([{ text: "有货吗", translation: null }, { text: "多少钱", translation: null }], true).concern).toBe("stock");
  });
});

// ---------- 汇总 ----------

let n = 0;
function seg(over: Partial<InsightSeg> = {}): InsightSeg {
  n += 1;
  return { id: `s${n}`, startedAt: new Date(NOW.getTime() - 10 * DAY), day: "2026-12-06", market: "TH", stage: "insale", productId: "p1", presaleOrdered: false, excluded: false, summary: null, ...over };
}
function withScene(signals: Map<string, SegmentSignal>, s: InsightSeg, scene: SegmentSignal["scene"], concern: SegmentSignal["concern"] = null): InsightSeg {
  signals.set(s.id, { scene, quote: scene ? { text: `原话 ${s.id}`, translation: null } : null, concern });
  return s;
}
const many = (k: number, f: () => InsightSeg) => Array.from({ length: k }, f);
const PRODUCTS = [
  { id: "p1", category: "网络摄像头" },
  { id: "p2", category: " 云台 " },
  { id: "p3", category: null },
];

describe("类目 × 场景：样本门槛 15、涨 4 个百分点、无基线不涨（TC-OPS-062）", () => {
  const signals = new Map<string, SegmentSignal>();
  const live = many(15, () => withScene(signals, seg({ summary: "想看清直播商品细节" }), "live"));
  const meeting = many(15, () => withScene(signals, seg(), "meeting"));
  const noScene = many(5, () => withScene(signals, seg(), null));
  const prev = [...many(12, () => withScene(signals, seg({ startedAt: new Date(NOW.getTime() - 40 * DAY) }), "live")), ...many(18, () => withScene(signals, seg({ startedAt: new Date(NOW.getTime() - 40 * DAY) }), "meeting"))];
  const gimbal = many(16, () => withScene(signals, seg({ productId: "p2" }), "vlog"));
  const unmatched = many(20, () => withScene(signals, seg({ productId: null }), "live"));
  const uncategorized = many(3, () => withScene(signals, seg({ productId: "p3" }), "class"));

  it("本期 50%、上期 40% 标涨得快；分母只算同类目说了用途的段", () => {
    const r = buildInsights({ current: [...live, ...meeting, ...noScene, ...gimbal, ...unmatched, ...uncategorized], previous: prev, products: PRODUCTS, signals, now: NOW });
    const cam = r.groups.find((g) => g.category === "网络摄像头")!;
    expect(cam).toMatchObject({ kind: "category", total: 30, prevTotal: 30, prevState: "ok" });
    expect(cam.rows.find((x) => x.scene === "live")).toMatchObject({ count: 15, prevCount: 12, share: 0.5, prevShare: 0.4, small: false, rising: true });
    expect(cam.rows.find((x) => x.scene === "meeting")).toMatchObject({ count: 15, prevCount: 18, rising: false });
    expect(cam.rows.find((x) => x.scene === "live")?.needs).toEqual([
      { summary: "想看清直播商品细节", count: 15, prevCount: 0, rising: true, productIds: ["p1"], quote: { text: `原话 ${live[0].id}`, translation: null, date: "2026-12-06" } },
    ]);
    expect(cam.rows.find((x) => x.scene === "meeting")?.needs).toEqual([]);
    expect(r.totals).toMatchObject({ segments: 74, sceneSegments: 69, prevSceneSegments: 30, risingScenes: 1 });
  });

  it("上期没有这个类目的样本：不比较、不虚报增长；未识别产品与未填类目分列且不判涨", () => {
    const r = buildInsights({ current: [...live, ...meeting, ...gimbal, ...unmatched, ...uncategorized], previous: prev, products: PRODUCTS, signals, now: NOW });
    expect(r.groups.map((g) => [g.kind, g.category])).toEqual([
      ["category", "网络摄像头"],
      ["category", "云台"],
      ["uncategorized", ""],
      ["unmatched", null],
    ]);
    const g = r.groups.find((x) => x.category === "云台")!;
    expect(g).toMatchObject({ prevTotal: 0, prevState: "none" });
    expect(g.rows[0]).toMatchObject({ scene: "vlog", count: 16, prevCount: 0, prevShare: null, rising: false });
    expect(r.groups.find((x) => x.kind === "unmatched")!.rows[0]).toMatchObject({ count: 20, rising: false });
    expect(r.groups.find((x) => x.kind === "uncategorized")!.rows[0]).toMatchObject({ scene: "class", small: true });
  });

  it("剔除一段后只剩 14 段：标样本少并去掉涨得快", () => {
    const current = [...live.slice(0, 14), { ...live[14], excluded: true }, ...meeting];
    const r = buildInsights({ current, previous: prev, products: PRODUCTS, signals, now: NOW });
    const row = r.groups[0].rows.find((x) => x.scene === "live")!;
    expect(row).toMatchObject({ count: 14, small: true, rising: false });
    expect(row.count).toBeLessThan(VOC_SCENE_MIN);
  });

  it("本期这个类目没人说出用途、只有上一期有：不算占比，不判涨", () => {
    const r = buildInsights({ current: [], previous: prev.slice(0, 3), products: PRODUCTS, signals, now: NOW });
    expect(r.groups[0]).toMatchObject({ total: 0, prevTotal: 3, prevState: "small" });
    expect(r.groups[0].rows[0]).toMatchObject({ scene: "live", count: 0, prevCount: 3, share: null, prevShare: 1, rising: false });
  });

  it("没有上一期数据时 prev 全为 null", () => {
    const r = buildInsights({ current: live, previous: null, products: PRODUCTS, signals, now: NOW });
    expect(r.groups[0]).toMatchObject({ prevTotal: null, prevState: "none" });
    expect(r.groups[0].rows[0]).toMatchObject({ prevCount: null, prevShare: null, rising: false });
    expect(r.totals.prevSceneSegments).toBeNull();
  });

  it("涨得快按整数比较：正好 4 个百分点算，差一点不算", () => {
    expect(risingShare(29, 100, 25, 100)).toBe(true);
    expect(risingShare(2899, 10000, 25, 100)).toBe(false);
    expect(risingShare(5, 10, 0, 0)).toBe(false);
  });
});

describe("售前满 168 小时才算下单比例（TC-OPS-060）", () => {
  // 本周一前 11 天、9 天、1 天开始的三段售前，只有第一段 7 天内下单
  const presale = [
    seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 11 * DAY), presaleOrdered: true }),
    seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 9 * DAY) }),
    seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 1 * DAY) }),
  ];

  it("售前三段，可观察两段，下单一段，观察中一段", () => {
    expect(presaleMaturity(presale, NOW)).toEqual({ presale: 3, eligible: 2, converted: 1 });
  });

  it("正好满 168 小时算可观察，差一毫秒不算", () => {
    expect(presaleMaturity([seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 7 * DAY) })], NOW).eligible).toBe(1);
    expect(presaleMaturity([seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 7 * DAY + 1) })], NOW).eligible).toBe(0);
  });

  it("只有观察中的段：没有可用下单率，不显示为零", () => {
    const r = buildInsights({ current: [presale[2]], previous: null, products: PRODUCTS, signals: new Map(), now: NOW });
    expect(r.totals).toMatchObject({ presale: 1, eligible: 0, converted: 0, observing: 1 });
    expect(r.concerns.avg).toBeNull();
  });
});

describe("售前顾虑：段数、下单比例、下单少", () => {
  it("价格与兼容性分开算；可观察够 15 段且比平均低 10 个百分点才标下单少", () => {
    const signals = new Map<string, SegmentSignal>();
    const old = (ordered: boolean, concern: SegmentSignal["concern"]) => withScene(signals, seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 10 * DAY), presaleOrdered: ordered }), null, concern);
    const compat = [...many(3, () => old(true, "compat")), ...many(17, () => old(false, "compat"))];
    const price = [...many(12, () => old(true, "price")), ...many(8, () => old(false, "price"))];
    const fresh = withScene(signals, seg({ stage: "presale", startedAt: new Date(NOW.getTime() - DAY) }), null, "price");
    const none = old(true, null);
    const r = buildInsights({ current: [...compat, ...price, fresh, none], previous: null, products: PRODUCTS, signals, now: NOW });
    expect(r.concerns.avg).toBeCloseTo(16 / 41);
    expect(r.concerns.unclassified).toBe(1);
    const byCode = Object.fromEntries(r.concerns.rows.map((x) => [x.concern, x]));
    expect(byCode.price).toMatchObject({ count: 21, eligible: 20, converted: 12, rate: 0.6, low: false, prevRate: null });
    expect(byCode.compat).toMatchObject({ count: 20, eligible: 20, converted: 3, rate: 0.15, low: true });
    expect(r.concerns.rows.map((x) => x.concern)).toEqual(["price", "compat"]);
  });

  it("样本不足时不标下单少", () => {
    const signals = new Map<string, SegmentSignal>();
    const few = many(5, () => withScene(signals, seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 10 * DAY) }), null, "compat"));
    const others = many(20, () => withScene(signals, seg({ stage: "presale", startedAt: new Date(NOW.getTime() - 10 * DAY), presaleOrdered: true }), null, "price"));
    const r = buildInsights({ current: [...few, ...others], previous: null, products: PRODUCTS, signals, now: NOW });
    expect(r.concerns.rows.find((x) => x.concern === "compat")).toMatchObject({ eligible: 5, rate: 0, low: false });
  });
});

describe("原文同口径筛段", () => {
  const signals = new Map<string, SegmentSignal>([
    ["a", { scene: "live", quote: null, concern: null }],
    ["b", { scene: "meeting", quote: null, concern: "price" }],
    ["c", { scene: "live", quote: null, concern: "price" }],
  ]);
  const a = { id: "a", productId: "p1", stage: "insale" as const };
  const b = { id: "b", productId: "p3", stage: "presale" as const };
  const c = { id: "c", productId: null, stage: "presale" as const };

  it("场景、类目、顾虑逐项限定；空字符串类目是认出产品但没填类目，未识别产品不在任何类目里", () => {
    expect(matchesPick(a, { scene: "live", productCategory: "网络摄像头" }, signals, PRODUCTS)).toBe(true);
    expect(matchesPick(a, { scene: "meeting" }, signals, PRODUCTS)).toBe(false);
    expect(matchesPick(b, { productCategory: "" }, signals, PRODUCTS)).toBe(true);
    expect(matchesPick(c, { productCategory: "" }, signals, PRODUCTS)).toBe(false);
    expect(matchesPick(c, { scene: "live" }, signals, PRODUCTS)).toBe(true);
    expect(matchesPick(b, { concern: "price" }, signals, PRODUCTS)).toBe(true);
    expect(matchesPick({ ...b, stage: "insale" }, { concern: "price" }, signals, PRODUCTS)).toBe(false);
    // 类目名前后的空白不影响
    expect(matchesPick({ id: "x", productId: "p2", stage: "insale" }, { productCategory: "云台" }, signals, PRODUCTS)).toBe(true);
  });

  it("查询参数：场景、顾虑只收已知代码", () => {
    expect(vocInsightPick.safeParse({ scene: "live", concern: "price", productCategory: "" }).success).toBe(true);
    expect(vocInsightPick.safeParse({ scene: "other" }).success).toBe(false);
    expect(vocInsightPick.safeParse({ concern: "x" }).success).toBe(false);
  });
});

describe("需求摘要：归并写法差异、比上一期、涉及产品与原话", () => {
  it("去首尾标点、不分大小写归并；本期 ≥ 3 段且比上期多 40% 以上才算在涨", () => {
    const signals = new Map<string, SegmentSignal>();
    const cur = [
      withScene(signals, seg({ summary: "Need longer cable." }), "live"),
      withScene(signals, seg({ summary: "need longer cable", productId: "p2" }), "live"),
      withScene(signals, seg({ summary: " need longer cable！", startedAt: NOW }), "live"),
      withScene(signals, seg({ summary: "想要遥控" }), "live"),
    ];
    const prev = [seg({ summary: "need longer cable" }), seg({ summary: "想要遥控" }), seg({ summary: "想要遥控" })];
    const needs = topNeeds(cur, prev, signals);
    expect(needs.map((x) => [x.summary, x.count, x.prevCount, x.rising])).toEqual([
      [" need longer cable！".trim(), 3, 1, true],
      ["想要遥控", 1, 2, false],
    ]);
    expect(needs[0].productIds?.sort()).toEqual(["p1", "p2"]);
    expect(needs[0].quote?.text).toBe(`原话 ${cur[2].id}`);
    expect(topNeeds(cur, null, signals)[0]).toMatchObject({ prevCount: null, rising: false });
  });
});
