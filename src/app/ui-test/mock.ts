import { CLIPS } from "./clips";
import type { NavTab } from "@/components/ds/nav-bar";

// /ui-test 的假数据：照设计稿 Main (2).png 的内容填，换数据只改这里。图片是现画的占位 SVG，不连任何接口。

export type Platform = "tiktok" | "shopee";

export const PLATFORM_LABEL: Record<Platform, string> = { tiktok: "TikTok", shopee: "Shopee" };

export type ConversationRow = {
  id: string;
  buyer: string;
  /** 买家自己的头像；没有就按名字生成默认头像 */
  avatar?: string;
  platform: Platform;
  shop: string;
  preview: string;
  /** 预览这句的语言 */
  lang: string;
  time: string;
  pinned: boolean;
  /** overdue：超过接待时限（黄条）；handled：别处已回复过 */
  status: { kind: "overdue"; text: string } | { kind: "handled"; source: string; text: string; /** 要马上处理的，标签用红底 */ alert?: boolean };
};

/** 客服这边发出的消息：谁发的、发到哪一步 */
type Delivery = { by?: string; send?: "sending" | "failed" };

export type Message =
  | { kind: "product"; id: string; image: string; title: string; price: string }
  | ({ kind: "text"; id: string; from: "buyer" | "agent"; /** 外文这段的语言 */ lang: string; text: string; /** 没有就是还没译出来，或本来就是中文 */ zh?: string; time: string } & Delivery)
  | ({ kind: "image"; id: string; from: "buyer" | "agent"; src: string; time: string } & Delivery)
  /** 客服发出去的订单、物流、退货退款、优惠券、商品卡片 */
  | ({ kind: "card"; id: string; from: "buyer" | "agent"; image: string; title: string; note: string; time: string } & Delivery)
  | { kind: "day"; id: string; text: string }
  /** src 是能播的地址；线上副本里没有原视频，用演示视频顶上 */
  | ({ kind: "video"; id: string; from: "buyer" | "agent"; poster: string; src?: string; duration: string; time: string } & Delivery)
  | { kind: "system"; id: string; text: string; original: string; time: string };

export type Conversation = {
  buyer: string;
  /** 买家自己的头像；没有就按名字生成默认头像 */
  avatar?: string;
  platform: Platform;
  market: string;
  shop: string;
  state: string;
  aiNote: string;
  waited: string;
  limit: string;
  messages: Message[];
};

export type BuyerProfile = {
  name: string;
  /** 买家自己的头像；没有就按名字生成默认头像 */
  avatar?: string;
  nicknameSource: string;
  buyerId: string;
  maskNote: string;
  history: string;
  stage: { steps: string[]; current: number; override: string; auto: string };
  openTickets: number;
  historyCount: number;
  order: Order;
};

export type Order = {
  synced: string;
  number: string;
  invoice: string;
  item: { image: string; title: string; variant: string; qty: number; price: string };
  total: string;
  status: string;
  placed: string;
  shipBy: string;
  carrier: string;
  tracking: string;
  latest: string;
  latestAt: string;
};

const svg = (body: string, w = 96, h = 96) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;

// 占位图是「平台返回的图片」，不是界面元素，颜色直接写在图里
/** 设计系统页用来示意「自定义头像」 */
export const CUSTOM_AVATAR = svg(`<rect width="96" height="96" fill="#2A3346"/><circle cx="66" cy="30" r="12" fill="#F4C95D"/><path d="M0 96V74l26-28 22 22 14-12 34 34v6z" fill="#7FA99B"/>`);
export const product = (bg: string, fg: string, w = 120, h = 120) =>
  svg(`<rect width="${w}" height="${h}" fill="${bg}"/><rect x="${w / 2 - 26}" y="${h / 2 - 22}" width="52" height="40" rx="10" fill="${fg}"/><circle cx="${w / 2}" cy="${h / 2 - 2}" r="11" fill="${bg}"/><circle cx="${w / 2}" cy="${h / 2 - 2}" r="6" fill="${fg}"/>`, w, h);

const VN_PREVIEW = "Hiện tượng giật hình thường do cấu hình thiết bị chưa đầy đủ hoặc sự cố mạng, bạn thử kiểm tra lại giúp mình nhé.";

export const CONVERSATIONS: ConversationRow[] = [
  { id: "c1", buyer: "Vandat", platform: "tiktok", shop: "VNOBSBOT-VN", preview: VN_PREVIEW, lang: "vi", time: "09:41", pinned: true, status: { kind: "overdue", text: "Y1An · 等 9 小时 34 分 · 超过接待时限" } },
  { id: "c2", buyer: "JACKCRING", platform: "tiktok", shop: "VNOBSBOT-VN", preview: VN_PREVIEW, lang: "vi", time: "09:41", pinned: false, status: { kind: "overdue", text: "Y1An · 等 9 小时 34 分 · 超过接待时限" } },
  { id: "c3", buyer: "Vandat", platform: "tiktok", shop: "VNOBSBOT-VN", preview: VN_PREVIEW, lang: "vi", time: "09:41", pinned: false, status: { kind: "handled", source: "平台后台", text: "回复过，可以接手" } },
  { id: "c4", buyer: "Vandat", platform: "shopee", shop: "OBSBOT-MY", preview: VN_PREVIEW, lang: "vi", time: "09:41", pinned: false, status: { kind: "handled", source: "平台后台", text: "回复过，可以接手" } },
];

export const ACTIVE_ID = "c2";

export const CONVERSATION: Conversation = {
  buyer: "JACKCRING",
  platform: "tiktok",
  market: "TH",
  shop: "VNOBSBOT-VN",
  state: "待认领",
  aiNote: "AI 置信度低",
  waited: "48 分钟",
  limit: "15 分钟（商户设置）",
  messages: [
    { kind: "product", id: "m1", image: product("#C8DCEC", "#3D6585"), title: "OBSBOT Meet 2 4K AI Webcam Auto Focus 60fps HDR PC Camera Dual Mic for Live Stream & Gaming", price: "MYR 544.00 – MYR 1,599.00" },
    {
      kind: "text",
      id: "m2",
      from: "buyer",
      lang: "ms",
      text: "Bukan masaalah pada kamera, tapi pada remote, saya kawal di laptop atau handphone tiada masaalah. Tombol pada remote tidak kembali ke tempat asal apabila ditolak ke kanan. arah lain tiada masaaalah.",
      zh: "不是相机的问题，而是遥控器的问题，我在笔记本电脑或手机上控制没有问题。遥控器上的按钮向右推时不会回到原位。其他方向没有问题。",
      time: "21:30",
    },
    { kind: "video", id: "m3", from: "buyer", poster: product("#3B2F2A", "#8A6A55", 90, 160), src: CLIPS.s21, duration: "00:21", time: "21:30" },
    { kind: "system", id: "m4", text: "客服已结束对话", original: "Chat ended by customer service agent.", time: "11:22" },
    {
      kind: "text",
      id: "m5",
      from: "agent",
      lang: "ms",
      text: "Baiklah, selepas anda pulang, cuba dulu kaedah di atas. Jika ada masalah, kami boleh menggantikannya untuk anda, jadi anda tidak perlu risau, kami akan membantu anda sepanjang proses.",
      zh: "我知道了，您回家后先尝试一下上面的方法，有问题的话，我们可以给您更换，所以您不用担心，我们会全程协助您的。",
      time: "21:30",
    },
  ],
};

/** 点「添加图片或视频」后放进来的示例图，最多 9 张 */
export const UPLOADS = [
  product("#4A3728", "#F0D9C4"),
  product("#1F2A44", "#9DB4E0"),
  product("#5B2333", "#F2B8C6"),
  product("#22463A", "#A9DCC6"),
  product("#C8DCEC", "#3D6585"),
  product("#E9D8B4", "#7A5B1E"),
  product("#3B2F5C", "#C9B8F2"),
  product("#D9DDE3", "#4B5563"),
  product("#7A3B12", "#FFD3A8"),
];

export const SEND_LANGUAGES = [
  { value: "en", label: "英语" },
  { value: "th", label: "泰语" },
  { value: "ms", label: "马来语" },
  { value: "vi", label: "越南语" },
];

/** 当前登录的账号 */
export const ACCOUNT = { name: "Jc", email: "jc@demo.test" };

/** 左下角头像菜单里的管理入口 */
export const ACCOUNT_MENU = ["开票", "店铺与链接", "订单与开票", "接待设置", "权限管理", "套餐用量", "商户"] as const;

/** 右栏「更多操作」菜单 */
export const ORDER_ACTIONS = ["开票", "建工单", "发订单卡", "发物流卡"] as const;

export const BUYER: BuyerProfile = {
  name: "JACKCRING",
  nicknameSource: "TikTok 昵称",
  buyerId: "7495992910377159239",
  maskNote: "收件人姓名、电话、地址由平台打码返回，Shopilot 只显示打码后的值。",
  history: "近 180 天 1 单 · THB 1,875.95",
  stage: { steps: ["未确认", "售前", "售中", "售后"], current: 1, override: "手动：Jc 手动改判", auto: "开段时自动判定：订单 261110UF905BK8 COMPLETED 11–15" },
  openTickets: 0,
  historyCount: 97,
  order: {
    synced: "镜像 · 11/13 14:15 同步",
    number: "586945929590703687",
    invoice: "已发送",
    item: {
      image: product("#C8D3DC", "#1F2937"),
      title: "[จัดส่งในประเทศ] ขายดี! เว็บแคม OBSBOT Meet-SE, AI Webcam จิ๋วอัจฉริยะ เหมือนมีผู้ช่วยในทุกการไลฟ์และประชุม | Full HD 1080P@100FPS | ไมค์ตัดเสียงรบกวน | โฟกัสอัตโนมัติ",
      variant: "ชุดพื้นฐาน, สีเทาขั้วอวกาศ",
      qty: 1,
      price: "THB 1,875.95",
    },
    total: "THB 1,875.95",
    status: "DELIVERED",
    placed: "11–03 17:12 下单",
    shipBy: "最晚 11–06 发货",
    carrier: "J&T Express",
    tracking: "JTTH207565273296",
    latest: "Your package has been delivered. Recipient: Customer",
    latestAt: "11–05 18:37",
  },
};

/** 底栏入口 */
/** 加载页上轮着出的话，JC 定稿 */
export const BOOT_LINES = ["六个站点的买家消息，汇到一处。", "六种语言，读成一种。", "你下班了，灯还亮着。", "订单跟着对话走。"] as const;

export const NAV_TABS: NavTab[] = [
  { value: "wb", label: "工作台", icon: "call_to_action", activeIcon: "call_to_action-fill", groups: ["待认领", "我处理中", "他人处理"] },
  { value: "tickets", label: "工单", icon: "assignment_turned_in", activeIcon: "assignment_turned_in-fill", groups: ["和我相关", "全部"] },
  { value: "dashboard", label: "看板", icon: "insert_chart", activeIcon: "insert_chart-fill", groups: ["全局", "数据", "看板（旧）"] },
];

/* 工单页：照设计稿 工单 (2026-12-23) 填 */

export const TICKET_STEPS = ["待处理", "处理中", "已解决"] as const;
export const TICKET_TYPES = ["物流异常", "退货退款", "取消申请", "质量问题", "开票"] as const;

export type Ticket = {
  id: string;
  type: (typeof TICKET_TYPES)[number];
  platform: Platform;
  buyer: string;
  order: string;
  reason: string;
  /** TICKET_STEPS 的下标 */
  step: number;
  progress: string;
  /** 时限已用掉的比例；1 是已超时 */
  used: number;
  deadline: [string, string];
  owner: { name: string; shop: string };
  /** 今天更新的不写日期，今年的写月日，往年的写全 */
  updated: { date?: string; time: string; full: string };
  /** 和当前账号相关 */
  mine: boolean;
  /** 还剩几小时，负数是已超时 */
  left?: number;
  /** 建单的会话 */
  conv?: string;
  /** 详情里选的状态；没有就按 step */
  state?: string;
  /** 关联的商品，没有就用共用的示例 */
  item?: string;
  /** 时间线上比共用示例多出来的记录，新的在后 */
  log?: { text: string; detail: string; source: string }[];
};

const OWNER = { name: "JACKCRING", shop: "THobsbot-TH" };

export const TICKETS: Ticket[] = [
  { id: "T-1185", type: "物流异常", platform: "tiktok", buyer: "minimxll", order: "587075087411808158", reason: "72 小时没有新的物流轨迹", step: 0, progress: "待处理 • 物流异常 • In_Transit", left: 9.5, used: 0.26, deadline: ["剩 9 小时 32 分", "运输中"], owner: OWNER, updated: { time: "21:37", full: "2026/11/19 周四 21:37:08" }, mine: true },
  { id: "T-1183", type: "物流异常", platform: "tiktok", buyer: "minimxll", order: "587075087411808142", reason: "72 小时没有新的物流轨迹", step: 1, progress: "处理中 • 物流异常 • In_Transit", left: 5.2, used: 0.51, deadline: ["剩 5 小时 12 分", "运输中"], owner: OWNER, updated: { date: "11/18", time: "09:41", full: "2026/11/18 周三 09:41:26" }, mine: true },
  { id: "T-1174", type: "退货退款", platform: "shopee", buyer: "vandat_91", order: "261110UF905BK8", reason: "买家申请退货，等仓库签收", step: 2, progress: "已解决 • 2026/08/24 – 21:37", used: 1, deadline: ["已超时 3 天", "平台截止"], owner: OWNER, updated: { date: "2025/11/18", time: "15:02", full: "2025/11/18 周二 15:02:51" }, mine: false },
  { id: "T-1168", type: "物流异常", platform: "tiktok", buyer: "minimxll", order: "587075087411808097", reason: "72 小时没有新的物流轨迹", step: 2, progress: "已解决 • 2026/08/24 – 21:37", used: 1, deadline: ["已超时 3 天", "平台截止"], owner: OWNER, updated: { date: "2025/11/18", time: "11:26", full: "2025/11/18 周二 11:26:14" }, mine: true },
  { id: "T-1161", type: "取消申请", platform: "shopee", buyer: "somchai.k", order: "261108QK773XM2", reason: "买家要求取消，已出库", step: 2, progress: "已解决 • 2026/08/24 – 21:37", used: 1, deadline: ["已超时 2 天", "平台截止"], owner: OWNER, updated: { date: "2025/11/18", time: "08:50", full: "2025/11/18 周二 08:50:37" }, mine: false },
];

/** 工单详情里能选的状态；step 是对应的进度节点 */
export const TICKET_STATES = [
  { value: "待处理", label: "待处理", step: 0 },
  { value: "处理中", label: "处理中", step: 1 },
  { value: "等待中", label: "等待中", step: 1 },
  { value: "已解决", label: "已解决", step: 2 },
];
export const TICKET_OWNERS = [
  { value: "Jc", label: "Jc", role: "管理员" },
  { value: "JACKCRING", label: "JACKCRING", role: "组长" },
  { value: "lsh", label: "lsh", role: "员工" },
];
/** 工单详情里各条工单共用的示例内容 */
export const TICKET_DETAIL = {
  due: "2026-11-18 00:59",
  item: "OBSBOT Meet 2 4K 60FPS Webcam AI Tracking Auto Focus Camera For Live Broadcast Online Meeting WFH ×1 · PHP 5771.00 · 退货中",
  returnId: "2610110BK5UWMG8",
  returnNote: "退货处理中 · 原因「FUNCTIONAL_DMG · ANO TO BAKIT GANITO TONG PRODUCT NIYO!!! BALIK NIYO PERA KO!!」",
  timeline: (t: Ticket) => [
    { text: `平台事件建单 ${t.id} · 退货处理中`, detail: "10/15 02:53 · 指派 测试店主 · 等待中 · 等买家寄回", source: "系统" },
    { text: `lsh 改为 处理中 · ${t.type}`, detail: `11/18 10:45 · 待处理 → 处理中 · ${t.type}`, source: "页面" },
  ],
};

/** 未结工单按类型，从多到少，合计 43 */
export const TICKETS_BY_TYPE = [
  { label: "物流异常", count: 30 },
  { label: "退货退款", count: 5 },
  { label: "取消申请", count: 4 },
  { label: "质量问题", count: 3 },
  { label: "开票", count: 1 },
];

export type PlatformEvent = { id: string; platform: Platform; event: string; ticket: string; status: string; shop: string; due: string; time: string };

export const PLATFORM_EVENTS: PlatformEvent[] = (
  [
    ["tiktok", "T-1159", "15:49"],
    ["shopee", "T-1157", "15:49"],
    ["tiktok", "T-1152", "15:32"],
    ["tiktok", "T-1149", "14:57"],
    ["shopee", "T-1144", "14:20"],
  ] as const
).map(([platform, ticket, time]) => ({ id: ticket, platform, event: "CANCELLATION_REQUEST_SUCCESS", ticket, status: "已取消", shop: "Obsbot-TH", due: "12-01 15:02", time }));
