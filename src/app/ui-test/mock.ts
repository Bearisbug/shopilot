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
  time: string;
  pinned: boolean;
  /** overdue：超过接待时限（黄条）；handled：别处已回复过 */
  status: { kind: "overdue"; text: string } | { kind: "handled"; source: string; text: string };
};

export type Message =
  | { kind: "product"; id: string; image: string; title: string; price: string }
  | { kind: "text"; id: string; from: "buyer" | "agent"; /** 外文这段的语言 */ lang: string; text: string; zh: string; time: string }
  | { kind: "video"; id: string; from: "buyer" | "agent"; poster: string; duration: string; time: string }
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
  order: {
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
};

const svg = (body: string, w = 96, h = 96) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;

// 占位图是「平台返回的图片」，不是界面元素，颜色直接写在图里
/** 设计系统页用来示意「自定义头像」 */
export const CUSTOM_AVATAR = svg(`<rect width="96" height="96" fill="#2A3346"/><circle cx="66" cy="30" r="12" fill="#F4C95D"/><path d="M0 96V74l26-28 22 22 14-12 34 34v6z" fill="#7FA99B"/>`);
const product = (bg: string, fg: string, w = 120, h = 120) =>
  svg(`<rect width="${w}" height="${h}" fill="${bg}"/><rect x="${w / 2 - 26}" y="${h / 2 - 22}" width="52" height="40" rx="10" fill="${fg}"/><circle cx="${w / 2}" cy="${h / 2 - 2}" r="11" fill="${bg}"/><circle cx="${w / 2}" cy="${h / 2 - 2}" r="6" fill="${fg}"/>`, w, h);

const VN_PREVIEW = "Hiện tượng giật hình thường do cấu hình thiết bị chưa đầy đủ hoặc sự cố mạng, bạn thử kiểm tra lại giúp mình nhé.";

export const CONVERSATIONS: ConversationRow[] = [
  { id: "c1", buyer: "Vandat", platform: "tiktok", shop: "VNOBSBOT-VN", preview: VN_PREVIEW, time: "09:41", pinned: true, status: { kind: "overdue", text: "Y1An · 等 9 小时 34 分 · 超过接待时限" } },
  { id: "c2", buyer: "JACKCRING", platform: "tiktok", shop: "VNOBSBOT-VN", preview: VN_PREVIEW, time: "09:41", pinned: false, status: { kind: "overdue", text: "Y1An · 等 9 小时 34 分 · 超过接待时限" } },
  { id: "c3", buyer: "Vandat", platform: "tiktok", shop: "VNOBSBOT-VN", preview: VN_PREVIEW, time: "09:41", pinned: false, status: { kind: "handled", source: "平台后台", text: "回复过，可以接手" } },
  { id: "c4", buyer: "Vandat", platform: "shopee", shop: "OBSBOT-MY", preview: VN_PREVIEW, time: "09:41", pinned: false, status: { kind: "handled", source: "平台后台", text: "回复过，可以接手" } },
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
    { kind: "video", id: "m3", from: "buyer", poster: product("#3B2F2A", "#8A6A55", 90, 160), duration: "00:21", time: "21:30" },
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
export const NAV_TABS: NavTab[] = [
  { value: "wb", label: "工作台", icon: "call_to_action", activeIcon: "call_to_action", tone: "blue", groups: ["待认领", "我处理中", "他人处理"] },
  { value: "tickets", label: "工单", icon: "assignment_turned_in", activeIcon: "assignment_turned_in-fill", tone: "orange", groups: ["和我相关", "全部"] },
  { value: "dashboard", label: "看板", icon: "insert_chart", activeIcon: "insert_chart-fill", tone: "green", groups: [] },
];
