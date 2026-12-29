import { allot, daily, handed, SHOPEE, solved } from "./dashboard-data";
import type { Platform } from "./mock";

/* 「全局」页签的演示数据。和「看板（旧）」同一天、同一批会话：本月是 12-01 至 12-07，今天是 12-07，数从那边的每日会话段算出来，加起来对得上 */

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const share = (part: number, all: number) => `${Math.round((part / all) * 1000) / 10}%`;

const monthAll = sum(daily.slice(-7));
const monthSolved = sum(solved.slice(-7));
/** AI 接待的占比和整段时间一样 */
const monthAi = Math.round((monthAll * 1643) / sum(daily));

export const AI = [
  { label: "AI 接待", value: `${monthAi} 段`, note: `占全部 ${monthAll} 段的 ${share(monthAi, monthAll)}` },
  { label: "AI 独立解决", value: `${monthSolved} 段`, info: "未经人工即结束的 AI 接待段。" },
  { label: "节省人工时长", value: `${monthSolved * 4} 分钟`, info: "AI 独立解决段 × 每段 4 分钟。" },
  { label: "今天 Agent 完成任务", value: "9 个", note: "0 点到现在" },
];

/** 本月转人工的前五个原因；action 是这一项能做的下一步 */
export const HANDOFF = [
  { label: "非文本消息", count: 79, action: "开「AI 读图片和卡片」" },
  { label: "置信度低于阈值", count: 51, action: "去补知识" },
  { label: "经验卡要求转人工", count: 24 },
  { label: "超出 AI 可处理范围", count: 15 },
  { label: "买家要求人工", count: 10 },
];

export const USAGE = { used: 620, total: 8000, perDay: 41, end: "12-31", left: 24 };

type Shop = { name: string; platform: Platform; market: string; segments: number; handed: number; reply?: string; rate?: string; goal?: string; failed?: boolean };

const WEIGHT = [0, 6, 4, 2, 0, 1, 5, 2, 1, 3, 2];
const segments = allot(daily.at(-1)!, WEIGHT);
const handedToday = allot(handed.at(-1)!, WEIGHT);
const MARKETS = ["MY", "PH", "TH", "VN", "SG", "SG"];
const REPLY = [undefined, "37分17秒", "42分29秒", "25分08秒", undefined, "31分40秒", "19分14秒", "28分58秒", "12分05秒", "6分46秒", "33分15秒"];
const TIKTOK_NAMES = [["Obsbot-MY", "MY"], ["OBSBOT.PH", "PH"], ["Obsbot-SG", "SG"], ["obsbot-TH", "TH"], ["OBSBOT-VN", "VN"]];

/** 今天各店的接待；平台回复率和「看板（旧）」的 Shopee 表同一份 */
export const SHOPS: Shop[] = [
  ...SHOPEE.map((s, i) => ({ name: s.shop, platform: "shopee" as const, market: MARKETS[i], rate: s.rate === undefined ? undefined : `${s.rate}%`, goal: s.rate === undefined ? undefined : `目标 ${s.goal}%`, failed: true })),
  ...TIKTOK_NAMES.map(([name, market]) => ({ name, platform: "tiktok" as const, market, rate: "100%" })),
].map((s, i) => ({ ...s, segments: segments[i], handed: handedToday[i], reply: REPLY[i] }));

const FAILED = SHOPS.filter((s) => s.failed).length;

/** 和工单页头部的指标格同一种 */
export const TODOS = [
  { value: FAILED, unit: "家", left: "授权或同步异常", right: "7 天内到期 0" },
  { value: 0, unit: "家", left: "平台指标没达标", right: "都达到目标" },
  { value: 0, unit: "个", left: "平台商品未对应产品", right: "都已对应" },
  { value: 376, unit: "条", left: "知识审核积压", right: "问答 62 · 学习任务 314", alert: "最久等了 45 天" },
];

export const SYNC_NOTE = `${FAILED} 家 Shopee 店同步失败：平台推送没有订阅到 Shopilot，订单、物流、售后状态要等每小时同步才更新，重新校验 Shopee 应用后恢复。`;

/** 组长 × 平台：独立解决的都在 TikTok Shop */
const shopeeAi = Math.round(monthAi * 0.47);
export const LEADS = ["Jc", "JACKCRING", "lsh"].flatMap((name) => [
  { name, platform: "Shopee", actual: "0%", sample: shopeeAi },
  { name, platform: "TikTok Shop", actual: share(monthSolved, monthAi - shopeeAi), sample: monthAi - shopeeAi },
]);

export const KPI_COLUMNS = ["店铺评分", "迟发率", "取消率", "退货退款率", "未履约率", "买家满意度", "严重违规商品"];
/** 每格是当期值和平台目标；没有值写斜杠 */
export const SHOPEE_KPIS: [string, ...(readonly [string, string?])[]][] = [
  ["OBSBOT-MY1", ["4.95", "≥ 4.7"], ["/", "< 10%"], ["/", "< 5%"], ["/", "< 5%"], ["/", "< 10%"], ["100%", "≥ 70%"], ["0", "≤ 0"]],
  ["OBSBOT Opisyal", ["4.88", "≥ 4.5"], ["7.25%", "< 10%"], ["0%", "< 7.5%"], ["1.62%", "< 7.5%"], ["1.62%", "< 10%"], ["/"], ["0", "≤ 0"]],
  ["OBSBOT.th", ["4.93", "≥ 4.6"], ["0%", "< 10%"], ["0%", "< 5%"], ["0%", "< 5%"], ["0%", "< 10%"], ["78.57%", "≥ 70%"], ["0", "≤ 0"]],
  ["OBSBOT.vn", ["4.80", "≥ 4"], ["0%", "< 10%"], ["/", "< 5%"], ["/", "< 5%"], ["/", "< 10%"], ["/"], ["0", "≤ 0"]],
  ["OBSBOT官方.sg", ["/", "≥ 4.5"], ["/", "< 10%"], ["/", "< 5%"], ["/", "< 5%"], ["/", "< 10%"], ["/", "≥ 70%"], ["0", "≤ 0"]],
  ["OBSBOT 官方旗舰店.sg", ["4.95", "≥ 4.6"], ["/", "< 5%"], ["/", "< 5%"], ["/", "< 5%"], ["/", "< 5%"], ["100%", "≥ 70%"], ["0", "≤ 0"]],
];
export const TIKTOK_COLUMNS = ["回复率", "响应", "满意", "会话", "转化率", "客服成交"];
export const TIKTOK_KPIS = [
  ["Obsbot-MY", "100%", "14 分", "100%", 21, "4.8%", "RM 1,260"],
  ["OBSBOT.PH", "100%", "22 分", "/", 8, "0%", "₱ 0"],
  ["Obsbot-SG", "100%", "9 分", "/", 4, "25%", "S$ 318"],
  ["obsbot-TH", "100%", "7 分", "83.33%", 13, "7.7%", "฿ 6,490"],
  ["OBSBOT-VN", "100%", "26 分", "100%", 9, "0%", "₫ 0"],
];

export const QUALITY = [
  { label: "AI 答对率", value: "8 / 9", note: "近 4 周 9 段" },
  { label: "客服答对率", value: "92%", note: "近 4 周 25 段" },
  { label: "复核进度", value: "15 / 40", note: "已复核 / 抽到的段数" },
  { label: "平台规则命中", value: "11 次", note: "客服 9 · AI 2" },
];

export const VOC_ITEMS = [
  { title: "OBSBOT Meet SE 的物流查询", team: "运营", state: "待认领" },
  { title: "买家仅打招呼，未提出具体问题", team: "运营", state: "待认领" },
];
export const VOC_MOVES = [
  ["买家仅打招呼，未提出具体问题", "1%", "8%"],
  ["物流查询", "9%", "14%"],
];
