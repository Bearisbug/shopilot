/* 看板的演示数据。图、表和指标里的数互相对得上：每天各段加起来就是总数，类别占比由会话段算出 */

/** 把 total 按权重分成整数，加起来正好等于 total */
export function allot(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  const left = total - out.reduce((a, b) => a + b, 0);
  exact
    .map((v, i) => [v - out[i], i])
    .sort((a, b) => b[0] - a[0])
    .slice(0, left)
    .forEach(([, i]) => out[i]++);
  return out;
}
/** 固定公式的起伏，每次打开都一样 */
const sway = (i: number, seed: number, by: number) => 1 + by * Math.sin(i * (1.7 + seed) + seed * 5);

export const SEGMENTS = 2180;
const SHAPE = [477, 653, 606, 618, 415, 443, 303, 473, 446, 362, 341, 500, 512, 553, 300, 342, 505, 590, 498, 341, 315, 548, 358, 305, 310, 358, 590, 352, 473, 347, 578, 495, 553, 380, 323, 453, 488];
export const DAYS = SHAPE.map((_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(5, 10).replace("-", "/"));
export const daily = allot(SEGMENTS, SHAPE);
export const handed = allot(1057, SHAPE.map((v, i) => v * sway(i, 1, 0.16)));
export const replied = allot(713, SHAPE.map((v, i) => v * sway(i, 2, 0.16)));
export const solved = allot(57, SHAPE.map((v, i) => v * sway(i, 3, 0.5)));
export const DAILY = [
  { label: "转人工", values: handed },
  { label: "Shopilot 回复", values: replied },
  { label: "平台后台回复", values: daily.map((v, i) => v - handed[i] - replied[i] - solved[i]) },
  { label: "AI 独立解决", values: solved },
];

export const STATS = [
  { label: "AI 独立解决", value: "3%", note: "57 段，未经人工即结束。分母：已结束的 AI 接待段 1,643。" },
  { label: "人工首响平均", value: "32分50秒", note: "买家等人工到首次人工回复，含平台后台回复，只累计工作时段 · 样本 713 段。" },
  { label: "12 小时回复率", value: "98%", note: "1,304 / 1,325 段在买家首条消息后 12 小时内回复。人工、AI 与平台后台回复都算。" },
  { label: "转人工", value: "1,057 段", note: "占 AI 接待段 64%。最多：非文本消息 443 段" },
];

export const DRAFTS = {
  total: 228,
  items: [
    { label: "原样发送", count: 43 },
    { label: "忽略", count: 26 },
    { label: "过期未处理", count: 17 },
    { label: "改后发送", count: 12 },
  ],
  notes: ["另有 130 张还未处置、被新消息替代或发送失败，不计入上图。", "采纳率 =（原样 + 改后）/（原样 + 改后 + 忽略）= 55 / 81 = 68%", "被改写率 = 改后 /（原样 + 改后）= 12 / 55 = 22%"],
};

/** 店铺、回复率、目标；没有回复率就是平台还没给数 */
export const SHOPEE: { shop: string; rate?: number; goal: number }[] = [
  { shop: "OBSBOT-MY1", rate: 96.43, goal: 85 },
  { shop: "OBSBOT Opisyal", rate: 96.43, goal: 85 },
  { shop: "OBSBOT.th", rate: 96.43, goal: 85 },
  { shop: "OBSBOT.vn", rate: 88.89, goal: 80 },
  { shop: "OBSBOT官方.sg", goal: 70 },
  { shop: "OBSBOT 官方旗舰店.sg", rate: 96.43, goal: 85 },
];
/** 店铺、回复率、响应、满意、会话 */
export const TIKTOK = [
  ["OBSBOT-MY1", "100%", "96.43%", "100%", 15],
  ["OBSBOT Opisyal", "100%", "96.43%", "50%", 2],
  ["OBSBOT.th", "100%", "96.43%", "/", 24],
  ["OBSBOT.vn", "100%", "88.89%", "100%", 1],
  ["OBSBOT官方.sg", "100%", "/", "/", 4],
  ["OBSBOT 官方旗舰店.sg", "100%", "96.43%", "/", 5],
];

/** 近 7 天转人工的会话段，按问题类别 */
export const TOPICS = [
  { label: "产品使用与故障", count: 61 },
  { label: "产品咨询（库存、规格、价格）", count: 38 },
  { label: "其他", count: 24 },
  { label: "物流查询", count: 19 },
  { label: "开票", count: 14 },
  { label: "优惠与活动", count: 10 },
  { label: "订单修改与取消", count: 8 },
  { label: "退货与退款", count: 5 },
];
export const TOPIC_TOTAL = TOPICS.reduce((n, t) => n + t.count, 0);
export const TOPIC_DAYS = DAYS.slice(-7);
const WEEK_SHAPE = [391, 377, 433, 381, 379, 444, 398];
const perDay = TOPICS.map((t, k) => ({ label: t.label.replace(/（.*/, ""), values: allot(t.count, WEEK_SHAPE.map((v, i) => v * sway(i, k + 1, 0.45))) }));
/** 图里只分 6 段：前 5 类，剩下的合成一段 */
export const TOPIC_DAILY = [...perDay.slice(0, 5), { label: "其余 3 类", values: TOPIC_DAYS.map((_, i) => perDay.slice(5).reduce((n, t) => n + t.values[i], 0)) }];
