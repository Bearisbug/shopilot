// pnpm scenario voc-demo：买家之声演示数据（voc2 方案 §10）。在 Demo Store 里造 12 个完整周的订单、售后单与已提取问题的会话段，
// 覆盖 14 种情形（S1–S14）。固定随机种子；重复执行先删掉上次造的（会话外部号前缀 vocdemo-、订单号前缀 VD、售后单号前缀 VDAS），
// 并清掉 Demo Store 的事项、标注、每周推送记录与突增专题，店铺、产品、类别、需求、竞品按名字复用。只允许本机库（scenario.ts 已检查）。
// 造完跑 pnpm job voc.weekly '{"force":true}'：建事项、回看 S5 那件已解决的事项。
import { TZDate } from "@date-fns/tz";
import { and, desc, eq, like } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { ISSUE_EXTRACT_VERSION, type IssueCondition, type IssueFacets, type IssuePain, type IssueReturnReason } from "@/contracts/issues";
import { auth } from "@/server/auth/auth";
import { db, schema } from "@/server/db/client";
import type { OrderItem } from "@/server/db/schema";
import { facetKey, featuresOf } from "@/server/issues/catalog";
import { capabilitiesFor } from "@/server/platforms/capabilities";
import { completeWeeks, localDay } from "@/server/voc/calc";

const PASSWORD = "Shopilot-Demo-2026";
const LEAD_EMAIL = "voc-lead@demo.test";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const CHUNK = 1000;

/** 确定性随机数（mulberry32），同一种子每次结果相同 */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261221);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const weighted = <T extends string>(w: Record<T, number>): T => {
  const total = Object.values<number>(w).reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (const [k, v] of Object.entries<number>(w)) {
    r -= v;
    if (r <= 0) return k as T;
  }
  return Object.keys(w)[0] as T;
};

async function insertAll<T>(rows: T[], write: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

// ---------- 固定的商品、店铺、类别 ----------

type P = "tiny2" | "meet2" | "meetse" | "pivot3" | "voxgo" | "voxpro";
const PRODUCTS: Record<P, { name: string; code: string; category: string; skus: [string, string]; usd: number; shipped: number }> = {
  tiny2: { name: "Tiny 2", code: "OBS-TINY2", category: "摄像头", skus: ["TINY2-BLK", "TINY2-WHT"], usd: 269, shipped: 200 },
  meet2: { name: "Meet 2", code: "OBS-MEET2", category: "摄像头", skus: ["MEET2-BLK", "MEET2-GRY"], usd: 199, shipped: 150 },
  meetse: { name: "Meet SE", code: "OBS-MEETSE", category: "摄像头", skus: ["MEETSE-BLK", "MEETSE-KIT"], usd: 129, shipped: 210 },
  pivot3: { name: "Pivot 3", code: "OBS-PIVOT3", category: "云台", skus: ["PIVOT3-STD", "PIVOT3-PRO"], usd: 159, shipped: 100 },
  voxgo: { name: "Vox Go", code: "OBS-VOXGO", category: "麦克风", skus: ["VOXGO-1TX", "VOXGO-2TX"], usd: 79, shipped: 87 },
  voxpro: { name: "Vox Pro", code: "OBS-VOXPRO", category: "麦克风", skus: ["VOXPRO-STD", "VOXPRO-KIT"], usd: 189, shipped: 3 },
};
const PKEYS = Object.keys(PRODUCTS) as P[];
const CAMERAS: P[] = ["tiny2", "meet2", "meetse"];

type ShopK = "sg" | "my" | "ths" | "tht" | "ph";
const SHOPS: Record<ShopK, { name: string; platform: "shopee" | "tiktok"; market: string; currency: string; fx: number; langs: Partial<Record<Lang, number>>; weight: number }> = {
  sg: { name: "Demo Shopee SG", platform: "shopee", market: "SG", currency: "SGD", fx: 1.34, langs: { en: 7, zh: 3 }, weight: 0.22 },
  my: { name: "Demo Shopee MY", platform: "shopee", market: "MY", currency: "MYR", fx: 4.45, langs: { ms: 6, en: 2, zh: 2 }, weight: 0.24 },
  ths: { name: "Demo Shopee TH", platform: "shopee", market: "TH", currency: "THB", fx: 34.5, langs: { th: 1 }, weight: 0.2 },
  tht: { name: "Demo TikTok TH", platform: "tiktok", market: "TH", currency: "THB", fx: 34.5, langs: { th: 1 }, weight: 0.19 },
  ph: { name: "Demo TikTok PH", platform: "tiktok", market: "PH", currency: "PHP", fx: 58, langs: { en: 1 }, weight: 0.15 },
};
const SKEYS = Object.keys(SHOPS) as ShopK[];
const shopWeights = Object.fromEntries(SKEYS.map((k) => [k, SHOPS[k].weight])) as Record<ShopK, number>;

type Cat = "conn" | "quality" | "logistics" | "refund" | "promo" | "consult" | "invoice" | "other";
const CATEGORY_NAME: Record<Cat, string> = {
  conn: "连接故障",
  quality: "画质问题",
  logistics: "物流查询",
  refund: "退换货与退款",
  promo: "优惠与活动",
  consult: "商品咨询（库存、规格、价格）",
  invoice: "开票",
  other: "其他",
};
type Sub = "drop" | "detect" | "port";
const SUB_NAME: Record<Sub, string> = { drop: "连上就断", detect: "识别不到设备", port: "充电口松动" };

// ---------- 买家原话（原文 + 中文译文）与一句话总结 ----------

type Lang = "en" | "ms" | "th" | "zh";
type Kind = "drop" | "detect" | "port" | "quality" | "track" | "logistics" | "refund" | "promo" | "compat" | "consult" | "needMac" | "need4k" | "lumio" | "vexa" | "invoice" | "other";
const TEXT: Record<Kind, { summary: string; zh: string[]; en: string[]; ms: string[]; th: string[] }> = {
  drop: {
    summary: "摄像头连上电脑几分钟就断开",
    zh: ["连上电脑几分钟就断，重插才好", "用着用着画面就没了，设备掉线"],
    en: ["It disconnects from my laptop after a few minutes of use", "The camera keeps dropping off during my Zoom calls"],
    ms: ["Kamera putus sambungan selepas beberapa minit guna", "Tengah meeting tiba-tiba kamera hilang sambungan"],
    th: ["ต่อคอมแล้วหลุดทุกไม่กี่นาทีครับ", "ใช้ไปสักพักกล้องก็หลุดการเชื่อมต่อ"],
  },
  detect: {
    summary: "电脑识别不到摄像头设备",
    zh: ["插上电脑完全识别不到设备", "换了两个口电脑还是找不到这个摄像头"],
    en: ["My computer does not detect the camera at all after plugging in", "Windows says no camera found even though it is plugged in"],
    ms: ["Laptop saya tak detect kamera langsung", "Dah cucuk tapi komputer tak jumpa kamera"],
    th: ["เสียบคอมแล้วเครื่องไม่เจออุปกรณ์เลย", "คอมมองไม่เห็นกล้องตัวนี้ครับ"],
  },
  port: {
    summary: "充电口松动，线一碰就掉",
    zh: ["充电口松动，线一碰就掉", "充电口有点晃，插不稳"],
    en: ["The charging port is loose and the cable falls out easily", "Charging port feels wobbly, it stops charging"],
    ms: ["Port cas longgar, kabel senang tercabut", "Lubang cas goyang, tak boleh cas dengan stabil"],
    th: ["ช่องชาร์จหลวม สายหลุดง่ายมาก", "ช่องชาร์จโยกไปมา ชาร์จไม่เข้า"],
  },
  quality: {
    summary: "画面模糊、有噪点",
    zh: ["画面很模糊，还有很多噪点", "晚上开灯画面也全是噪点"],
    en: ["The image is blurry and grainy even in daylight", "Picture quality is very soft, not like the product photos"],
    ms: ["Gambar kabur dan berbintik walaupun siang", "Kualiti gambar tak jelas macam dalam iklan"],
    th: ["ภาพไม่ชัด เบลอ มีเม็ดเยอะ", "คุณภาพภาพไม่เหมือนในรูปสินค้าเลย"],
  },
  track: {
    summary: "自动追踪经常跟丢人",
    zh: ["自动追踪老是跟丢，人一走动就不跟了", "自动追踪反应很慢，经常对着墙"],
    en: ["Auto tracking keeps losing me whenever I walk around", "The auto tracking is slow and often points at the wall"],
    ms: ["Auto tracking selalu hilang bila saya bergerak", "Fungsi tracking lambat, selalu tak ikut saya"],
    th: ["ระบบติดตามอัตโนมัติชอบหลุด เดินนิดเดียวก็ไม่ตาม", "ออโต้แทรคกิ้งช้ามาก ชอบหันไปทางอื่น"],
  },
  logistics: {
    summary: "包裹几天没有物流更新",
    zh: ["包裹五天没动了，什么时候能到", "物流一直显示待揽收，催一下"],
    en: ["My parcel has not moved for five days, when will it arrive", "Tracking still says pending pickup, please check"],
    ms: ["Parcel saya belum bergerak lima hari, bila nak sampai", "Tracking masih tunggu pickup, tolong semak"],
    th: ["พัสดุไม่ขยับมา 5 วันแล้วครับ จะได้เมื่อไหร่", "สถานะยังรอเข้ารับพัสดุอยู่เลย ช่วยเช็กหน่อย"],
  },
  refund: {
    summary: "要退货退款",
    zh: ["我想退货退款，怎么操作", "东西不想要了，申请退款"],
    en: ["I want to return this and get a refund", "Please help me with a return, I want my money back"],
    ms: ["Saya nak pulangkan barang dan minta refund", "Tolong bantu saya buat pemulangan dan bayaran balik"],
    th: ["อยากคืนสินค้าและขอเงินคืนครับ", "ช่วยทำเรื่องคืนเงินให้หน่อยค่ะ"],
  },
  promo: {
    summary: "问优惠券和活动价",
    zh: ["有优惠券吗？活动价什么时候开始", "双十二还有折扣吗"],
    en: ["Is there any voucher for this during the 12.12 sale", "Will the discount still apply tomorrow"],
    ms: ["Ada baucar untuk produk ni masa 12.12", "Harga promosi sampai bila ya"],
    th: ["มีโค้ดส่วนลดไหมครับช่วง 12.12", "ราคาโปรนี้ถึงวันไหนคะ"],
  },
  compat: {
    summary: "问是否兼容电脑系统、要不要驱动",
    zh: ["支持苹果电脑吗？需要装驱动吗", "支持windows吗，要不要装驱动程序"],
    en: ["Is this compatible with my MacBook, does it need drivers", "Is it compatible with Windows 11 and Teams"],
    ms: ["Boleh guna dengan laptop Windows tak, kena install driver ke", "Boleh sambung dengan mac tak ya"],
    th: ["รองรับ Mac ไหมครับ ต้องลงไดรเวอร์ไหม", "รองรับ Windows 11 ไหมคะ"],
  },
  consult: {
    summary: "问分辨率和有没有现货",
    zh: ["这款有现货吗？几天到", "分辨率是多少，能拍 4K 吗"],
    en: ["What is the resolution and frame rate of this one", "Do you have ready stock, how many days to deliver"],
    ms: ["Ada ready stock? Bila sampai kalau order hari ini", "Resolusi kamera ni berapa ya"],
    th: ["ความละเอียดเท่าไหร่ครับ", "มีของพร้อมส่งไหมคะ"],
  },
  needMac: {
    summary: "想当 Mac 的虚拟摄像头用",
    zh: ["能不能当 Mac 的虚拟摄像头，在会议软件里直接选", "想在 Mac 上当虚拟摄像头用，可以吗"],
    en: ["Can I use it as a virtual camera on my Mac for meetings", "I need it to show up as a virtual camera on macOS, possible?"],
    ms: ["Boleh jadi kamera maya untuk Mac masa meeting", "Nak jadikan kamera maya dekat Mac, boleh tak"],
    th: ["ใช้เป็นกล้องเสมือนบน Mac ได้ไหมครับ", "อยากให้ขึ้นเป็นกล้องเสมือนใน Mac ทำได้ไหม"],
  },
  need4k: {
    summary: "想要 4K 60 帧录制",
    zh: ["能不能出 4K 60 帧录制的更新", "希望以后能录 4K 60 帧"],
    en: ["Will there be an update for 4K at 60 frames recording", "I hope it can record 4K 60 frames in future"],
    ms: ["Ada update untuk rakam 4K 60 frame tak", "Harap nanti boleh rakam 4K 60 frame"],
    th: ["จะมีอัปเดตอัด 4K 60 เฟรมไหมครับ", "อยากให้อัด 4K 60 เฟรมได้"],
  },
  lumio: {
    summary: "拿 Lumio Pro 比画质",
    zh: ["Lumio Pro 的画面好像比这个清楚，是真的吗", "朋友用 Lumio Pro，说画质更好"],
    en: ["Lumio Pro looks sharper than this one, is that true", "My friend says Lumio Pro has the clearer picture"],
    ms: ["Lumio Pro nampak lagi tajam dari yang ni, betul ke", "Kawan cakap gambar Lumio Pro lagi jelas"],
    th: ["Lumio Pro ภาพชัดกว่าตัวนี้จริงไหมครับ", "เพื่อนบอกว่า Lumio Pro ภาพคมกว่า"],
  },
  vexa: {
    summary: "拿 Vexa Cam 比价格和画质",
    zh: ["Vexa Cam 便宜一半，画质差很多吗", "这个和 Vexa Cam 比画质怎么样"],
    en: ["Vexa Cam is half the price, is the picture much worse", "How does the picture compare with Vexa Cam"],
    ms: ["Vexa Cam separuh harga, gambar jauh beza ke", "Kualiti gambar banding Vexa Cam macam mana"],
    th: ["Vexa Cam ถูกกว่าครึ่ง ภาพแย่กว่ามากไหม", "ภาพเทียบกับ Vexa Cam เป็นยังไงบ้าง"],
  },
  invoice: {
    summary: "要开带公司抬头的发票",
    zh: ["能开带公司抬头的发票吗", "发票抬头写错了，能改吗"],
    en: ["Can I get a tax invoice with my company name", "Please reissue the invoice with our company details"],
    ms: ["Boleh minta invois cukai atas nama syarikat", "Tolong keluarkan invois baru dengan nama syarikat"],
    th: ["ขอใบกำกับภาษีในนามบริษัทได้ไหมครับ", "ช่วยออกใบกำกับภาษีใหม่ให้หน่อยค่ะ"],
  },
  other: {
    summary: "问有没有实体店",
    zh: ["你们有实体店可以去看看吗", "可以到店里自提吗"],
    en: ["Do you have a physical store I can visit", "Can I self collect from your office"],
    ms: ["Ada kedai fizikal untuk tengok barang", "Boleh ambil sendiri dekat pejabat"],
    th: ["มีหน้าร้านให้ไปดูของไหมครับ", "ไปรับของเองที่ออฟฟิศได้ไหม"],
  },
};
/**
 * 买家补的第二句：用在哪、碰到什么麻烦、什么条件下出现、为什么要退换。按段的序号轮着加，不用随机数，前面各情形的随机序列不变。
 * 每项的原话都在 text 里逐字找得到，和线上提取的存法一样
 */
type Extra = { text: string; zh: string | null; pain?: IssuePain; painQuote?: string; words?: Array<{ text: string; zh: string | null }>; conditions?: IssueCondition[]; reason?: IssueReturnReason };
const LIVE: Record<Lang, Extra> = {
  zh: { text: "直播带货用的，就我一个人播，晚上房间比较暗", zh: null, pain: "dark", painQuote: "晚上房间比较暗", words: [{ text: "一个人播", zh: null }] },
  en: { text: "It is for live selling, no cameraman, my room is quite dark at night", zh: "直播带货用的，没有摄影师，晚上房间比较暗", pain: "dark", painQuote: "my room is quite dark at night", words: [{ text: "no cameraman", zh: "没有摄影师" }] },
  ms: { text: "Nak guna untuk jual live, saya live seorang diri, malam bilik gelap", zh: "直播带货用，我一个人播，晚上房间暗", pain: "dark", painQuote: "malam bilik gelap", words: [{ text: "live seorang diri", zh: "一个人直播" }] },
  th: { text: "เอาไปไลฟ์ขายของ ไลฟ์คนเดียว กลางคืนห้องมืด", zh: "拿去直播带货，一个人直播，晚上房间暗", pain: "dark", painQuote: "กลางคืนห้องมืด", words: [{ text: "ไลฟ์คนเดียว", zh: "一个人直播" }] },
};
const CLASS: Record<Lang, Extra> = {
  zh: { text: "上网课用的，学生说有杂音听不清", zh: null, pain: "sound", painQuote: "有杂音听不清", words: [{ text: "上网课", zh: null }] },
  en: { text: "I use it for online class and students hear a lot of noise", zh: "上网课用的，学生听到很多杂音", pain: "sound", painQuote: "hear a lot of noise", words: [{ text: "online class", zh: "上网课" }] },
  ms: { text: "Saya guna untuk kelas online, pelajar dengar bunyi bising", zh: "上网课用的，学生听到杂音", pain: "sound", painQuote: "dengar bunyi bising", words: [{ text: "kelas online", zh: "上网课" }] },
  th: { text: "ใช้สอนออนไลน์ นักเรียนบอกว่ามีเสียงรบกวน", zh: "上网课用的，学生说有杂音", pain: "sound", painQuote: "มีเสียงรบกวน", words: [{ text: "สอนออนไลน์", zh: "上网课" }] },
};
const HUB: Extra = { text: "Windows 11, usb hub", zh: null, conditions: [{ kind: "system", name: "Windows", quote: "Windows 11" }, { kind: "connection", name: "扩展坞或转接头", quote: "usb hub" }] };
const MACBOOK: Extra = { text: "MacBook, firmware 2.2.0", zh: null, conditions: [{ kind: "system", name: "Mac", quote: "MacBook" }, { kind: "firmware", name: "固件 2.2.0", quote: "firmware 2.2.0" }] };
const WHY: Array<[IssueReturnReason, Record<Lang, [string, string | null]>]> = [
  ["broken", { zh: ["怎么都连不上，用不了", null], en: ["It never connects, I cannot use it", "怎么都连不上，用不了"], ms: ["Langsung tak boleh sambung, tak boleh guna", "完全连不上，用不了"], th: ["ต่อไม่ติดเลย ใช้ไม่ได้", "连不上，用不了"] }],
  ["mismatch", { zh: ["和商品页写的不一样", null], en: ["It is not what the product page says", "和商品页写的不一样"], ms: ["Tak sama macam dalam page produk", "和商品页写的不一样"], th: ["ไม่ตรงกับหน้าสินค้า", "和商品页写的不一样"] }],
  ["broken", { zh: ["插上就是用不了", null], en: ["Plugged in and it does not work", "插上就是用不了"], ms: ["Dah cucuk tapi tak boleh guna", "插上就是用不了"], th: ["เสียบแล้วใช้ไม่ได้", "插上就是用不了"] }],
  ["damaged", { zh: ["收到就少了支架", null], en: ["The stand was missing when it arrived", "收到就少了支架"], ms: ["Bila sampai, stand tak ada", "收到就少了支架"], th: ["ของมาถึงไม่มีขาตั้ง", "收到就少了支架"] }],
  ["wrong", { zh: ["我买错型号了", null], en: ["I ordered the wrong model", "我买错型号了"], ms: ["Saya tersalah beli model", "我买错型号了"], th: ["ผมสั่งผิดรุ่น", "我买错型号了"] }],
];
function extraOf(p: Plan, idx: number, lang: Lang): Extra | null {
  if (p.unextracted) return null;
  if (p.kind === "drop" || p.kind === "detect") return idx % 4 === 0 ? null : idx % 4 === 1 && p.w >= LAST - 1 ? MACBOOK : HUB;
  if (p.kind === "refund") {
    if (idx % 4 === 0) return null;
    const [reason, say] = WHY[idx % WHY.length];
    return { text: say[lang][0], zh: say[lang][1], reason };
  }
  if ((p.kind === "consult" || p.kind === "promo") && idx % 3 === 0) return LIVE[lang];
  if (p.kind === "quality" && idx % 4 === 0) return CLASS[lang];
  return null;
}
const REPLY: Record<Lang, string> = {
  en: "Thanks for reaching out, let me check this for you.",
  ms: "Terima kasih, saya semak dan maklumkan segera.",
  th: "ขอบคุณค่ะ ขอเช็กให้สักครู่นะคะ",
  zh: "收到，我这边帮您查一下。",
};
const NAMES: Record<ShopK, string[]> = {
  sg: ["Chloe Tan", "Ryan Lim", "Priya Nair", "Marcus Goh", "Sarah Ong", "Daniel Koh"],
  my: ["Nurul Huda", "Farah Aziz", "Ahmad Faiz", "Siti Aminah", "Jason Wong", "Kavitha R"],
  ths: ["Somchai P", "Nattaya K", "Anan S", "Ploy W", "Krit T", "Mali J"],
  tht: ["Pim R", "Arthit C", "Siriporn N", "Tanawat B", "Kanya L", "Chai D"],
  ph: ["Maria Santos", "Juan Dela Cruz", "Andrea Reyes", "Paolo Garcia", "Bea Ramos", "Carlo Cruz"],
};

// ---------- 段的计划 ----------

/** 怎么认出产品：order 段内订单卡（订单商品是绑好的卖家 SKU）；card 段内商品卡；none 售前什么都没有；noOrder 售中售后既没有卡也查不到订单；unlinked 订单卡的卖家 SKU 没关联 */
type Ident = "order" | "card" | "none" | "noOrder" | "unlinked";
type Plan = {
  w: number;
  cat: Cat;
  sub: Sub | null;
  product: P | null;
  ident: Ident;
  shop: ShopK;
  stage: "presale" | "insale" | "aftersale";
  appeal: string;
  kind: Kind;
  handedOff: boolean;
  facets: { needs: Array<"mac" | "4k">; rival: "lumio" | "vexa" | null; lean: "us" | "them" | "none"; track: boolean; praise: boolean };
  afterSale: "return" | "cancel" | null;
  convert: boolean;
  twinOf: number | null;
  unextracted: boolean;
  correction: null | "notBuyer" | "moveToQuality" | "productNone" | "subDrop";
};

const plans: Plan[] = [];
let lumioSeen = 0;
function add(p: Partial<Plan> & Pick<Plan, "w" | "cat" | "stage" | "kind">): Plan {
  const full: Plan = {
    sub: null,
    product: null,
    ident: "order",
    shop: weighted(shopWeights),
    appeal: "other",
    handedOff: rand() < 0.2,
    facets: { needs: [], rival: null, lean: "none", track: false, praise: false },
    afterSale: null,
    convert: false,
    twinOf: null,
    unextracted: false,
    correction: null,
    ...p,
  };
  plans.push(full);
  return full;
}
/** 按发货量轮流取产品（Vox Pro 除外）：先把产品按发货量铺成一圈再打乱，各类别各自从头轮，段数按比例摊开、不会凑巧扎堆成突增 */
const ROTATION: P[] = (() => {
  const xs = PKEYS.filter((k) => k !== "voxpro").flatMap((k) => Array<P>(Math.round(PRODUCTS[k].shipped / 10)).fill(k));
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
})();
const turns = new Map<string, number>();
const productByShipped = (lane: string): P => {
  const n = turns.get(lane) ?? 0;
  turns.set(lane, n + 1);
  return ROTATION[n % ROTATION.length];
};
const W = 12;
const LAST = W - 1;

function buildPlans() {
  for (let w = 0; w < W; w++) {
    // 连接故障：S1 Tiny 2 最后两周 14、16 段（另加 1 段同单重复问、1 段被改到画质问题）；S6 充电口松动只在最后一周 7 段
    const conn: Record<P, number> = { tiny2: [5, 4, 6, 5, 5, 4, 6, 5, 4, 5, 14, 16][w], meet2: 5, meetse: 4, pivot3: 3, voxgo: 3, voxpro: 1 };
    for (const p of PKEYS) {
      for (let i = 0; i < conn[p]; i++) {
        const s1 = p === "tiny2" && w >= LAST - 1;
        const sub: Sub = s1 ? (i % 4 === 3 ? "detect" : "drop") : rand() < 0.6 ? "drop" : "detect";
        // S1 最后一周 16 段里 14 段有订单（2 段只发了商品卡）、5 单退货退款
        const ident: Ident = s1 && w === LAST ? (i < 14 ? "order" : "card") : rand() < 0.95 ? "order" : "card";
        const afterSale = s1 && w === LAST ? (i < 5 ? "return" : null) : p === "tiny2" ? (w % 3 === 0 && i === 0 ? "return" : null) : rand() < 0.08 ? "return" : null;
        add({ w, cat: "conn", sub, product: p, ident, stage: "aftersale", kind: sub, appeal: weighted({ repair: 4, howto: 3, exchange: 2, refund: 1 }), handedOff: s1 ? i % 2 === 0 : rand() < 0.2, afterSale });
      }
    }
    if (w === LAST) {
      // S1 的重复问与被改走的段
      const first = plans.find((x) => x.w === LAST && x.cat === "conn" && x.product === "tiny2" && x.ident === "order")!;
      add({ ...first, twinOf: plans.indexOf(first), afterSale: null, correction: null, facets: { needs: [], rival: null, lean: "none", track: false, praise: false } });
      add({ w, cat: "conn", sub: "drop", product: "tiny2", ident: "order", stage: "aftersale", kind: "quality", appeal: "howto", correction: "moveToQuality" });
      // S6 充电口松动
      for (const [p, n] of [["meet2", 2], ["meetse", 5]] as const)
        for (let i = 0; i < n; i++) add({ w, cat: "conn", sub: "port", product: p, ident: "order", stage: "aftersale", kind: "port", appeal: weighted({ repair: 3, exchange: 2 }) });
      // S11：一段改了二级（识别不到设备 → 连上就断）
      plans.find((x) => x.w === LAST && x.cat === "conn" && x.product === "meet2" && x.sub === "detect" && !x.correction)!.correction = "subDrop";
    }

    // 画质问题：S5 Meet 2 在 W7、W8 突增后回落；S4 Meet SE 一直是另两款的约 2.5 倍
    const quality: Partial<Record<P, number>> = { tiny2: 4, meet2: [3, 3, 3, 3, 3, 3, 10, 12, 4, 3, 3, 3][w], meetse: w % 2 ? 12 : 11, pivot3: 1 };
    for (const [p, n] of Object.entries(quality) as Array<[P, number]>) {
      for (let i = 0; i < n; i++) {
        // S8：Tiny 2 的「自动追踪」抱怨，W5–W8 共 5 次、W9–W12 共 12 次（挂在画质问题的段上，不改段数）
        const track = p === "tiny2" && i < [0, 0, 0, 0, 1, 1, 2, 1, 3, 3, 3, 3][w];
        // S10：Vexa Cam 挂在 Meet SE 的画质段上
        const vexa = p === "meetse" && i < (w >= 8 ? [2, 2, 2, 3][w - 8] : 1);
        add({
          w,
          cat: "quality",
          product: p,
          ident: rand() < 0.95 ? "order" : "card",
          stage: "aftersale",
          kind: track ? "track" : vexa ? "vexa" : "quality",
          appeal: weighted({ howto: 5, exchange: 4, refund: 1 }),
          afterSale: rand() < 0.05 ? "return" : null,
          facets: { needs: [], rival: vexa ? "vexa" : null, lean: vexa ? weighted({ us: 2, them: 1, none: 1 }) : "none", track, praise: false },
        });
      }
    }

    // 物流查询：按店铺固定段数；S3 泰国两家店只在最后一周升到约 2.3 倍
    const logistics: Record<ShopK, number> = { sg: 5, my: 5, ths: w === LAST ? 9 : 4, tht: w === LAST ? 9 : 4, ph: 3 };
    for (const shop of SKEYS) {
      for (let i = 0; i < logistics[shop]; i++) {
        // 新加坡、马来西亚各有一段查不到订单，新加坡一段订单卡的卖家 SKU 没关联
        const ident: Ident = shop === "sg" && i === 0 ? "noOrder" : shop === "my" && i === 0 ? "noOrder" : shop === "sg" && i === 1 ? "unlinked" : "order";
        add({ w, cat: "logistics", shop, product: ident === "order" ? productByShipped("logistics") : null, ident, stage: "insale", kind: "logistics", appeal: "progress", afterSale: ident === "order" && i === 2 && shop === "my" ? "cancel" : null });
      }
    }

    // 退换货与退款
    for (let i = 0; i < 20; i++) {
      const ident: Ident = i < 2 ? "noOrder" : i === 2 ? "unlinked" : "order";
      add({ w, cat: "refund", product: ident === "order" ? productByShipped("refund") : null, ident, stage: "aftersale", kind: "refund", appeal: rand() < 0.6 ? "refund" : "exchange", afterSale: ident === "order" && rand() < 0.35 ? "return" : null });
    }

    // 优惠与活动（售前、商品卡）：S2 最后两周 5 个产品一起升到约 4 倍，Pivot 3 不升
    const promo: Record<P, number> = {
      tiny2: w >= LAST - 1 ? 8 : 2,
      meet2: w >= LAST - 1 ? 4 : 1,
      meetse: w >= LAST - 1 ? 8 : 2,
      pivot3: 2,
      voxgo: w >= LAST - 1 ? 4 : 1,
      voxpro: w >= LAST - 1 ? 2 : w % 2,
    };
    for (const p of PKEYS) for (let i = 0; i < promo[p]; i++) add({ w, cat: "promo", product: p, ident: "card", stage: "presale", kind: "promo", appeal: "promo", convert: [0, 3, 5].includes((w + i) % 8) });
    add({ w, cat: "promo", ident: "none", stage: "presale", kind: "promo", appeal: "promo" });

    // 商品咨询（售前）：S9 兼容性 14 段、下单率约 18%；其余 14 段带需求（S7）与竞品（S10），另有 5 段什么都没发
    for (let i = 0; i < 14; i++) {
      const n = w * 14 + i;
      add({ w, cat: "consult", product: productByShipped("compat"), ident: "card", stage: "presale", kind: "compat", appeal: "other", convert: n % 11 === 0 || n % 11 === 6 });
    }
    const needMac = [1, 1, 1, 1, 2, 2, 2, 2, 5, 5, 5, 6][w];
    const lumio = w >= 8 ? [5, 4, 5, 4][w - 8] : 2;
    for (let i = 0; i < 14; i++) {
      const kind: Kind = i < needMac ? "needMac" : i < needMac + lumio ? "lumio" : i === 13 && w % 3 === 0 ? "need4k" : "consult";
      const lean = kind === "lumio" ? (["them", "us", "them", "none", "them", "us", "them", "none", "them"] as const)[(lumioSeen++) % 9] : "none";
      add({
        w,
        cat: "consult",
        product: kind === "consult" ? productByShipped("consult") : CAMERAS[(w * 14 + i) % 3],
        ident: "card",
        stage: "presale",
        kind,
        appeal: kind === "consult" ? "other" : "howto",
        convert: [0, 3, 5].includes(i % 8),
        facets: { needs: kind === "needMac" ? ["mac"] : kind === "need4k" ? ["4k"] : [], rival: kind === "lumio" ? "lumio" : null, lean, track: false, praise: kind === "consult" && i % 3 === 0 },
      });
    }
    for (let i = 0; i < 5; i++) add({ w, cat: "consult", ident: "none", stage: "presale", kind: "consult", appeal: "other", convert: i % 3 === 0 });

    // 开票：只发生在新加坡、马来西亚店（S14，最后两周的增量在 buildPlans 末尾）
    for (let i = 0; i < 6; i++) add({ w, cat: "invoice", shop: i % 2 ? "my" : "sg", product: i === 0 ? null : productByShipped("invoice"), ident: i === 0 ? "unlinked" : "order", stage: "insale", kind: "invoice", appeal: "other" });

    // 其他（约 8%）
    for (let i = 0; i < 12; i++) {
      const ident: Ident = i < 3 ? "none" : i === 3 ? "noOrder" : "order";
      add({ w, cat: "other", product: ident === "order" ? productByShipped("other") : null, ident, stage: i < 3 ? "presale" : "aftersale", kind: "other", appeal: "other" });
    }
  }

  // S11：另外 5 组同单重复问（第 6 组是上面 S1 那组）
  const twin = (w: number, cat: Cat, shop?: ShopK) => {
    const first = plans.find((x) => x.w === w && x.cat === cat && x.ident === "order" && x.twinOf === null && !x.correction && (!shop || x.shop === shop))!;
    add({ ...first, twinOf: plans.indexOf(first), afterSale: null, correction: null, facets: { needs: [], rival: null, lean: "none", track: false, praise: false } });
  };
  twin(LAST, "logistics", "sg");
  twin(LAST, "refund");
  twin(LAST - 1, "logistics", "my");
  twin(LAST - 2, "quality");
  twin(LAST - 3, "invoice");
  // S11：最后一周一段「不是买家的问题」、一段把产品改成未识别；2 段还没提取
  plans.find((x) => x.w === LAST && x.cat === "other" && x.ident === "order")!.correction = "notBuyer";
  plans.find((x) => x.w === LAST && x.cat === "refund" && x.ident === "order" && x.twinOf === null && x.afterSale === null)!.correction = "productNone";
  for (let i = 0; i < 2; i++) add({ w: LAST, cat: "logistics", shop: "my", ident: "noOrder", stage: "insale", kind: "logistics", appeal: "progress", unextracted: true });
  // S14：开票最后两周各多 8、9 段（每周 14、15 段，平时 6 段），确认突增只涉及新加坡、马来西亚两家店，只负责泰国店的组长看不到。
  // 直接拼整条计划、不走 add 的随机默认值，前面各情形的随机序列保持不变
  for (const [w, n] of [[LAST - 1, 8], [LAST, 9]] as const)
    for (let i = 0; i < n; i++)
      plans.push({
        w,
        cat: "invoice",
        sub: null,
        product: ROTATION[(w * 7 + i * 3) % ROTATION.length],
        ident: "order",
        shop: i % 2 ? "my" : "sg",
        stage: "insale",
        appeal: "other",
        kind: "invoice",
        handedOff: i % 4 === 0,
        facets: { needs: [], rival: null, lean: "none", track: false, praise: false },
        afterSale: null,
        convert: false,
        twinOf: null,
        unextracted: false,
        correction: null,
      });
}

// ---------- 主流程 ----------

export async function vocDemo() {
  const t0 = Date.now();
  const now = new Date();
  const [m] = await db().select().from(schema.merchant).where(eq(schema.merchant.name, "Demo Store")).orderBy(desc(schema.merchant.createdAt)).limit(1);
  if (!m) throw new Error("没有 Demo Store，先运行 pnpm db:reset && pnpm db:seed");
  const merchantId = m.id;
  const tz = m.timezone;
  const weeks = completeWeeks(tz, W, now);
  const owner = await memberOf(merchantId, "owner@demo.test");

  // ── 清掉上次造的 ──
  const C = schema.conversation;
  const O = schema.order;
  await db().delete(schema.vocItem).where(eq(schema.vocItem.merchantId, merchantId));
  await db().delete(schema.vocAnnotation).where(eq(schema.vocAnnotation.merchantId, merchantId));
  await db().delete(schema.vocPush).where(eq(schema.vocPush.merchantId, merchantId));
  await db().delete(schema.vocSpikeReport).where(eq(schema.vocSpikeReport.merchantId, merchantId));
  await db().delete(C).where(and(eq(C.merchantId, merchantId), like(C.externalConversationId, "vocdemo-%")));
  await db().delete(schema.afterSale).where(and(eq(schema.afterSale.merchantId, merchantId), like(schema.afterSale.externalId, "VDAS%")));
  await db().delete(O).where(and(eq(O.merchantId, merchantId), like(O.externalOrderId, "VD%")));

  // ── 店铺 ──
  const shops = {} as Record<ShopK, { id: string; platform: "shopee" | "tiktok" }>;
  const apps = await db().select().from(schema.platformApp).where(eq(schema.platformApp.merchantId, merchantId));
  for (const k of SKEYS) {
    const s = SHOPS[k];
    const [hit] = await db().select().from(schema.shop).where(and(eq(schema.shop.merchantId, merchantId), eq(schema.shop.name, s.name))).limit(1);
    if (hit) {
      shops[k] = { id: hit.id, platform: hit.platform };
      continue;
    }
    const app = apps.find((a) => a.platform === s.platform);
    if (!app) throw new Error(`Demo Store 没有 ${s.platform} 平台应用`);
    const [row] = await db()
      .insert(schema.shop)
      .values({
        merchantId,
        platformAppId: app.id,
        platform: s.platform,
        externalShopId: `vocdemo-${k}`,
        name: s.name,
        market: s.market,
        capabilities: capabilitiesFor(s.platform, { chat: true, orders: true, piiMasked: true, productScope: true }),
        backfill: { state: "done", conversations: 0, orders: 0 },
        connectedAt: now,
      })
      .returning();
    await db().insert(schema.shopReception).values({ shopId: row.id, merchantId, modeInHours: "off", modeOffHours: "off" });
    shops[k] = { id: row.id, platform: row.platform };
  }

  // ── 产品、卖家 SKU 关联、平台商品 ──
  const productId = {} as Record<P, string>;
  for (const k of PKEYS) {
    const p = PRODUCTS[k];
    const [row] = await db()
      .insert(schema.product)
      .values({ merchantId, code: p.code, name: p.name, category: p.category })
      .onConflictDoUpdate({ target: [schema.product.merchantId, schema.product.code], set: { name: p.name, category: p.category } })
      .returning({ id: schema.product.id });
    productId[k] = row.id;
  }
  const listingExt = (k: P) => `VDL-${PRODUCTS[k].code}`;
  for (const s of SKEYS) {
    for (const k of PKEYS) {
      for (const sku of PRODUCTS[k].skus) {
        await db()
          .insert(schema.productSkuBinding)
          .values({ merchantId, shopId: shops[s].id, sku, productId: productId[k] })
          .onConflictDoUpdate({ target: [schema.productSkuBinding.merchantId, schema.productSkuBinding.shopId, schema.productSkuBinding.sku], set: { productId: productId[k] } });
        await db()
          .insert(schema.productListing)
          .values({ merchantId, shopId: shops[s].id, externalProductId: listingExt(k), sku, productId: productId[k] })
          .onConflictDoUpdate({ target: [schema.productListing.shopId, schema.productListing.externalProductId, schema.productListing.sku], set: { productId: productId[k] } });
      }
    }
  }

  // ── 问题类别、二级、团队归属与对接人 ──
  const categoryId = {} as Record<Cat, string>;
  for (const [k, name] of Object.entries(CATEGORY_NAME) as Array<[Cat, string]>) {
    const [hit] = await db().select({ id: schema.issueCategory.id }).from(schema.issueCategory).where(and(eq(schema.issueCategory.merchantId, merchantId), eq(schema.issueCategory.name, name))).limit(1);
    categoryId[k] = hit ? hit.id : (await db().insert(schema.issueCategory).values({ merchantId, name, position: 10 + Object.keys(categoryId).length }).returning({ id: schema.issueCategory.id }))[0].id;
  }
  const subId = {} as Record<Sub, string>;
  for (const [k, name] of Object.entries(SUB_NAME) as Array<[Sub, string]>) {
    const [row] = await db()
      .insert(schema.issueSubcategory)
      .values({ merchantId, categoryId: categoryId.conn, name, position: Object.keys(subId).length })
      .onConflictDoUpdate({ target: [schema.issueSubcategory.categoryId, schema.issueSubcategory.name], set: { name } })
      .returning({ id: schema.issueSubcategory.id });
    subId[k] = row.id;
  }
  await db()
    .insert(schema.vocCategoryTeam)
    .values({ categoryId: categoryId.quality, merchantId, team: "product", updatedBy: owner.id })
    .onConflictDoUpdate({ target: schema.vocCategoryTeam.categoryId, set: { team: "product" } });
  for (const [team, name, note] of [
    ["product", "张工", "产品部固件组"],
    ["market", "李经理", "东南亚市场部"],
    ["ops", "王主管", "电商运营"],
  ] as const) {
    await db()
      .insert(schema.vocTeamContact)
      .values({ merchantId, team, name, note, updatedBy: owner.id })
      .onConflictDoUpdate({ target: [schema.vocTeamContact.merchantId, schema.vocTeamContact.team], set: { name, note } });
  }

  // ── 功能清单、需求、竞品 ──
  const features = await featuresOf(merchantId);
  const trackFeature = features.find((f) => f.category === "摄像头" && f.name === "自动追踪")!;
  const imageFeature = features.find((f) => f.category === "摄像头" && f.name === "画质")!;
  const upsertNamed = async (table: typeof schema.vocNeed | typeof schema.vocCompetitor, name: string) => {
    const [row] = await db()
      .insert(table)
      .values({ merchantId, name, key: facetKey(name) })
      .onConflictDoUpdate({ target: [table.merchantId, table.key], set: { name, lastSeenAt: now } })
      .returning({ id: table.id });
    return row.id;
  };
  const needId = { mac: await upsertNamed(schema.vocNeed, "当 Mac 虚拟摄像头用"), "4k": await upsertNamed(schema.vocNeed, "4K 60 帧录制") };
  const rivalId = { lumio: await upsertNamed(schema.vocCompetitor, "Lumio Pro"), vexa: await upsertNamed(schema.vocCompetitor, "Vexa Cam") };

  // ── S13 组长：只负责泰国两家店 ──
  const lead = await ensureLead(merchantId, [shops.ths.id, shops.tht.id]);

  // ── 段、会话、消息、订单 ──
  buildPlans();
  type OrderRow = typeof schema.order.$inferInsert;
  const orders: OrderRow[] = [];
  /** 每个产品每天的发货单数（商户时区），算 S5 的问题率、扣减散单用 */
  const shippedByDay = new Map<string, number>();
  const dayOf = (d: Date) => {
    const l = new TZDate(d.getTime(), tz);
    return `${l.getFullYear()}-${String(l.getMonth() + 1).padStart(2, "0")}-${String(l.getDate()).padStart(2, "0")}`;
  };
  let orderNo = 0;
  const priceOf = (k: P, shop: ShopK) => (PRODUCTS[k].usd * SHOPS[shop].fx).toFixed(2);
  const makeOrder = (o: { shop: ShopK; buyer: string; buyerName: string; product: P | null; createdAt: Date; status: OrderRow["statusGroup"]; shipped: boolean }) => {
    const ext = `VD${String(++orderNo).padStart(10, "0")}`;
    const k = o.product ?? pick(PKEYS);
    const qty = rand() < 0.1 ? 2 : 1;
    const sku = o.product ? pick(PRODUCTS[k].skus) : `LEGACY-${PRODUCTS[k].code.slice(4)}-${orderNo % 7}`;
    const unit = priceOf(k, o.shop);
    const items: OrderItem[] = [{ name: `${PRODUCTS[k].name}${o.product ? "" : "（旧款）"}`, sellerSku: sku, qty, unitPrice: unit }];
    const noShipTime = rand() < 0.03;
    const shippedAt = o.shipped && !noShipTime ? new Date(o.createdAt.getTime() + (1 + Math.floor(rand() * 2)) * DAY) : null;
    const row: OrderRow = {
      id: uuidv7(),
      merchantId,
      shopId: shops[o.shop].id,
      platform: shops[o.shop].platform,
      externalOrderId: ext,
      buyerExternalId: o.buyer,
      buyerName: o.buyerName,
      platformStatus: o.status === "completed" ? "COMPLETED" : o.status === "shipped" ? "SHIPPED" : o.status === "returning" ? "TO_RETURN" : o.status!.toUpperCase(),
      statusGroup: o.status,
      totalAmount: (Number(unit) * qty).toFixed(2),
      currency: SHOPS[o.shop].currency,
      items,
      recipient: { name: o.buyerName, masked: false },
      platformCreatedAt: o.createdAt,
      shippedAt,
    };
    orders.push(row);
    if (o.shipped && o.product) {
      const key = `${o.product}|${dayOf(shippedAt ?? o.createdAt)}`;
      shippedByDay.set(key, (shippedByDay.get(key) ?? 0) + 1);
    }
    return row;
  };

  type ConvRow = typeof schema.conversation.$inferInsert;
  type SegRow = typeof schema.segment.$inferInsert;
  type MsgRow = typeof schema.message.$inferInsert;
  const convs: ConvRow[] = [];
  const segs: SegRow[] = [];
  const msgs: MsgRow[] = [];
  const afterSales: Array<typeof schema.afterSale.$inferInsert> = [];
  const corrections: Array<typeof schema.vocCorrection.$inferInsert> = [];
  const segIdOf: string[] = [];
  const orderOf: Array<OrderRow | null> = [];
  const startOf: Date[] = [];
  let buyerNo = 0;
  let asNo = 0;

  plans.forEach((p, idx) => {
    const twin = p.twinOf !== null ? plans[p.twinOf] : null;
    const shop = twin ? twin.shop : p.shop;
    const langs = SHOPS[shop].langs as Record<Lang, number>;
    const lang = weighted(langs);
    const buyer = twin ? (convs[p.twinOf!].buyerExternalId as string) : `vocdemo-buyer-${++buyerNo}`;
    const buyerName = twin ? (convs[p.twinOf!].buyerName as string) : `${pick(NAMES[shop])}`;
    const start = twin
      ? new Date(startOf[p.twinOf!].getTime() + 2 * HOUR)
      : new Date(localDay(weeks[p.w].start, tz).getTime() + Math.floor(rand() * 7) * DAY + (9 + Math.floor(rand() * 12)) * HOUR + Math.floor(rand() * 60) * 60_000);
    startOf.push(start);
    const convId = uuidv7();
    const segId = uuidv7();
    segIdOf.push(segId);

    // 订单：段内订单卡指的那一单（重复问的那段指同一单）
    let order: OrderRow | null = null;
    if (twin) order = orderOf[p.twinOf!];
    else if (p.ident === "order" || p.ident === "unlinked") {
      const back = p.stage === "insale" ? 2 + Math.floor(rand() * 4) : 6 + Math.floor(rand() * 14);
      const returning = p.afterSale === "return";
      order = makeOrder({
        shop,
        buyer,
        buyerName,
        product: p.ident === "order" ? p.product : null,
        createdAt: new Date(start.getTime() - back * DAY - Math.floor(rand() * 10) * HOUR),
        status: p.afterSale === "cancel" ? "cancelled" : returning ? "returning" : p.stage === "insale" ? "shipped" : "completed",
        shipped: p.afterSale !== "cancel",
      });
    }
    orderOf.push(order);
    // S9 等：售前问完 1–5 天内在同店下单（还没到的日子不造）
    if (p.convert) {
      const at = new Date(start.getTime() + (1 + Math.floor(rand() * 5)) * DAY);
      if (at < now) makeOrder({ shop, buyer, buyerName, product: p.product ?? pick(CAMERAS), createdAt: at, status: at.getTime() < now.getTime() - 10 * DAY ? "completed" : at.getTime() < now.getTime() - 3 * DAY ? "shipped" : "to_ship", shipped: at.getTime() < now.getTime() - 3 * DAY });
    }
    if (p.afterSale && order && !twin) {
      asNo += 1;
      afterSales.push({
        merchantId,
        shopId: shops[shop].id,
        platform: shops[shop].platform,
        kind: p.afterSale,
        externalId: `VDAS${String(asNo).padStart(8, "0")}`,
        externalOrderId: order.externalOrderId,
        orderId: order.id,
        buyerExternalId: buyer,
        platformStatus: p.afterSale === "return" ? "REFUND_PAID" : "CANCELLED",
        reason: p.afterSale === "return" ? "买家申请退货退款" : "买家取消",
        amount: order.totalAmount,
        currency: order.currency,
        platformUpdatedAt: new Date(start.getTime() + 2 * DAY),
        createdAt: new Date(start.getTime() + DAY),
      });
    }

    const variants = TEXT[p.kind];
    const vi = Math.floor(rand() * 2);
    const text = variants[lang][vi];
    const zh = lang === "zh" ? null : variants.zh[vi];
    const messages: MsgRow[] = [];
    const msg = (o: Partial<MsgRow> & { minute: number }) => {
      const { minute, ...rest } = o;
      messages.push({ merchantId, conversationId: convId, segmentId: segId, externalMessageId: `vocdemo-${uuidv7()}`, direction: "in", senderRole: "buyer", type: "text", sentAt: new Date(start.getTime() + minute * 60_000), ...rest });
    };
    if (p.ident === "card") msg({ minute: 0, type: "product_card", payload: { productId: listingExt(p.product!) } });
    if ((p.ident === "order" || p.ident === "unlinked") && order) msg({ minute: 0, type: "order_card", payload: { orderId: order.externalOrderId } });
    msg({ minute: 1, text, translation: zh, translationSource: zh ? "shopilot" : null });
    const extra = extraOf(p, idx, lang);
    if (extra) msg({ minute: 2, text: extra.text, translation: extra.zh, translationSource: extra.zh ? "shopilot" : null });
    msg({ minute: 6, direction: "out", senderRole: "agent", sentBy: owner.id, text: REPLY[lang], sendStatus: "sent", clientRequestId: `vocdemo-${uuidv7()}` });
    msgs.push(...messages);

    convs.push({
      id: convId,
      merchantId,
      shopId: shops[shop].id,
      platform: shops[shop].platform,
      externalConversationId: `vocdemo-${idx}`,
      buyerExternalId: buyer,
      buyerName,
      buyerLanguage: lang,
      handlingState: "closed",
      currentSegmentId: segId,
      lastMessageAt: new Date(start.getTime() + 6 * 60_000),
      lastBuyerAt: new Date(start.getTime() + 60_000),
      lastAgentAt: new Date(start.getTime() + 6 * 60_000),
    });

    const quote = { quote: text, quoteZh: zh };
    const facets: IssueFacets = {
      features: [
        ...(p.facets.track ? [{ id: trackFeature.id, name: trackFeature.name, attitude: "complain" as const }] : []),
        ...(p.facets.praise ? [{ id: imageFeature.id, name: imageFeature.name, attitude: "praise" as const }] : []),
      ],
      needs: p.facets.needs.map((n) => ({ id: needId[n], verdict: n === "mac" ? ("cannot" as const) : ("unknown" as const), ...quote })),
      competitors: p.facets.rival ? [{ id: rivalId[p.facets.rival], aspects: ["画质"], lean: p.facets.lean, ...quote }] : [],
      pains: [
        ...(p.kind === "detect" || p.kind === "drop" ? [{ code: "compat" as const, quote: text }] : p.kind === "track" ? [{ code: "lost" as const, quote: text }] : []),
        ...(extra?.pain ? [{ code: extra.pain, quote: extra.painQuote! }] : []),
      ],
      words: extra?.words ?? [],
      conditions: extra?.conditions ?? [],
      returnReason: extra?.reason ? { code: extra.reason, quote: extra.text } : null,
    };
    segs.push({
      id: segId,
      merchantId,
      conversationId: convId,
      stage: p.stage,
      stageSource: "auto",
      startedAt: start,
      endedAt: new Date(start.getTime() + 30 * 60_000),
      endReason: "resolved",
      firstBuyerAt: start,
      firstHumanReplyAt: new Date(start.getTime() + 6 * 60_000),
      humanReplied: true,
      handedOff: p.handedOff,
      handedOffAt: p.handedOff ? new Date(start.getTime() + 3 * 60_000) : null,
      issueSummary: p.unextracted ? null : variants.summary,
      issueCategoryId: p.unextracted ? null : categoryId[p.cat],
      issueSubcategoryId: p.unextracted ? null : p.sub ? subId[p.sub] : null,
      issueAppeal: p.unextracted ? null : p.appeal,
      issueFacets: p.unextracted ? null : facets,
      issueExtractedAt: p.unextracted ? null : new Date(start.getTime() + 40 * 60_000),
      issueExtractVersion: p.unextracted ? null : ISSUE_EXTRACT_VERSION,
    });
    if (p.correction) {
      const base = { merchantId, segmentId: segId, correctedBy: owner.id, correctedAt: new Date(start.getTime() + DAY) };
      corrections.push(
        p.correction === "notBuyer"
          ? { ...base, notBuyer: true }
          : p.correction === "moveToQuality"
            ? { ...base, categoryId: categoryId.quality }
            : p.correction === "productNone"
              ? { ...base, productSet: true, productId: null }
              : { ...base, subcategoryId: subId.drop },
      );
    }
  });

  // 散单：每个产品每周按目标发货量补齐（往前多造 3 周，问题率的分母是近 4 周）
  const firstMonday = localDay(weeks[0].start, tz).getTime();
  for (let w = -3; w < W; w++) {
    for (const k of PKEYS) {
      const mondayMs = firstMonday + w * 7 * DAY;
      let have = 0;
      for (let d = 0; d < 7; d++) have += shippedByDay.get(`${k}|${dayOf(new Date(mondayMs + d * DAY + 12 * HOUR))}`) ?? 0;
      const want = Math.max(0, PRODUCTS[k].shipped - have);
      for (let i = 0; i < want; i++) {
        const shop = weighted(shopWeights);
        const shipAt = new Date(mondayMs + Math.floor(rand() * 7) * DAY + (8 + Math.floor(rand() * 10)) * HOUR);
        const createdAt = new Date(shipAt.getTime() - (1 + Math.floor(rand() * 2)) * DAY);
        makeOrder({ shop, buyer: `vocdemo-bulk-${orderNo + 1}`, buyerName: pick(NAMES[shop]), product: k, createdAt, status: shipAt.getTime() < now.getTime() - 7 * DAY ? "completed" : "delivered", shipped: true });
      }
    }
  }

  await insertAll(orders, (part) => db().insert(O).values(part));
  await insertAll(afterSales, (part) => db().insert(schema.afterSale).values(part));
  await insertAll(convs, (part) => db().insert(C).values(part));
  await insertAll(segs, (part) => db().insert(schema.segment).values(part));
  await insertAll(msgs, (part) => db().insert(schema.message).values(part));
  await insertAll(corrections, (part) => db().insert(schema.vocCorrection).values(part));

  // ── S5：Meet 2 × 画质问题 W7–W8 确认突增，W9 周三标已解决（固件 1.2.3），之后由每周任务回看 ──
  const meet2Quality = weeks.map((_, w) => plans.filter((p) => p.w === w && p.cat === "quality" && p.product === "meet2" && p.twinOf === null).length);
  const shippedSum = (k: P, fromMs: number, days: number) => {
    let s = 0;
    for (let d = 0; d < days; d++) s += shippedByDay.get(`${k}|${dayOf(new Date(fromMs + d * DAY + 12 * HOUR))}`) ?? 0;
    return s;
  };
  const perWeekAt = (w: number) => shippedSum("meet2", firstMonday + (w - 3) * 7 * DAY, 28) / 4;
  const rateAt = (w: number) => Math.round((meet2Quality[w] / perWeekAt(w)) * 10000) / 10;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const found = { value: rateAt(7), base: r1((rateAt(3) + rateAt(4) + rateAt(5)) / 3), count: meet2Quality[7], n: Math.round(perWeekAt(7)) };
  const measure = { basis: "rate" as const, value: found.value, base: found.base, ratio: r1(found.value / found.base), count: found.count, n: found.n, interval: null, reliability: "ok" as const, note: null };
  const weekAt = (w: number, dayOffset: number, hour: number) => new Date(localDay(weeks[w].start, tz).getTime() + dayOffset * DAY + hour * HOUR);
  const resolvedAt = weekAt(8, 2, 10);
  const meet2Shops = [...new Set(plans.filter((p) => p.cat === "quality" && p.product === "meet2").map((p) => shops[p.shop].id))];
  const [item] = await db()
    .insert(schema.vocItem)
    .values({
      merchantId,
      key: `cell:${categoryId.quality}:${productId.meet2}`,
      kind: "spike",
      categoryId: categoryId.quality,
      productId: productId.meet2,
      title: "Meet 2 的画质问题",
      team: "product",
      contact: "张工",
      assigneeId: owner.id,
      status: "resolved",
      state: "confirm",
      firstWeek: weeks[6].start,
      lastWeek: weeks[7].start,
      hitWeeks: 2,
      found: measure,
      latest: measure,
      shopIds: meet2Shops,
      resolution: "推了固件 1.2.3",
      resolvedAt,
      createdBy: null,
      createdAt: weekAt(7, 0, 9),
      updatedAt: resolvedAt,
    })
    .returning({ id: schema.vocItem.id });
  await db().insert(schema.vocItemEvent).values([
    { merchantId, itemId: item.id, type: "detected", by: null, data: { text: `观察中：${weeks[6].start} 那周 ${rateAt(6)}‰，平时 ${found.base}‰`, state: "observe" }, createdAt: weekAt(7, 0, 9) },
    { merchantId, itemId: item.id, type: "upgraded", by: null, data: { text: `连续两周达到，升为确认突增：${found.value}‰`, state: "confirm" }, createdAt: weekAt(8, 0, 9) },
    { merchantId, itemId: item.id, type: "claimed", by: owner.id, data: { text: "认领，状态改成处理中" }, createdAt: weekAt(8, 0, 11) },
    { merchantId, itemId: item.id, type: "resolved", by: owner.id, data: { text: "标已解决：推了固件 1.2.3", resolution: "推了固件 1.2.3" }, createdAt: resolvedAt },
  ]);
  // 标注日就是解决那天（W9 周三）
  await db().insert(schema.vocAnnotation).values({ merchantId, day: dayOf(resolvedAt), label: "固件 1.2.3", productId: productId.meet2, createdBy: owner.id });

  const count = (f: (p: Plan) => boolean) => plans.filter(f).length;
  console.log(
    JSON.stringify(
      {
        tookMs: Date.now() - t0,
        weeks: `${weeks[0].start} 至 ${weeks[LAST].start}（W12 那周）`,
        rows: { segments: segs.length, orders: orders.length, afterSales: afterSales.length, messages: msgs.length, corrections: corrections.length },
        logins: ["owner@demo.test（管理员）", `${LEAD_EMAIL}（组长，只负责泰国两家店）`, `密码 ${PASSWORD}`],
        leadMembership: lead,
        products: Object.fromEntries(PKEYS.map((k) => [PRODUCTS[k].name, productId[k]])),
        categories: Object.fromEntries((Object.keys(CATEGORY_NAME) as Cat[]).map((k) => [CATEGORY_NAME[k], categoryId[k]])),
        subcategories: Object.fromEntries((Object.keys(SUB_NAME) as Sub[]).map((k) => [SUB_NAME[k], subId[k]])),
        cases: {
          S1: `Tiny 2 × 连接故障：W11 ${count((p) => p.w === LAST - 1 && p.cat === "conn" && p.product === "tiny2")} 段、W12 计入 16 段（另 1 段重复问、1 段改到画质问题）`,
          S2: `优惠与活动：W11、W12 五个产品约 4 倍，Pivot 3 不变`,
          S3: `泰国两店物流查询：W12 18 段，此前每周 8 段`,
          S4: `Meet SE × 画质问题每周 11–12 段`,
          S5: `事项 ${item.id}：Meet 2 × 画质问题 W8 ${found.value}‰、平时 ${found.base}‰，W9 解决`,
          S6: `充电口松动：W12 7 段`,
          S7: `当 Mac 虚拟摄像头用：近 4 周 21 段、前 4 周 8 段`,
          S8: `Tiny 2 自动追踪抱怨：近 4 周 12 次、前 4 周 5 次`,
          S9: `兼容性：每周 14 段，约 18% 下单`,
          S10: `Lumio Pro 近 4 周 18 段，Vexa Cam 9 段`,
          S11: `6 组重复问、4 条纠错、2 段未提取`,
          S12: `Vox Pro 每周发货 ${PRODUCTS.voxpro.shipped} 单；菲律宾店每类不足 10 段`,
          S13: `${LEAD_EMAIL} 只负责 Demo Shopee TH、Demo TikTok TH`,
          S14: `开票只在新加坡、马来西亚店：W11 14 段、W12 15 段，平时每周 6 段`,
        },
        next: `pnpm job voc.weekly '{"force":true}'`,
      },
      null,
      2,
    ),
  );
}

async function memberOf(merchantId: string, email: string) {
  const [r] = await db()
    .select({ id: schema.membership.id })
    .from(schema.membership)
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(schema.membership.merchantId, merchantId), eq(schema.user.email, email)))
    .limit(1);
  if (!r) throw new Error(`Demo Store 没有成员 ${email}`);
  return r;
}

/** 组长 voc-lead@demo.test：没有就注册，负责店铺重设为 shopIds */
async function ensureLead(merchantId: string, shopIds: string[]): Promise<string> {
  let [u] = await db().select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, LEAD_EMAIL)).limit(1);
  if (!u) {
    const res = await auth().api.signUpEmail({ body: { email: LEAD_EMAIL, password: PASSWORD, name: "Ploy Wongsa" } });
    await db().update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, res.user.id));
    await db().delete(schema.session).where(eq(schema.session.userId, res.user.id));
    u = { id: res.user.id };
  }
  let [mem] = await db().select({ id: schema.membership.id }).from(schema.membership).where(and(eq(schema.membership.merchantId, merchantId), eq(schema.membership.userId, u.id))).limit(1);
  if (!mem) {
    [mem] = await db().insert(schema.membership).values({ merchantId, userId: u.id, role: "lead" }).returning({ id: schema.membership.id });
    await db().insert(schema.memberGuide).values({ membershipId: mem.id, merchantId, leadView: "closed" }).onConflictDoNothing();
  }
  await db().delete(schema.membershipShop).where(eq(schema.membershipShop.membershipId, mem.id));
  await db().delete(schema.membershipScope).where(eq(schema.membershipScope.membershipId, mem.id));
  await db().insert(schema.membershipShop).values(shopIds.map((shopId) => ({ membershipId: mem.id, shopId })));
  return mem.id;
}
