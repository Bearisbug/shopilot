import { CLIPS } from "./clips";
import { type BuyerProfile, BUYER, CONVERSATION, type Message, type Order, type Platform, product, type Ticket, TICKETS } from "./mock";

/* /ui-test 的演示数据：会话、买家、订单、工单互相对得上。店铺、买家、单号都是编的，不含线上真实买家 */

/** queue 待认领，mine 我处理中，team 他人处理，ai AI 接待，done 已结束 */
export type ConvState = "queue" | "mine" | "team" | "ai" | "done";

export type Conv = {
  id: string;
  buyer: string;
  platform: Platform;
  market: string;
  shop: string;
  /** 买家的语言，也是默认的发送语言 */
  lang: string;
  state: ConvState;
  /** 处理人；team 里没有处理人的是平台后台有人回复过 */
  owner?: string;
  /** 转人工的原因 */
  reason: string;
  /** 买家等了多少分钟；null 是没在等 */
  waited: number | null;
  time: string;
  pinned?: boolean;
  /** 不能回复的原因 */
  blocked?: string;
  messages: Message[];
  profile: Omit<BuyerProfile, "order" | "openTickets" | "name"> & { order: Order | null };
};

export type Product = { id: string; image: string; title: string; price: string; stock: number; sku: string };

const IMG = {
  meet: product("#C8DCEC", "#3D6585"),
  tiny: product("#D9DDE3", "#1F2937"),
  tail: product("#E9D8B4", "#7A5B1E"),
  remote: product("#22463A", "#A9DCC6"),
  mount: product("#3B2F5C", "#C9B8F2"),
};

export const PRODUCTS: Product[] = [
  { id: "p1", image: IMG.meet, title: "OBSBOT Meet 2 4K AI Webcam, Auto Focus, HDR, Dual Mic", price: "MYR 544.00", stock: 128, sku: "OB.M2.00012" },
  { id: "p2", image: IMG.tiny, title: "OBSBOT Tiny 2 Lite 4K PTZ Webcam with AI Tracking", price: "MYR 799.00", stock: 36, sku: "OB.T2L.00007" },
  { id: "p3", image: IMG.tail, title: "OBSBOT Tail Air NDI Streaming Camera", price: "MYR 2,199.00 – MYR 2,599.00", stock: 4, sku: "OB.TA.00003" },
  { id: "p4", image: IMG.remote, title: "OBSBOT Tiny Smart Remote Controller 2", price: "MYR 199.00", stock: 0, sku: "OB.RC2.00021" },
  { id: "p5", image: IMG.mount, title: "OBSBOT UVC to HDMI Adapter & Magnetic Mount", price: "MYR 89.00", stock: 212, sku: "OB.MM.00034" },
];

const MASK = BUYER.maskNote;
const STEPS = BUYER.stage.steps;

const buyer = (id: string, platform: Platform, history: string, stage: number, historyCount: number, order: Order | null): Conv["profile"] => ({
  nicknameSource: platform === "tiktok" ? "TikTok 昵称" : "Shopee 用户名",
  buyerId: id,
  maskNote: MASK,
  history,
  stage: { steps: STEPS, current: stage, override: "自动判定", auto: order ? `开段时自动判定：订单 ${order.number} ${order.status}` : "开段时自动判定：近 180 天没有订单" },
  historyCount,
  order,
});

const order = (o: Partial<Order> & Pick<Order, "number" | "status" | "total"> & { item: Order["item"] }): Order => ({
  synced: "镜像 · 3 分钟前同步",
  invoice: "未开票",
  placed: "12–22 10:06 下单",
  shipBy: "最晚 12–25 发货",
  carrier: "未发货",
  tracking: "暂无运单号",
  latest: "Seller is preparing the parcel",
  latestAt: "12–22 10:06",
  ...o,
});

const item = (image: string, title: string, variant: string, price: string, qty = 1) => ({ image, title, variant, qty, price });
const buy = (id: string, lang: string, text: string, zh: string | undefined, time: string): Message => ({ kind: "text", id, from: "buyer", lang, text, zh, time });
const say = (id: string, lang: string, text: string, zh: string | undefined, time: string, by?: string): Message => ({ kind: "text", id, from: "agent", lang, text, zh, time, by });
const day = (id: string, text: string): Message => ({ kind: "day", id, text });

/** 默认会话前两天的往来，36 条：够长，用来看滚动、合组、日期和头像吸顶 */
const HISTORY: Message[] = [
  day("hd1", "12 月 14 日"),
  buy("h1", "ms", "Hai, kamera Meet 2 ni boleh guna dengan Mac tak?", "你好，这款 Meet 2 能在 Mac 上用吗？", "10:02"),
  buy("h2", "ms", "Saya guna MacBook Air M2.", "我用的是 MacBook Air M2。", "10:02"),
  buy("h3", "ms", "Nak guna untuk live TikTok juga.", "还想用来做 TikTok 直播。", "10:03"),
  say("h4", "ms", "Hai! Boleh, sambung terus dengan USB-C, tak perlu pasang driver.", "你好！可以，USB-C 直接接上，不用装驱动。", "10:06", "AI"),
  say("h5", "ms", "Untuk live TikTok, pilih kamera OBSBOT Meet 2 dalam TikTok LIVE Studio.", "做 TikTok 直播时，在 TikTok LIVE Studio 里选 OBSBOT Meet 2 就行。", "10:06", "AI"),
  buy("h6", "ms", "Kalau guna di telefon boleh?", "在手机上能用吗？", "10:11"),
  say("h7", "ms", "Meet 2 direka untuk komputer. Untuk telefon, Android yang menyokong UVC boleh cuba, tetapi kami tidak jamin semua model.", "Meet 2 是给电脑设计的。支持 UVC 的安卓手机可以试，但不保证所有型号都能用。", "10:12", "AI"),
  buy("h8", "ms", "Ok faham. Remote sekali ke dalam kotak?", "明白了。盒子里带遥控器吗？", "10:15"),
  say("h9", "ms", "Remote dijual berasingan. Set pakej ada remote dan tripod.", "遥控器单独卖。套装里有遥控器和三脚架。", "10:16", "AI"),
  { kind: "card", id: "h10", from: "agent", image: IMG.remote, title: "OBSBOT Tiny Smart Remote Controller 2", note: "MYR 199.00", time: "10:16", by: "AI" },
  buy("h11", "ms", "Ok saya beli set tu. Terima kasih 🙏", "好，我买那个套装。谢谢 🙏", "10:24"),
  say("h12", "ms", "Terima kasih! Pesanan akan dipos dalam 1 hari bekerja.", "谢谢！订单会在 1 个工作日内寄出。", "10:25", "AI"),
  day("hd2", "昨天"),
  buy("h13", "ms", "Hai, barang dah sampai.", "你好，东西到了。", "19:40"),
  buy("h14", "ms", "Tapi remote macam ada masalah.", "但是遥控器好像有问题。", "19:40"),
  { kind: "image", id: "h15", from: "buyer", src: product("#22463A", "#A9DCC6"), time: "19:41" },
  { kind: "image", id: "h16", from: "buyer", src: product("#4A3728", "#F0D9C4"), time: "19:42" },
  buy("h17", "ms", "Butang tengah tu longgar sikit.", "中间那个按钮有点松。", "19:43"),
  say("h18", "ms", "Maaf atas kesulitan ini. Boleh beritahu lampu pada remote berwarna apa bila ditekan?", "抱歉给您添麻烦了。按下去的时候，遥控器上的灯是什么颜色？", "19:52", "lsh"),
  buy("h19", "ms", "Biru, lepas tu padam.", "蓝色，然后就灭了。", "19:55"),
  say("h20", "ms", "Baik, maksudnya bateri ada kuasa. Cuba pasangkan semula remote dengan kamera.", "好的，说明电池有电。请把遥控器和相机重新配对试试。", "19:58", "lsh"),
  say("h21", "ms", "Tekan dan tahan butang kuasa 3 saat sampai lampu berkelip.", "长按电源键 3 秒，直到灯闪烁。", "19:58", "lsh"),
  say("h22", "ms", "Kemudian buka OBSBOT Center, pilih Remote, tekan Pair.", "然后打开 OBSBOT Center，选「遥控器」，点「配对」。", "19:59", "lsh"),
  buy("h23", "ms", "Ok saya cuba dulu.", "好，我先试试。", "20:01"),
  buy("h24", "ms", "Dah pair, kamera boleh zoom.", "配对好了，相机能变焦了。", "20:14"),
  buy("h25", "ms", "Tapi bila tolak ke kanan, kamera terus pusing tak berhenti.", "但是往右推的时候，相机一直转停不下来。", "20:14"),
  { kind: "video", id: "h26", from: "buyer", poster: product("#1F2A44", "#9DB4E0", 90, 160), src: CLIPS.s18, duration: "00:18", time: "20:16" },
  { kind: "image", id: "h34", from: "buyer", src: product("#5B2333", "#F2B8C6"), time: "20:16" },
  { kind: "video", id: "h35", from: "buyer", poster: product("#22463A", "#A9DCC6", 160, 90), src: CLIPS.wide, duration: "00:12", time: "20:17" },
  { kind: "image", id: "h36", from: "buyer", src: product("#E9D8B4", "#7A5B1E"), time: "20:17" },
  say("h27", "ms", "Terima kasih atas video. Kami akan semak dengan pasukan teknikal.", "谢谢您的视频，我们跟技术同事确认一下。", "20:22", "lsh"),
  buy("h28", "ms", "Berapa lama ya? Esok saya ada live.", "要多久？我明天有直播。", "20:25"),
  say("h29", "ms", "Esok sebelum tengah hari kami akan balas. Buat sementara, boleh kawal melalui OBSBOT Center.", "明天中午前回复您。这期间可以先用 OBSBOT Center 控制。", "20:28", "lsh"),
  buy("h30", "ms", "Ok, tapi susah sikit nak kawal masa live.", "行，就是直播的时候不太好操作。", "20:31"),
  say("h31", "ms", "Faham. Kalau memang rosak, kami akan tukar yang baru.", "理解。如果确实是坏的，我们给您换新的。", "20:33", "lsh"),
  buy("h32", "ms", "Baik, saya tunggu.", "好的，我等着。", "20:34"),
  buy("h33", "ms", "👍", undefined, "20:34"),
  day("hd3", "今天"),
];

export const CONVS: Conv[] = [
  // ── 待认领 ──
  {
    id: "c1", buyer: "somchai.k", platform: "shopee", market: "TH", shop: "OBSBOT-TH", lang: "th", state: "queue", reason: "买家要求人工", waited: 574, time: "09:41", pinned: true,
    messages: [
      day("d1", "昨天"),
      buy("1", "th", "สวัสดีครับ ผมสั่งผิดรุ่น ขอยกเลิกออเดอร์ได้ไหมครับ", "您好，我下错型号了，可以取消订单吗？", "23:52"),
      say("2", "th", "ได้รับข้อความแล้วค่ะ รอสักครู่นะคะ", "收到您的消息了，请稍等。", "23:52", "AI"),
      day("d2", "今天"),
      buy("3", "th", "ยังไม่มีใครตอบเลยครับ ขอคุยกับเจ้าหน้าที่ได้ไหม", "还是没有人回复，能和客服人员说吗？", "00:07"),
      buy("4", "th", "ถ้าส่งของแล้วผมจะไม่รับนะครับ", "如果已经发货，我就拒收了。", "09:41"),
    ],
    profile: buyer("1170319001", "shopee", "近 180 天 3 单 · THB 9,420.00", 2, 4, order({ number: "261221QK773XM2", status: "READY_TO_SHIP", total: "THB 6,290.00", item: item(IMG.tiny, "OBSBOT Tiny 2 Lite เว็บแคม 4K PTZ ติดตามด้วย AI", "สีดำ", "THB 6,290.00") })),
  },
  { id: "c2", buyer: CONVERSATION.buyer, platform: CONVERSATION.platform, market: CONVERSATION.market, shop: CONVERSATION.shop, lang: "ms", state: "queue", reason: "AI 置信度低", waited: 48, time: "21:30", messages: [...HISTORY, ...CONVERSATION.messages], profile: BUYER },
  {
    id: "c3", buyer: "Nguyễn Thị Lan", platform: "tiktok", market: "VN", shop: "OBSBOT-VN", lang: "vi", state: "queue", reason: "非文本消息", waited: 6, time: "10:09",
    messages: [
      day("d1", "今天"),
      buy("1", "vi", "Shop ơi, camera bị giật hình khi mình livestream.", "店家，我直播的时候摄像头画面卡顿。", "10:07"),
      { kind: "image", id: "2", from: "buyer", src: product("#1F2A44", "#9DB4E0"), time: "10:08" },
      { kind: "video", id: "3", from: "buyer", poster: product("#3B2F2A", "#8A6A55", 90, 160), src: CLIPS.s14, duration: "00:14", time: "10:09" },
    ],
    profile: buyer("7021436810468230301", "tiktok", "近 180 天 1 单 · VND 3,490,000", 3, 1, order({ number: "576486316948490301", status: "DELIVERED", total: "VND 3,490,000", invoice: "已发送", placed: "12–14 20:31 下单", shipBy: "12–15 已发货", carrier: "GHN", tracking: "GHN8842016573", latest: "Giao hàng thành công", latestAt: "12–18 16:20", item: item(IMG.meet, "OBSBOT Meet 2 Webcam 4K AI, lấy nét tự động", "Xám", "VND 3,490,000") })),
  },
  {
    id: "c4", buyer: "chloelim.sg", platform: "shopee", market: "SG", shop: "OBSBOT-SG", lang: "en", state: "queue", reason: "店铺未开 AI", waited: 2, time: "10:13",
    messages: [
      day("d1", "今天"),
      { kind: "product", id: "1", image: IMG.tail, title: PRODUCTS[2].title, price: "SGD 639.00" },
      buy("2", "en", "Hi, is this in stock? Does it work with OBS over NDI, and do I need a separate licence?", "你好，这个有现货吗？能通过 NDI 接 OBS 吗，需要另外买授权吗？", "10:13"),
    ],
    profile: buyer("1180420001", "shopee", "近 180 天没有订单", 1, 0, null),
  },
  {
    id: "c5", buyer: "ร้านกล้องและอุปกรณ์ไลฟ์สดครบวงจร สาขาลาดพร้าว_official_store_bangkok", platform: "tiktok", market: "TH", shop: "OBSBOT Official Store Thailand – Live Streaming", lang: "th", state: "queue", reason: "命中转人工关键词", waited: 21, time: "09:54",
    messages: [
      day("d1", "今天"),
      buy("1", "th", "ต้องการสั่งซื้อจำนวนมาก 25 ตัว สำหรับสาขาทั้งหมดของเรา ขอใบเสนอราคาพร้อมใบกำกับภาษีเต็มรูปแบบ และอยากทราบว่าจัดส่งแยกตามสาขาได้หรือไม่ รายชื่อสาขาอยู่ในลิงก์นี้ https://example.test/branches/2026/thailand/delivery-list?region=all&format=full&token=0000000000000000000000000000", "我们要给所有分店批量采购 25 台，请给报价单和完整税务发票，另外想知道能不能按分店分开发货。分店名单在这个链接里 https://example.test/branches/2026/thailand/delivery-list?region=all&format=full&token=0000000000000000000000000000", "09:53"),
      buy("2", "th", "👍👍👍", undefined, "09:54"),
    ],
    profile: buyer("7021436810468230999888777", "tiktok", "近 180 天 128 单 · THB 1,284,560.00", 1, 1286, order({ number: "576486316948490999", status: "UNPAID", total: "THB 157,250.00", placed: "12–25 09:50 下单", shipBy: "付款后 2 天内发货", latest: "Waiting for payment", latestAt: "12–25 09:50", item: item(IMG.tiny, "[จัดส่งในประเทศ] OBSBOT Tiny 2 Lite เว็บแคม 4K PTZ ติดตามด้วย AI สำหรับไลฟ์สด ประชุมออนไลน์ และการเรียนการสอน รับประกัน 1 ปี", "สีดำ, ชุดพร้อมขาตั้งและรีโมต", "THB 6,290.00", 25) })),
  },
  {
    id: "q1", buyer: "Siti Nurhaliza", platform: "tiktok", market: "MY", shop: "OBSBOT-MY", lang: "ms", state: "queue", reason: "买家要求人工", waited: 18, time: "09:57",
    messages: [
      day("d1", "今天"),
      buy("1", "ms", "Hai, saya nak tukar alamat penghantaran.", "你好，我想改收货地址。", "09:55"),
      buy("2", "ms", "Boleh bercakap dengan staf?", "能和工作人员说吗？", "09:57"),
    ],
    profile: buyer("7021436810468230401", "tiktok", "近 180 天 1 单 · MYR 544.00", 2, 1, order({ number: "576486316948490401", status: "AWAITING_SHIPMENT", total: "MYR 544.00", item: item(IMG.meet, PRODUCTS[0].title, "Black", "MYR 544.00") })),
  },
  {
    id: "q2", buyer: "ploy_studio", platform: "shopee", market: "TH", shop: "OBSBOT-TH", lang: "th", state: "queue", reason: "AI 置信度低", waited: 11, time: "10:04",
    messages: [
      day("d1", "今天"),
      buy("1", "th", "กล้องรุ่นนี้ใช้กับ Zoom ได้ไหมคะ", "这款相机能用在 Zoom 上吗？", "10:03"),
      say("2", "th", "ใช้ได้ค่ะ เลือกกล้อง OBSBOT ในการตั้งค่าวิดีโอของ Zoom ได้เลยค่ะ", "可以，在 Zoom 的视频设置里选 OBSBOT 就行。", "10:03", "AI"),
      buy("3", "th", "แล้วใช้สองตัวพร้อมกันได้ไหมคะ", "那能同时用两台吗？", "10:04"),
    ],
    profile: buyer("1190420002", "shopee", "近 180 天 1 单 · THB 6,290.00", 2, 1, order({ number: "261224QX02MV7", status: "READY_TO_SHIP", total: "THB 6,290.00", item: item(IMG.tiny, PRODUCTS[1].title, "Black", "THB 6,290.00") })),
  },
  {
    id: "q3", buyer: "Lê Hoàng Nam", platform: "tiktok", market: "VN", shop: "OBSBOT-VN", lang: "vi", state: "queue", reason: "命中转人工关键词", waited: 9, time: "10:06",
    messages: [
      day("d1", "今天"),
      buy("1", "vi", "Hàng bị móp hộp, mình muốn trả lại.", "包装盒压坏了，我想退货。", "10:06"),
    ],
    profile: buyer("7021436810468230403", "tiktok", "近 180 天 1 单 · VND 3,490,000", 3, 1, order({ number: "576486316948490403", status: "DELIVERED", total: "VND 3,490,000", placed: "12–18 15:20 下单", shipBy: "12–19 已发货", carrier: "J&T Express", tracking: "JT630018830003", latest: "Parcel delivered", latestAt: "12–23 14:36", item: item(IMG.meet, PRODUCTS[0].title, "Black", "VND 3,490,000") })),
  },
  {
    id: "q4", buyer: "kelvin.tan88", platform: "shopee", market: "SG", shop: "OBSBOT-SG", lang: "en", state: "queue", reason: "非文本消息", waited: 8, time: "10:07",
    messages: [
      day("d1", "今天"),
      buy("1", "en", "The mount doesn't fit my monitor.", "支架装不到我的显示器上。", "10:06"),
      { kind: "image", id: "2", from: "buyer", src: product("#3B2F5C", "#C9B8F2"), time: "10:07" },
    ],
    profile: buyer("1190420004", "shopee", "近 180 天 1 单 · SGD 39.00", 3, 1, order({ number: "261224QX04MV7", status: "COMPLETED", total: "SGD 39.00", placed: "12–18 15:20 下单", shipBy: "12–19 已发货", carrier: "J&T Express", tracking: "JT630018830004", latest: "Parcel delivered", latestAt: "12–23 14:36", item: item(IMG.mount, PRODUCTS[4].title, "Black", "SGD 39.00") })),
  },
  {
    id: "q5", buyer: "Nur Aina", platform: "tiktok", market: "MY", shop: "OBSBOT-MY", lang: "ms", state: "queue", reason: "店铺未开 AI", waited: 7, time: "10:08",
    messages: [
      day("d1", "今天"),
      buy("1", "ms", "Ada warna putih tak?", "有白色的吗？", "10:08"),
    ],
    profile: buyer("7021436810468230405", "tiktok", "近 180 天没有订单", 1, 0, null),
  },
  {
    id: "q6", buyer: "Nattapong W.", platform: "tiktok", market: "TH", shop: "OBSBOT-TH", lang: "th", state: "queue", reason: "买家要求人工", waited: 6, time: "10:09",
    messages: [
      day("d1", "今天"),
      buy("1", "th", "พัสดุขึ้นว่าจัดส่งสำเร็จ แต่ยังไม่ได้รับของครับ", "包裹显示已签收，但我还没收到。", "10:09"),
    ],
    profile: buyer("7021436810468230406", "tiktok", "近 180 天 1 单 · THB 1,875.95", 3, 1, order({ number: "576486316948490406", status: "DELIVERED", total: "THB 1,875.95", placed: "12–18 15:20 下单", shipBy: "12–19 已发货", carrier: "J&T Express", tracking: "JT630018830006", latest: "Parcel delivered", latestAt: "12–23 14:36", item: item(IMG.remote, PRODUCTS[3].title, "Black", "THB 1,875.95") })),
  },
  {
    id: "q7", buyer: "Phạm Gia Bảo", platform: "shopee", market: "VN", shop: "OBSBOT-VN", lang: "vi", state: "queue", reason: "AI 置信度低", waited: 5, time: "10:10",
    messages: [
      day("d1", "今天"),
      buy("1", "vi", "Tail Air có chạy NDI không dây được không shop?", "Tail Air 能用无线 NDI 吗？", "10:10"),
    ],
    profile: buyer("1190420007", "shopee", "近 180 天没有订单", 1, 0, null),
  },
  {
    id: "q8", buyer: "Rachel Goh", platform: "tiktok", market: "SG", shop: "OBSBOT-SG", lang: "en", state: "queue", reason: "命中转人工关键词", waited: 4, time: "10:11",
    messages: [
      day("d1", "今天"),
      buy("1", "en", "I was charged twice for the same order.", "同一个订单扣了我两次款。", "10:10"),
      buy("2", "en", "Please check urgently, thanks.", "请尽快核实，谢谢。", "10:11"),
    ],
    profile: buyer("7021436810468230408", "tiktok", "近 180 天 1 单 · SGD 259.00", 2, 1, order({ number: "576486316948490408", status: "AWAITING_SHIPMENT", total: "SGD 259.00", item: item(IMG.tiny, PRODUCTS[1].title, "Black", "SGD 259.00") })),
  },
  {
    id: "q9", buyer: "amir_production", platform: "shopee", market: "MY", shop: "OBSBOT-MY", lang: "ms", state: "queue", reason: "店铺未开 AI", waited: 3, time: "10:12",
    messages: [
      day("d1", "今天"),
      buy("1", "ms", "Boleh keluarkan invois atas nama syarikat?", "能开公司抬头的发票吗？", "10:12"),
    ],
    profile: buyer("1190420009", "shopee", "近 180 天 1 单 · MYR 1,598.00", 2, 1, order({ number: "261224QX09MV7", status: "READY_TO_SHIP", total: "MYR 1,598.00", item: item(IMG.tiny, PRODUCTS[1].title, "Black", "MYR 799.00", 2) })),
  },
  {
    id: "q10", buyer: "Kanya Boonmee", platform: "tiktok", market: "TH", shop: "OBSBOT-TH", lang: "th", state: "queue", reason: "AI 置信度低", waited: 1, time: "10:14",
    messages: [
      day("d1", "今天"),
      buy("1", "th", "สวัสดีค่ะ มีโปรโมชั่นปีใหม่ไหมคะ", "你好，有新年促销吗？", "10:14"),
    ],
    profile: buyer("7021436810468230410", "tiktok", "近 180 天没有订单", 1, 0, null),
  },
  // ── 我处理中 ──
  {
    id: "m1", buyer: "Farah Hanim", platform: "tiktok", market: "MY", shop: "OBSBOT-MY", lang: "ms", state: "mine", owner: "Jc", reason: "", waited: 3, time: "10:12", pinned: true,
    messages: [
      day("d1", "今天"),
      { kind: "card", id: "1", from: "buyer", image: IMG.meet, title: "订单 576486316948490101", note: "MYR 544.00 · 待发货", time: "09:58" },
      buy("2", "ms", "Hai, boleh pos hari ni? Nak guna hujung minggu ni.", "你好，今天能寄出吗？这个周末要用。", "09:58"),
      say("3", "ms", "Hai Farah! Pesanan akan dipos hari ini sebelum jam 5 petang.", "你好 Farah！订单今天下午 5 点前寄出。", "10:01", "Jc"),
      buy("4", "ms", "Terima kasih! Ada nombor tracking?", "谢谢！有运单号吗？", "10:12"),
    ],
    profile: buyer("7021436810468230101", "tiktok", "近 180 天 2 单 · MYR 743.00", 2, 2, order({ number: "576486316948490101", status: "AWAITING_SHIPMENT", total: "MYR 544.00", item: item(IMG.meet, PRODUCTS[0].title, "Grey", "MYR 544.00") })),
  },
  {
    id: "m2", buyer: "Jason Lee", platform: "tiktok", market: "MY", shop: "OBSBOT-MY", lang: "en", state: "mine", owner: "Jc", reason: "", waited: null, time: "09:36",
    messages: [
      day("d1", "昨天"),
      buy("1", "en", "I ordered the black one but received grey. Already submitted a return.", "我订的是黑色，收到的是灰色，已经提交退货了。", "18:20"),
      say("2", "en", "Sorry Jason! We'll check the return request and get back to you.", "抱歉 Jason！我们先核对退货申请，再回复您。", "18:31", "Jc"),
      { kind: "card", id: "3", from: "agent", image: IMG.tiny, title: "退货退款 4035318504086610102", note: "MYR 799.00 · 等待买家寄回", time: "18:32", by: "Jc" },
      day("d2", "今天"),
      { kind: "text", id: "4", from: "agent", lang: "en", text: "The return label is ready. Please drop the parcel at any J&T point within 3 days.", zh: "退货面单已经好了，请在 3 天内把包裹送到任意 J&T 网点。", time: "09:36", by: "Jc", send: "failed" },
    ],
    profile: buyer("7021436810468230102", "tiktok", "近 180 天 1 单 · MYR 799.00", 3, 1, order({ number: "576486316948490102", status: "RETURN_IN_PROGRESS", total: "MYR 799.00", placed: "12–15 14:02 下单", shipBy: "12–16 已发货", carrier: "J&T Express", tracking: "JT630018827451", latest: "Return requested: wrong product was sent", latestAt: "12–24 18:19", item: item(IMG.tiny, PRODUCTS[1].title, "Black", "MYR 799.00") })),
  },
  {
    id: "m3", buyer: "priyanair", platform: "shopee", market: "SG", shop: "OBSBOT-SG", lang: "en", state: "mine", owner: "Jc", reason: "", waited: null, time: "12-16", blocked: "买家最后一次发言已超过 7 天，平台不允许再发消息。",
    messages: [
      day("d1", "12 月 16 日"),
      buy("1", "en", "App says delivered but I didn't receive anything. Can you check with the courier?", "应用显示已签收，但我什么都没收到，能找快递核实一下吗？", "11:02"),
      say("2", "en", "Hi Priya, we've opened a case with the courier and will update you here.", "你好 Priya，已经向快递公司报了单，有进展在这里告诉您。", "11:15", "Jc"),
    ],
    profile: buyer("1180420003", "shopee", "近 180 天 1 单 · SGD 178.00", 3, 1, order({ number: "261205P6GT2R8F", status: "DELIVERED", total: "SGD 178.00", placed: "12–05 08:44 下单", shipBy: "12–06 已发货", carrier: "SPX Express", tracking: "SPXSG0428816623", latest: "Parcel delivered at doorstep", latestAt: "12–15 19:03", item: item(IMG.meet, PRODUCTS[0].title, "White", "SGD 178.00") })),
  },
  // ── 他人处理 ──
  {
    id: "t1", buyer: "tanweiming88", platform: "shopee", market: "MY", shop: "OBSBOT-MY", lang: "en", state: "team", owner: "lsh", reason: "", waited: 12, time: "10:03",
    messages: [
      day("d1", "今天"),
      buy("1", "en", "Hi, I ordered 2 mounts. Can I change one to a remote before you ship?", "你好，我订了 2 个支架，发货前能把一个换成遥控器吗？", "09:20"),
      say("2", "en", "Let me check with the warehouse, one moment please.", "我问一下仓库，请稍等。", "09:26", "lsh"),
      buy("3", "en", "Hello? Need to know before it ships please.", "在吗？发货前需要知道结果。", "10:03"),
    ],
    profile: buyer("1170319002", "shopee", "近 180 天 1 单 · MYR 178.00", 2, 1, order({ number: "261225R3HN8P2B", status: "READY_TO_SHIP", total: "MYR 178.00", item: item(IMG.mount, PRODUCTS[4].title, "Black", "MYR 89.00", 2) })),
  },
  {
    id: "t2", buyer: "Trần Minh Đức", platform: "tiktok", market: "VN", shop: "OBSBOT-VN", lang: "vi", state: "team", reason: "", waited: null, time: "08:47",
    messages: [
      day("d1", "今天"),
      buy("1", "vi", "Cho mình hỏi mã vận đơn với ạ.", "请问运单号是多少？", "08:40"),
      say("2", "vi", "Dạ đơn đang được giao, anh xem mã vận đơn trong mục đơn hàng giúp shop nhé.", "订单正在派送，运单号在订单页里可以看到。", "08:47", "平台后台"),
    ],
    profile: buyer("7021436810468230302", "tiktok", "近 180 天 1 单 · VND 890,000", 2, 1, order({ number: "576486316948490302", status: "IN_TRANSIT", total: "VND 890,000", placed: "12–21 13:15 下单", shipBy: "12–22 已发货", carrier: "GHTK", tracking: "GHTK771902385", latest: "Đơn hàng đang được giao", latestAt: "12–25 07:58", item: item(IMG.remote, "OBSBOT Remote 2", "Đen", "VND 890,000") })),
  },
  {
    id: "t3", buyer: "marcus_ong", platform: "shopee", market: "SG", shop: "OBSBOT-SG", lang: "en", state: "team", owner: "JACKCRING", reason: "", waited: null, time: "09:12",
    messages: [
      day("d1", "今天"),
      buy("1", "en", "When will this be shipped? Need it by Friday.", "什么时候发货？周五前需要。", "09:02"),
      say("2", "en", "Hi Marcus, we ship within 1 working day, so Friday should be fine.", "你好 Marcus，1 个工作日内发货，周五前没问题。", "09:10", "JACKCRING"),
      buy("3", "en", "Great, thanks!", "太好了，谢谢！", "09:12"),
    ],
    profile: buyer("1180420002", "shopee", "近 180 天 1 单 · SGD 259.00", 2, 0, order({ number: "261225F8KD3S6E", status: "CANCELLED", total: "SGD 259.00", latest: "Order cancelled by buyer", latestAt: "12–25 09:40", item: item(IMG.tiny, PRODUCTS[1].title, "Black", "SGD 259.00") })),
  },
];

/** 菜单里「来一条新会话」依次放进来的会话 */
export const INCOMING: Conv[] = [
  {
    id: "n1", buyer: "Hafiz Rahman", platform: "tiktok", market: "MY", shop: "OBSBOT-MY", lang: "ms", state: "queue", reason: "AI 置信度低", waited: 0, time: "",
    messages: [buy("1", "ms", "Remote ni boleh guna dengan Tiny 2 Lite tak?", "这个遥控器能配 Tiny 2 Lite 用吗？", "")],
    profile: buyer("7021436810468230104", "tiktok", "近 180 天没有订单", 1, 0, null),
  },
  {
    id: "n2", buyer: "Phạm Thu Hà", platform: "tiktok", market: "VN", shop: "OBSBOT-VN", lang: "vi", state: "queue", reason: "买家要求人工", waited: 0, time: "",
    messages: [buy("1", "vi", "Shop có hoá đơn VAT không ạ?", "店里能开增值税发票吗？", "")],
    profile: buyer("7021436810468230303", "tiktok", "近 180 天 1 单 · VND 3,490,000", 3, 1, order({ number: "576486316948490303", status: "COMPLETED", total: "VND 3,490,000", carrier: "GHN", tracking: "GHN8842016999", latest: "Giao hàng thành công", latestAt: "12–20 11:08", item: item(IMG.meet, "OBSBOT Meet 2 Webcam 4K AI", "Xám", "VND 3,490,000") })),
  },
];

/** 快捷回复：选一条放进输入框，发送时有现成译文 */
export const QUICK_REPLIES: { title: string; zh: string; to: Record<string, string> }[] = [
  { title: "问候", zh: "您好，很高兴为您服务，请问有什么可以帮您？", to: { en: "Hi, happy to help! What can we do for you?", th: "สวัสดีค่ะ ยินดีให้บริการค่ะ มีอะไรให้ช่วยไหมคะ", ms: "Hai, kami sedia membantu! Apa yang boleh kami bantu?", vi: "Chào bạn, shop rất vui được hỗ trợ. Bạn cần giúp gì ạ?" } },
  { title: "今天发货", zh: "您的订单今天会发出，发出后可以在订单页看到运单号。", to: { en: "Your order ships today. The tracking number will appear on your order page.", th: "คำสั่งซื้อของคุณจะจัดส่งวันนี้ค่ะ ดูเลขพัสดุได้ในหน้าคำสั่งซื้อค่ะ", ms: "Pesanan anda akan dipos hari ini. Nombor tracking akan dipaparkan di halaman pesanan.", vi: "Đơn của bạn sẽ được gửi hôm nay. Mã vận đơn sẽ hiện trong trang đơn hàng ạ." } },
  { title: "请拍照", zh: "麻烦您拍一张照片或一段视频，我们马上核实。", to: { en: "Could you send us a photo or a short video? We'll check it right away.", th: "รบกวนส่งรูปหรือวิดีโอสั้น ๆ ให้เราตรวจสอบทันทีนะคะ", ms: "Boleh hantar gambar atau video pendek? Kami akan semak segera.", vi: "Bạn gửi giúp shop ảnh hoặc video ngắn để shop kiểm tra ngay nhé." } },
];

/** 发出消息几秒后买家的回话 */
export const BUYER_REPLY: Record<string, [string, string]> = {
  en: ["OK, thank you!", "好的，谢谢！"],
  th: ["โอเคค่ะ ขอบคุณค่ะ", "好的，谢谢。"],
  ms: ["Baik, terima kasih!", "好的，谢谢！"],
  vi: ["Dạ vâng, cảm ơn shop ạ.", "好的，谢谢店家。"],
};

export const COUPONS = ["满 MYR 200 减 20", "全店 9 折，最高减 MYR 50", "包邮券"];

/* ── 工单 ── */

/** 时限：total 是总时长（小时），left 是还剩几小时，负数是已超时 */
export function deadline(left: number, total: number, note: string): Pick<Ticket, "left" | "used" | "deadline"> {
  const h = Math.floor(Math.abs(left));
  const span = h >= 48 ? `${Math.floor(h / 24)} 天` : `${h} 小时${left > 0 ? ` ${Math.round((left % 1) * 60)} 分` : ""}`;
  return left > 0 ? { left, used: Math.max(1 - left / total, 0.02), deadline: [`剩 ${span}`, note] } : { left, used: 1, deadline: [`已超时 ${span}`, "平台截止"] };
}

const REASON = {
  物流异常: ["72 小时没有新的物流轨迹", "派送失败两次，买家联系不上", "显示已签收，买家说没收到"],
  退货退款: ["买家申请退货，等仓库签收", "收到的颜色不对", "少发了支架"],
  取消申请: ["买家要求取消，还没出库", "买家下错型号"],
  质量问题: ["遥控器按键不回弹", "直播时画面卡顿"],
  开票: ["买家要完整税务发票"],
} as const;
const BUYERS = ["nurul.aisyah92", "Kittipong", "aina.zul", "dgoh.sg", "Mei Ling", "Napatsorn K.", "arjunk_my", "kelvin.tay"];
const SHOP_NAMES = ["OBSBOT-MY", "OBSBOT-TH", "OBSBOT-SG", "OBSBOT-VN"];
const OWNERS = ["Jc", "JACKCRING", "lsh"];
/** 剩余小时：先是 3 张已超时、5 张 6 小时内到期，后面的都宽松 */
const LEFT = [-50, -9, -3, 0.7, 1.5, 2.8, 4.2, 5.4];

/** 某一类工单里补几张未结的 */
const more = (type: keyof typeof REASON, count: number) => Array.from({ length: count }, (_, n) => ({ type, reason: REASON[type][n % REASON[type].length] }));

/** 和会话关联的工单，在买家信息里能看到 */
const LINKED: Ticket[] = [
  { id: "T-1231", type: "退货退款", platform: "tiktok", buyer: "Jason Lee", order: "576486316948490102", reason: "收到的颜色不对", step: 1, state: "等待中", progress: "等待中 • 等买家寄回", ...deadline(31.5, 72, "退货中"), owner: { name: "Jc", shop: "OBSBOT-MY" }, updated: { time: "09:36", full: "2026/12/25 周五 09:36:12" }, mine: true, conv: "m2", item: "OBSBOT Tiny 2 Lite 4K PTZ Webcam with AI Tracking ×1 · MYR 799.00 · 退货中", log: [{ text: "平台事件建单 T-1231 · 退货退款", detail: "12/24 18:19 · 指派 Jc · 待处理", source: "系统" }, { text: "Jc 改为 等待中 · 退货退款", detail: "12/25 09:36 · 待处理 → 等待中 · 等买家寄回", source: "页面" }] },
  { id: "T-1230", type: "物流异常", platform: "shopee", buyer: "priyanair", order: "261205P6GT2R8F", reason: "显示已签收，买家说没收到", step: 1, state: "处理中", progress: "处理中 • 物流异常 • Delivered", ...deadline(3.6, 48, "已签收"), owner: { name: "Jc", shop: "OBSBOT-SG" }, updated: { date: "12/24", time: "17:20", full: "2026/12/24 周四 17:20:45" }, mine: true, conv: "m3", item: "OBSBOT Meet 2 4K AI Webcam ×1 · SGD 178.00 · 已签收", log: [{ text: "Jc 从会话建单 T-1230", detail: "12/16 11:14 · 指派 Jc · 待处理", source: "页面" }, { text: "Jc 改为 处理中 · 物流异常", detail: "12/24 17:20 · 已向快递报单", source: "页面" }] },
];

// 加上 LINKED 和设计稿里那几张，未结正好 43 张，各类型张数和「按类型」的环图一致
const GENERATED: Ticket[] = [...more("退货退款", 4), ...more("质量问题", 3), ...more("取消申请", 4), ...more("开票", 1), ...more("物流异常", 27)].map(({ type, reason }, i) => {
  const step = i % 3 === 0 ? 0 : 1;
  const waiting = i % 3 === 2;
  const state = step === 0 ? "待处理" : waiting ? "等待中" : "处理中";
  const owner = OWNERS[i % 3];
  const hh = `${8 + ((i * 5) % 12)}`.padStart(2, "0");
  const mm = `${(i * 17) % 60}`.padStart(2, "0");
  const d = 23 - Math.floor(i / 8);
  return {
    id: `T-${1229 - i}`,
    type,
    platform: i % 5 < 3 ? "tiktok" : "shopee",
    buyer: BUYERS[i % BUYERS.length],
    order: i % 5 < 3 ? `5764863169484${91000 + i * 37}` : `2612${20 - (i % 9)}QH${100 + i * 7}TX`,
    reason,
    step,
    state,
    progress: `${state} • ${waiting ? "等买家" : type}`,
    ...(i < LEFT.length ? deadline(LEFT[i], 48, "平台截止") : deadline(9 + ((i * 7) % 60) + 0.25, 72, type === "物流异常" ? "运输中" : "平台截止")),
    owner: { name: owner, shop: SHOP_NAMES[i % 4] },
    updated: { date: `12/${d}`, time: `${hh}:${mm}`, full: `2026/12/${d} ${hh}:${mm}` },
    mine: owner === "Jc",
  };
});

/** 设计稿那几张排最前，后面是关联会话的和其余未结的；已解决的在最后 */
export const ALL_TICKETS: Ticket[] = [...LINKED, ...TICKETS.filter((t) => t.step < 2), ...GENERATED, ...TICKETS.filter((t) => t.step === 2)];
