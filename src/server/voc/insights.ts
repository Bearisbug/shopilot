// 买家之声「市场」页签的使用场景与售前顾虑（FLOW-VOC、REQ-OPS-002、API-VOC-001）。
// 只看买家自己发的文字消息：客服、AI、平台消息和商品卡、订单卡标题都不算。译文只供阅读。
// 一段只算一个主要场景、一个主要顾虑；同一段里重复提到只算一次。只读计算，不调模型，不回写。
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  VOC_CONCERN_CODES,
  VOC_CONCERN_LOW_PP,
  VOC_SCENE_CODES,
  VOC_SCENE_MIN,
  VOC_SCENE_RISE_PP,
  type VocConcernCode,
  type VocConcernRow,
  type VocInsightPick,
  type VocInsights,
  type VocNeed,
  type VocSceneCode,
  type VocSceneGroup,
  type VocSceneRow,
} from "@/contracts/voc-insights";
import { VOC_PRESALE_ORDER_DAYS, type VocSegmentItem } from "@/contracts/voc";
import { db, schema } from "@/server/db/client";
import type { Labeled, VocScope } from "./service";

const M = schema.message;
const DAY = 86_400_000;
const CHUNK = 1000;
/** 一条消息最多读多少字：用途和顾虑都在前面几句里，长消息截断，控制一次汇总读进来的量 */
const TEXT_MAX = 1000;
/** 记住多少条消息的判定（进程内，满了清空） */
const REMEMBER_MAX = 100_000;

// ---------- 词表 ----------
// 中文、泰文按子串认；拉丁字母（英语、马来语、印尼语、越南语、葡萄牙语）前后不能紧挨字母或数字。词条是正则片段，全部小写

/** 泰文（U+0E00–0E7F）、日文假名、中日韩汉字：这些文字不用空格分词，词条按子串认 */
const NO_BOUNDARY = /[฀-๿぀-ヿ㐀-鿿豈-﫿]/u;
const term = (t: string) => (NO_BOUNDARY.test(t) ? `(?:${t})` : `(?<![\\p{L}\\p{N}])(?:${t})(?![\\p{L}\\p{N}])`);
/**
 * 不带 g：只用 test，不留 lastIndex 状态；要逐个找位置时用 all() 另建带 g 的。
 * 拉丁词条合成一组共用前后边界：逐条各带边界时每个字符位置都要重判上百次，几万条消息会多花一秒
 */
const words = (ts: string[]) => {
  const latin = ts.filter((t) => !NO_BOUNDARY.test(t));
  return new RegExp([...ts.filter((t) => NO_BOUNDARY.test(t)), ...(latin.length ? [term(latin.join("|"))] : [])].join("|"), "u");
};
const all = (re: RegExp) => new RegExp(re.source, "gu");

type SceneDef = {
  /** 本身就说明了用途的说法 */
  strong: string[];
  /** 只是名词，前面要有「用来、for、untuk、để、ใช้」这类说用途的词，或后面紧跟「用」才算 */
  nouns?: string[];
};

const SCENE_DEFS: Record<VocSceneCode, SceneDef> = {
  meeting: {
    strong: [
      "会議に使", "オンライン会議", "開會用", "开会用", "用来开会", "拿来开会", "视频会议", "視頻會議", "線上會議", "线上会议", "网上开会", "远程会议", "遠端會議", "视讯会议", "視訊會議", "在家办公", "居家办公", "在家辦公",
      "video meetings?", "video ?call(?:s|ing)?", "video ?conferenc\\w*", "zoom (?:call|meeting)s?", "(?:ms |microsoft )?teams (?:call|meeting)s?", "google meet", "online meetings?", "work(?:ing)? from home", "wfh",
      "meeting online", "mesyuarat (?:dalam talian|online)", "rapat (?:online|virtual|daring)", "kerja dari rumah", "panggilan video",
      "họp online", "họp trực tuyến", "gọi video", "hội nghị truyền hình", "làm việc tại nhà", "làm việc ở nhà",
      "ประชุมออนไลน์", "วิดีโอคอล", "ทำงานที่บ้าน", "videochamada", "reuni(?:ão|ões) online",
    ],
    nouns: ["开会", "開會", "会议", "會議", "meetings?", "zoom", "(?:ms )?teams", "conferenc\\w*", "mesyuarat", "meeting", "rapat", "họp", "ประชุม", "reuni(?:ão|ões)"],
  },
  live: {
    strong: [
      "直播带货", "带货直播", "直播帶貨", "帶貨直播", "直播卖货", "直播賣貨", "直播卖东西", "直播卖", "直播賣",
      "live ?sell(?:ing|er)?", "sell(?:ing)? (?:\\w+ )?(?:on|in|via|through) (?:tiktok |shopee |fb |facebook )?live", "live ?shopping",
      "jual(?:an)? (?:barang |produk )?(?:secara |di |kat |dalam )?live", "berjualan (?:secara |di )?live", "live jual(?:an)?",
      "bán hàng (?:qua |trên )?(?:live|livestream)", "(?:live|livestream) bán hàng", "live bán",
      "ไลฟ์(?:สด)?ขาย(?:ของ)?", "ขายของ(?:ผ่าน|ทาง|ใน|บน)?ไลฟ์", "vender (?:na|em|pela) live", "live de vendas?",
    ],
  },
  game: {
    strong: [
      "游戏直播", "直播游戏", "直播打游戏", "遊戲直播", "直播遊戲",
      "gam(?:e|ing) ?stream(?:ing|er)?", "stream(?:ing)? (?:my )?games?", "live ?stream(?:ing)? (?:my )?games?", "twitch",
      "live game", "stream game", "main game (?:sambil )?live", "live main game", "live ?stream game", "chơi game (?:và |rồi )?(?:live|stream)",
      "ไลฟ์(?:สด)?เกม", "สตรีมเกม", "jogos? (?:ao vivo|na live)",
    ],
    nouns: ["打游戏", "玩游戏", "打遊戲", "gaming", "games?", "main game", "chơi game", "เล่นเกม", "jogos?"],
  },
  stream: {
    strong: [],
    nouns: ["直播", "live ?stream(?:ing)?", "streaming", "stream", "live", "ไลฟ์(?:สด)?", "สตรีม", "phát trực tiếp", "siaran langsung", "ao vivo"],
  },
  class: {
    strong: [
      "网课", "網課", "上网课", "网络课", "線上課", "线上课", "线上教学", "線上教學", "网上授课", "远程教学", "直播课", "给学生上课", "給學生上課", "上课用", "上課用", "教学用", "教學用",
      "online class(?:es)?", "online teaching", "teach(?:ing)? online", "online lessons?", "e-?learning", "online tutor(?:ing)?",
      "kelas (?:online|dalam talian|daring)", "mengajar (?:secara )?(?:online|dalam talian)", "ngajar online", "pdpr",
      "học online", "dạy online", "học trực tuyến", "dạy (?:học )?trực tuyến", "lớp học online",
      "สอนออนไลน์", "เรียนออนไลน์", "คลาสออนไลน์", "aulas? online", "ensino (?:a distância|online)",
    ],
    nouns: ["上课", "上課", "教学", "教學", "讲课", "講課", "class(?:es)?", "teaching", "lessons?", "students?", "kelas", "mengajar", "dạy học", "giảng dạy", "สอน", "aulas?"],
  },
  care: {
    strong: [
      "看家", "看护", "看護", "监控家", "監控家", "看老人", "看宝宝", "看寶寶", "看孩子", "看小孩", "看宠物", "看寵物", "看猫", "看貓", "看狗", "当监控", "當監控", "婴儿监控", "嬰兒監控",
      "baby ?monitor", "pet ?cam(?:era)?", "security ?cam(?:era)?", "home security", "cctv", "watch (?:my |the )?(?:baby|babies|kids?|pets?|dogs?|cats?|parents|mom|mum|dad|grandma|grandpa|elderly)",
      "kamera keselamatan", "pantau (?:rumah|anak|bayi|baby|kucing|mak|ibu|ayah|orang tua)", "tengok (?:rumah|anak|bayi|baby|kucing|mak|ayah)", "jaga (?:anak|bayi)", "lihat (?:rumah|anak|bayi)",
      "camera giám sát", "giám sát (?:nhà|con|bé)", "trông (?:nhà|con|em bé|bé)", "xem (?:nhà|con|bé|thú cưng|chó|mèo)",
      "ดูบ้าน", "ดูลูก", "ดูแมว", "ดูหมา", "กล้องวงจรปิด", "ดูแลผู้สูงอายุ", "câmera de segurança", "babá eletrônica",
    ],
  },
  short: {
    strong: [
      "拍短视频", "拍短視頻", "短视频创作", "拍抖音", "拍tiktok", "拍 tiktok", "拍reels", "短影音", "拍短影片",
      "(?:make|making|film|filming|shoot|shooting|record|recording) (?:my )?(?:tiktoks?|reels|shorts|short videos?|content)", "content creat\\w*", "for (?:my )?(?:tiktok|reels|shorts|youtube) (?:videos?|content)",
      "buat (?:konten|content|video tiktok|tiktok)", "bikin (?:konten|video tiktok)", "rakam (?:video )?tiktok", "content creator",
      "quay tiktok", "làm tiktok", "quay video ngắn", "làm (?:nội dung|content)",
      "ถ่าย(?:คลิป)?(?:ลง)?(?:tiktok|ติ๊กต็อก)", "ทำคอนเทนต์", "ถ่ายคอนเทนต์", "criar conteúdo", "gravar (?:tiktok|reels|vídeos curtos)",
    ],
  },
  vlog: {
    strong: [
      "vlog\\w*", "拍vlog", "旅行拍", "旅游拍", "旅遊拍", "户外拍", "戶外拍", "出去玩拍",
      "(?:travel|outdoor|hiking|camping) (?:vlogs?|videos?|filming|shooting)", "film(?:ing)? (?:my )?(?:trips?|travels?)",
      "video (?:perjalanan|melancong|travel)", "rakam (?:masa )?(?:travel|melancong|bercuti)",
      "quay (?:du lịch|ngoài trời|phượt)", "đi du lịch quay", "ถ่าย(?:ตอน)?เที่ยว", "ถ่ายวิดีโอเที่ยว", "gravar (?:viagens?|trilhas?)",
    ],
    nouns: ["旅行", "旅游", "旅遊", "户外", "戶外", "travel(?:ling|ing|s)?", "trips?", "outdoors?", "hiking", "camping", "melancong", "bercuti", "du lịch", "เที่ยว", "viagens?"],
  },
  family: {
    strong: [
      "拍孩子", "拍宝宝", "拍寶寶", "拍小孩", "记录孩子", "记录宝宝", "記錄孩子", "家庭聚会", "家庭聚會", "家庭录像",
      "family (?:videos?|moments|gatherings?|events?)", "(?:film|record|capture) (?:my )?(?:kids?|baby|babies|family|children)",
      "rakam (?:anak|keluarga|baby)", "video keluarga", "quay (?:con|em bé|gia đình)", "ถ่ายลูก", "ถ่ายครอบครัว", "filmar (?:meus filhos|a família)",
    ],
  },
  sport: {
    strong: [
      "跑步拍", "骑车拍", "騎車拍", "运动拍", "運動拍", "拍运动", "拍運動", "拍打球", "拍球赛", "健身拍",
      "film(?:ing)? (?:my )?(?:workouts?|training|matches|sports?|running|cycling|basketball|football|soccer|badminton|tennis|pickleball|golf)",
      "rakam (?:main )?(?:bola|badminton|basikal|futsal)", "quay (?:đá bóng|cầu lông|tập gym|thể thao|chạy bộ|đạp xe|pickleball|tennis)",
      "ถ่าย(?:ฟุตบอล|แบด|บาส|ปั่นจักรยาน|วิ่ง|ออกกำลังกาย)",
    ],
    nouns: ["跑步", "骑车", "騎車", "运动", "運動", "健身", "sports?", "gym", "cycling", "running", "workouts?", "basketball", "football", "badminton", "pickleball", "golf", "sukan", "olahraga", "thể thao", "กีฬา", "esportes?"],
  },
  podcast: {
    strong: [
      "播客", "录播客", "錄播客", "录音用", "錄音用", "录歌", "錄歌", "唱歌录音", "采访", "採訪",
      "podcast\\w*", "record(?:ing)? (?:my )?(?:vocals?|songs?|interviews?|voice ?overs?|singing)", "interviews?", "voice ?over", "karaoke",
      "rakam (?:lagu|suara|podcast|nyanyi)", "thu âm", "phỏng vấn", "อัดเสียง", "อัดพอดแคสต์", "สัมภาษณ์", "gravar (?:podcast|voz|música)", "entrevistas?",
    ],
    nouns: ["录音", "錄音", "recording", "rakaman", "บันทึกเสียง"],
  },
};

/** 名词前面说用途的词（同一条消息里，名词前 24 字以内） */
const PURPOSE_BEFORE = words([
  "用来", "用於", "用于", "拿来", "拿來", "想用", "打算", "准备", "準備", "主要", "用在", "适合", "適合", "适用", "適用", "能", "可以", "会用", "會用", "我要", "我想", "平时", "平時",
  "for", "to", "use", "using", "used", "want", "plan", "planning", "can", "could", "suitable", "good", "mainly", "gonna", "will",
  "untuk", "utk", "buat", "guna", "pakai", "boleh", "bisa", "sesuai", "cocok", "nak", "nk", "mau", "mahu",
  "để", "dùng", "cho", "được", "phù hợp", "muốn", "định",
  "ใช้", "สำหรับ", "เอาไว้", "ไว้", "เหมาะ", "อยาก", "จะ",
  "para", "pra", "usar",
]);
/** 名词后面紧跟的说用途的词（同一分句、12 字以内） */
const PURPOSE_AFTER = new RegExp(`^\\s*(?:用|${["được không", "đc không", "dc ko", "được ko"].map(term).join("|")}|ได้ไหม|ได้มั้ย|ได้ไม)`, "u");

/** 否定只看同一分句：拉丁字母语言看名词前 24 字，中文、泰文看前 6 字，中文只认成词的否定（单字「不、没、别」常出现在「有没有、特别、区别」里） */
const NEG_LATIN = words(["not", "don'?t", "doesn'?t", "won'?t", "can'?t", "cannot", "never", "tak", "tidak", "bukan", "tiada", "không", "chẳng", "não"]);
const NEG_CJK = /不是|不用|不想|不要|不会|不會|不能|不打算|不需要|不拿|不做|并不|並不|没打算|沒打算|没想|沒想|没有要|沒有要|别用|別用|ไม่/u;
/** 带否定词却是在提问、说不确定或夸奖：能不能 → 能，有没有 → 有，boleh tak → boleh；不知道、不错、not bad、can't wait 抹掉 */
const NOT_NEGATION = /([能可是适適行好会會有])[不没沒]\1|不知道|不清楚|不确定|不確定|不懂|不错|不錯|没问题|沒問題|不贵|不貴/gu;
const LATIN_QUESTION = new RegExp(
  [
    term("(boleh|bole|blh|ok|bisa|dapat)(?: \\w+)? (?:tak|tidak|gak|ga|nggak|ndak|x)"),
    term("không biết"),
    term("(?:i )?(?:don'?t|do not) know"),
    term("not sure"),
    term("not bad"),
    term("no problem"),
    term("can'?t wait"),
  ].join("|"),
  "gu",
);

/** 说的是卖家的直播间、直播价、看过的直播，不是买家自己的用途，先抹掉 */
const SELLER_LIVE = new RegExp(
  [
    "直播间", "直播間", "看了?直播", "看了?你们的?直播", "你们的?直播", "在直播(?:里|中|間|间)(?:看|买|買|抢|搶|下单|下單)", "直播(?:价|價|福利|专享|專享|优惠|優惠|抢|搶|秒杀)",
    term("(?:your|ur|yours) (?:live|livestream|stream)"), term("(?:in|during|from) (?:the|your|ur) (?:live|livestream)(?: session| sale| show)?"), term("during live"), term("live (?:price|deal|sale|voucher|promo|discount|offer)s?"),
    term("(?:saw|watched|watch|seen|join(?:ed)?) (?:your |ur |the )?(?:live|livestream)"),
    term("(?:harga|baucar|voucher|diskon|promo|potongan) live"), term("live (?:tadi|semalam|kemarin|kmrn|td)"), term("(?:masa|dalam|kat|di) live (?:tadi|semalam|kemarin|td)"), term("(?:tengok|nonton|lihat|liat) live"),
    term("giá live"), term("(?:xem|coi) live"), term("(?:trong|lúc) live"), term("live (?:của shop|hôm qua|vừa rồi)"),
    "ดูไลฟ์", "ในไลฟ์", "ราคาไลฟ์", "ไลฟ์เมื่อ", "จากไลฟ์", "ไลฟ์ของร้าน",
    term("(?:na|da) live (?:da loja|de vocês)"), term("preço (?:da|na) live"),
  ].join("|"),
  "gu",
);
/** 名词所在分句里有价格、优惠的词，说的是促销不是用途 */
const COMMERCE = words([
  "price", "prices", "discount", "voucher", "coupon", "promo", "offer", "deal", "sale", "flash", "harga", "diskon", "potongan", "murah", "baucar", "giá", "giảm", "mã", "khuyến mãi",
  "ราคา", "ส่วนลด", "โค้ด", "โปร", "preço", "desconto", "cupom", "优惠", "優惠", "价", "價", "券", "折", "便宜", "秒杀", "福利",
]);

const URL = /https?:\/\/\S+|www\.\S+/giu;
/** 商品标题：带【】的 */
const TITLE_MARK = /【[^】]*】/u;
/** 买家在说自己的事或在问：有这些线索时，一条里提到两个场景也当作买家自己的用途；没有时当作粘贴的商品标题 */
const PERSONAL = new RegExp(
  [
    "[我想吗嗎呢？?]", "ฉัน", "ผม", "หนู", "อยาก", "ไหม", "มั้ย",
    term("(?:i|i'm|im|my|me|we|our|want|wanna|need|plan|planning|gonna|saya|aku|sy|nak|mau|mahu|boleh|bisa|mình|em|tôi|muốn|eu|meu|minha|quero|can|does|is|will)"),
  ].join("|"),
  "u",
);
/** 分句边界：否定、用途、促销都只在名词所在的分句里找 */
const CLAUSE_END = /[?？!！.。,，;；、\n]/u;

function clean(text: string | null): string {
  return (text ?? "").normalize("NFC").toLowerCase().replace(URL, " ").replace(/\s+/gu, " ").trim();
}

/** 名词前 w 字以内、不越过分句边界的那一段 */
function before(t: string, at: number, w: number): string {
  const s = t.slice(Math.max(0, at - w), at);
  let cut = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    if (CLAUSE_END.test(s[i])) {
      cut = i;
      break;
    }
  }
  return s.slice(cut + 1);
}

/** 名词后 w 字以内、不越过分句边界的那一段 */
function after(t: string, at: number, w: number): string {
  const s = t.slice(at, at + w);
  const i = s.search(CLAUSE_END);
  return i < 0 ? s : s.slice(0, i);
}

type Compiled = { strong: RegExp | null; nouns: RegExp | null };
const COMPILED = Object.fromEntries(
  VOC_SCENE_CODES.map((code): [VocSceneCode, Compiled] => {
    const d = SCENE_DEFS[code];
    return [code, { strong: d.strong.length ? all(words(d.strong)) : null, nouns: d.nouns?.length ? all(words(d.nouns)) : null }];
  }),
) as Record<VocSceneCode, Compiled>;

function negated(t: string, at: number): boolean {
  return NEG_CJK.test(before(t, at, 6)) || NEG_LATIN.test(before(t, at, 24));
}

/** 第一个通过 ok 的匹配位置。这些全局正则只经 search、matchAll 使用、从不调 test 或 exec，lastIndex 一直是 0，每次都从头找 */
function firstHit(re: RegExp, t: string, ok: (start: number, end: number) => boolean): [number, number] | null {
  // matchAll 每次都复制一份正则，绝大多数消息一个词都不中，先用 search 挡掉
  if (t.search(re) < 0) return null;
  for (const m of t.matchAll(re)) if (ok(m.index, m.index + m[0].length)) return [m.index, m.index + m[0].length];
  return null;
}

/** 泛泛的「直播」放最后认：和具体场景是同一处文字（如「live selling」里的 live）时不另算 */
const SCENE_ORDER: VocSceneCode[] = [...VOC_SCENE_CODES.filter((c) => c !== "stream"), "stream"];

/** 一条买家消息里明确说到的场景；像商品标题的消息不算 */
export function scenesIn(raw: string | null): Set<VocSceneCode> {
  const hits = new Set<VocSceneCode>();
  if (!raw || TITLE_MARK.test(raw)) return hits;
  const t = clean(raw)
    .replace(NOT_NEGATION, (_m, x: string | undefined) => x ?? " ")
    .replace(LATIN_QUESTION, (_m, x: string | undefined) => x ?? " ")
    .replace(SELLER_LIVE, " ");
  if (!t) return hits;
  const spans: Array<[number, number]> = [];
  const free = (s: number, e: number) => spans.every(([a, b]) => e <= a || s >= b);
  for (const code of SCENE_ORDER) {
    const c = COMPILED[code];
    const own = code === "stream" ? free : () => true;
    let span = c.strong ? firstHit(c.strong, t, (s, e) => own(s, e) && !negated(t, s)) : null;
    if (!span && c.nouns) {
      span = firstHit(c.nouns, t, (s, e) => {
        if (!own(s, e) || negated(t, s)) return false;
        if (COMMERCE.test(before(t, s, 16) + t.slice(s, e) + after(t, e, 16))) return false;
        return PURPOSE_BEFORE.test(before(t, s, 24)) || PURPOSE_AFTER.test(after(t, e, 12));
      });
    }
    if (!span) continue;
    hits.add(code);
    spans.push(span);
  }
  // 商品标题成串罗列卖点：具体场景三个以上，或提到两个以上场景却没有买家在说自己、在提问的线索
  const specific = [...hits].filter((x) => x !== "stream").length;
  if (specific >= 3 || (hits.size >= 2 && !PERSONAL.test(t))) return new Set();
  // 说了具体场景时，泛泛的「直播」不再另算
  if (specific > 0) hits.delete("stream");
  return hits;
}

const CONCERN_DEFS: Record<VocConcernCode, string[]> = {
  compat: [
    "兼容", "相容", "免驱", "免驅", "驱动", "驅動", "支持\\s*(?:苹果|mac|安卓|windows|win|iphone|手机|电脑|ios|obs|zoom|teams)", "(?:苹果|mac|安卓|windows|iphone|ipad|手机|手機|电脑|電腦)(?:能|可以|可不可以)(?:用|连|接|連)", "能(?:连|接|連)(?:手机|电脑|iphone|手機|電腦)",
    "compatib\\w*", "works? (?:with|on)", "support(?:s|ed)? (?:mac|macos|windows|iphone|android|ios|linux|obs|zoom|teams|chromebook)", "plug and play", "drivers?",
    "kompatibel", "serasi", "(?:boleh|bisa) (?:guna|pakai|dipakai|dipake|digunakan|sambung|connect|konek)\\w* (?:dengan |kat |di |ke |sama )?(?:mac|iphone|android|windows|laptop|phone|fon|hp|handphone|pc|komputer)",
    "tương thích", "dùng (?:được )?(?:với|cho) (?:mac|iphone|android|windows|điện thoại|máy tính|laptop|pc)", "kết nối (?:với )?(?:điện thoại|máy tính|iphone|laptop)",
    "รองรับ", "ใช้กับ", "ต่อกับ", "compatível", "funciona (?:com|no|na)",
  ],
  spec: [
    "分辨率", "解析度", "像素", "帧率", "幀率", "规格", "規格", "参数", "參數", "尺寸", "重量", "多重", "续航", "續航", "电池", "電池", "视角", "視角", "变焦", "變焦", "对焦", "對焦", "防水",
    "resolution", "megapixels?", "fps", "frame ?rate", "specs?", "specifications?", "dimensions?", "weight", "battery", "field of view", "fov", "optical zoom", "digital zoom", "autofocus", "waterproof",
    "resolusi", "spesifikasi", "spek", "saiz", "ukuran", "berat", "bateri", "baterai", "kalis air", "tahan air",
    "độ phân giải", "thông số", "kích thước", "trọng lượng", "pin", "chống nước",
    "ความละเอียด", "สเปค", "ขนาด", "น้ำหนัก", "แบต", "กันน้ำ", "resolução", "especificaç\\w*", "tamanho", "bateria",
  ],
  compare: [
    "区别", "區別", "差别", "差別", "有什么不一样", "有什麼不一樣", "有什么不同", "哪个好", "哪個好", "哪款", "对比", "對比", "比较", "比較", "相比",
    "vs\\.?", "versus", "differen(?:ce|t)", "compare[ds]?", "comparison", "better than", "which (?:one|is better|should i)",
    "beza(?:nya)?", "perbezaan", "perbedaan", "bedanya", "lebih (?:bagus|baik) (?:mana|dari)", "mana (?:satu |yang )?(?:lebih )?(?:bagus|baik|ok)", "bandingkan",
    "khác (?:gì|nhau|biệt)", "so sánh", "cái nào (?:tốt|ngon|ok) hơn",
    "ต่างกัน", "ต่างจาก", "เทียบ", "อันไหนดี", "ตัวไหนดี", "diferença", "melhor que", "comparar",
  ],
  fit: [
    "适合", "適合", "合适", "合適", "够不够用", "夠不夠用", "能满足",
    "suitable", "suit (?:my|me)", "good for", "recommend(?:ed)? (?:for|me)", "is it ok for", "enough for",
    "sesuai", "cocok", "ok tak untuk", "bagus untuk", "phù hợp", "có hợp", "nên mua", "เหมาะ", "ควรซื้อ", "serve para", "adequad[oa]", "recomenda\\w*",
  ],
  price: [
    "价格", "價格", "多少钱", "多少錢", "优惠", "優惠", "打折", "折扣", "便宜", "降价", "降價", "优惠券", "包邮", "包郵", "赠品", "贈品", "价钱", "價錢",
    "price", "discount", "vouchers?", "coupons?", "promo\\w*", "cheaper", "deals?", "offers?", "free gift", "freebies?", "how much", "sale",
    "harga", "diskon", "potongan", "murah", "berapa", "rebat", "baucar",
    "giá", "giảm giá", "khuyến mãi", "mã giảm", "rẻ", "bao nhiêu tiền",
    "ราคา", "ส่วนลด", "ลดราคา", "โค้ด", "แถม", "preço", "desconto", "cupom", "quanto custa",
  ],
  stock: [
    "有货", "有貨", "现货", "現貨", "库存", "庫存", "缺货", "缺貨", "发货", "發貨", "几天到", "幾天到", "多久到", "什么时候到", "什么时候发", "物流", "快递", "快遞",
    "in stock", "out of stock", "stock", "available", "availability", "ready stock", "ship(?:ping|ped)?", "deliver(?:y|ed)?", "restock", "pre-?order",
    "stok", "ready ?stock", "ready (?:tak|x|ke|ka|gak|ga|ya|kah)", "hantar", "kirim", "pengiriman", "penghantaran", "bila sampai", "berapa lama sampai",
    "còn hàng", "hết hàng", "có hàng", "giao hàng", "bao lâu (?:thì )?(?:nhận|tới|giao)", "khi nào (?:giao|có hàng)",
    "มีของ", "ของหมด", "พร้อมส่ง", "ส่งกี่วัน", "จัดส่ง", "กี่วันถึง", "estoque", "entrega", "frete", "envio",
  ],
  warranty: [
    "保修", "质保", "質保", "保固", "售后", "售後", "退换", "退換", "坏了怎么办",
    "warranty", "guarantee", "return policy", "refund policy", "garansi", "waranti", "jaminan", "bảo hành", "đổi trả", "ประกัน", "รับประกัน", "เคลม", "garantia",
  ],
  authentic: [
    "正品", "正版", "假货", "假貨", "原装", "原裝", "官方正品",
    "authentic", "genuine", "fake", "original\\??$", "is it original", "ori", "asli", "palsu", "chính hãng", "hàng thật", "hàng giả", "ของแท้", "แท้ไหม", "ของปลอม",
  ],
};
const CONCERN_RE = Object.fromEntries(VOC_CONCERN_CODES.map((c) => [c, words(CONCERN_DEFS[c])])) as Record<VocConcernCode, RegExp>;

/** 一条买家消息里问到的售前顾虑 */
export function concernsIn(raw: string | null): VocConcernCode[] {
  if (!raw || TITLE_MARK.test(raw)) return [];
  const t = clean(raw);
  if (!t) return [];
  return VOC_CONCERN_CODES.filter((c) => CONCERN_RE[c].test(t));
}

// ---------- 每段的场景与顾虑 ----------

/** 段内一条买家文字消息，按发送先后 */
export type BuyerText = { text: string | null; translation: string | null };
/** 一段的判定：主要场景及出处那条消息、主要顾虑 */
export type SegmentSignal = { scene: VocSceneCode | null; quote: BuyerText | null; concern: VocConcernCode | null; concernQuote?: BuyerText };

/** 出现在最多条消息里的那个；条数一样取先说的；同一条里一样多按 order 的先后 */
function primary<T extends string>(perMessage: T[][], order: readonly T[]): { code: T; at: number } | null {
  const tally = new Map<T, { n: number; at: number }>();
  perMessage.forEach((codes, i) => {
    for (const c of codes) {
      const x = tally.get(c);
      if (x) x.n += 1;
      else tally.set(c, { n: 1, at: i });
    }
  });
  let best: { code: T; n: number; at: number } | null = null;
  for (const [code, { n, at }] of tally) {
    if (!best || n > best.n || (n === best.n && (at < best.at || (at === best.at && order.indexOf(code) < order.indexOf(best.code))))) best = { code, n, at };
  }
  return best && { code: best.code, at: best.at };
}

/** 一条消息的判定只看正文：记住最近判过的，市场页同时发的两个接口、下一次打开都不用再判一遍 */
function remembered<T>(judge: (text: string) => T): (text: string | null) => T {
  const seen = new Map<string, T>();
  return (raw) => {
    const text = raw ?? "";
    let v = seen.get(text);
    if (v === undefined) {
      v = judge(text);
      // 满了整个清掉：逐条淘汰最早的，在大 Map 上比重判还慢
      if (seen.size >= REMEMBER_MAX) seen.clear();
      seen.set(text, v);
    }
    return v;
  };
}
const sceneCodes = remembered((t) => [...scenesIn(t)]);
const concernCodes = remembered(concernsIn);

/** 原文才是分类依据。译文有时会自行补充商品用途。 */
export function classifySegment(texts: BuyerText[], presale: boolean): SegmentSignal {
  const s = primary(texts.map((m) => sceneCodes(m.text)), VOC_SCENE_CODES);
  const c = presale ? primary(texts.map((m) => concernCodes(m.text)), VOC_CONCERN_CODES) : null;
  return { scene: s?.code ?? null, quote: s ? texts[s.at] : null, concern: c?.code ?? null, ...(c && { concernQuote: texts[c.at] }) };
}

/** 按可见会话和段分批读取，批内完成分类。不要原话时不读取译文，也不保留消息正文。 */
export async function segmentSignals(scope: VocScope, segs: Labeled[], withQuotes = false): Promise<Map<string, SegmentSignal>> {
  const out = new Map<string, SegmentSignal>();
  for (let i = 0; i < segs.length; i += CHUNK) {
    const part = segs.slice(i, i + CHUNK);
    const texts = new Map<string, BuyerText[]>();
    const rows = await db()
      .select({
        segmentId: M.segmentId,
        text: sql<string | null>`left(${M.text}, ${TEXT_MAX})`,
        translation: withQuotes ? sql<string | null>`left(${M.translation}, ${TEXT_MAX})` : sql<null>`null`,
      })
      .from(M)
      .where(
        and(
          eq(M.merchantId, scope.merchantId),
          inArray(M.conversationId, [...new Set(part.map((s) => s.conversationId))]),
          inArray(M.segmentId, part.map((s) => s.id)),
          eq(M.senderRole, "buyer"),
          eq(M.direction, "in"),
          eq(M.type, "text"),
        ),
      )
      .orderBy(asc(M.sentAt), asc(M.createdAt), asc(M.id));
    for (const r of rows) {
      if (!r.segmentId) continue;
      const list = texts.get(r.segmentId) ?? [];
      list.push({ text: r.text, translation: r.translation });
      texts.set(r.segmentId, list);
    }
    for (const s of part) {
      const signal = classifySegment(texts.get(s.id) ?? [], s.stage === "presale");
      out.set(s.id, withQuotes ? signal : { scene: signal.scene, concern: signal.concern, quote: null });
    }
  }
  return out;
}

// ---------- 汇总 ----------

/** 汇总用到的段字段（Labeled 的子集，单测可以只造这些） */
export type InsightSeg = Pick<Labeled, "id" | "startedAt" | "day" | "market" | "stage" | "productId" | "presaleOrdered" | "excluded" | "summary">;
/** 产品清单里认类目用的字段 */
export type InsightProduct = { id: string; category?: string | null };

/** 没认出产品那一组的内部键：类目名去过首尾空白、不会以控制字符开头，撞不上 */
const UNMATCHED = "\u0000unmatched";
const COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
/** 段归到哪个类目组：没认出产品一组，认出了但没填类目（或产品已不在清单）是 ""，其余是类目名 */
function groupKey(productId: string | null, categories: Map<string, string>): string {
  return productId === null ? UNMATCHED : (categories.get(productId) ?? "");
}

const categoryMap = (products: InsightProduct[]) => new Map(products.map((p) => [p.id, p.category?.trim() ?? ""]));

/** 售前段是否已满观察期：段开始起满 168 小时 */
export const matured = (s: Pick<InsightSeg, "stage" | "startedAt">, now: Date) => s.stage === "presale" && s.startedAt.getTime() + VOC_PRESALE_ORDER_DAYS * DAY <= now.getTime();

/** 售前段的总数、已满观察期的、其中观察期内在本店下单的（Labeled.presaleOrdered 的窗口正好是 168 小时） */
export function presaleMaturity(segs: InsightSeg[], now: Date): { presale: number; eligible: number; converted: number } {
  let presale = 0;
  let eligible = 0;
  let converted = 0;
  for (const s of segs) {
    if (s.excluded || s.stage !== "presale") continue;
    presale += 1;
    if (!matured(s, now)) continue;
    eligible += 1;
    if (s.presaleOrdered) converted += 1;
  }
  return { presale, eligible, converted };
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

/** 本期占比比上期高至少 VOC_SCENE_RISE_PP 个百分点；按整数交叉相乘比，避免小数误差 */
export function risingShare(count: number, total: number, prevCount: number, prevTotal: number): boolean {
  return total > 0 && prevTotal > 0 && (count * prevTotal - prevCount * total) * 100 >= VOC_SCENE_RISE_PP * total * prevTotal;
}

/** 每个场景最多列几条需求 */
const NEEDS_MAX = 10;
/** 需求「在涨」：比上一期多这个比例以上，且本期不少于 NEED_RISE_MIN 段 */
const NEED_RISE = 0.4;
const NEED_RISE_MIN = 3;

/** 摘要归并的键：去首尾空白与标点、不分大小写 */
export const needKey = (summary: string) => summary.trim().replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "").toLowerCase();

/**
 * 一个会话段只贡献一条摘要，按频次、最近出现时间排序；显示的是最近一段的原摘要。
 * 带上一期同一摘要的段数、在涨、涉及的产品和一句买家原话（取最近一段说出场景的那句）
 */
export function topNeeds(segs: InsightSeg[], prev: InsightSeg[] | null, signals: Map<string, SegmentSignal>): VocNeed[] {
  const groups = new Map<string, { summary: string; count: number; last: number; products: Set<string>; quote: VocNeed["quote"] }>();
  for (const s of [...segs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())) {
    const summary = s.summary?.trim();
    if (!summary) continue;
    const key = needKey(summary);
    const g = groups.get(key) ?? { summary, count: 0, last: s.startedAt.getTime(), products: new Set<string>(), quote: null };
    g.count += 1;
    if (s.productId) g.products.add(s.productId);
    const q = signals.get(s.id)?.quote;
    if (!g.quote && q?.text) g.quote = { text: q.text, translation: q.translation, date: s.day };
    groups.set(key, g);
  }
  const prevCount = new Map<string, number>();
  for (const s of prev ?? []) {
    const summary = s.summary?.trim();
    if (summary) prevCount.set(needKey(summary), (prevCount.get(needKey(summary)) ?? 0) + 1);
  }
  return [...groups]
    .sort(([, x], [, y]) => y.count - x.count || y.last - x.last || COLLATOR.compare(x.summary, y.summary))
    .slice(0, NEEDS_MAX)
    .map(([key, g]) => {
      const before = prev ? (prevCount.get(key) ?? 0) : null;
      return {
        summary: g.summary,
        count: g.count,
        prevCount: before,
        rising: before !== null && g.count >= NEED_RISE_MIN && g.count > before * (1 + NEED_RISE),
        productIds: [...g.products],
        quote: g.quote,
      };
    });
}

/** 本期、上期（没有上一期数据传 null）已筛选好的段 → 市场页签的场景与顾虑；signals 来自 segmentSignals */
export function buildInsights(input: { current: InsightSeg[]; previous: InsightSeg[] | null; products: InsightProduct[]; signals: Map<string, SegmentSignal>; now: Date }): VocInsights {
  const { signals, now } = input;
  const current = input.current.filter((s) => !s.excluded);
  const previous = input.previous?.filter((s) => !s.excluded) ?? null;
  const cats = categoryMap(input.products);

  // 场景：类目组 → 场景 → 段
  const tally = (segs: InsightSeg[]) => {
    const groups = new Map<string, Map<VocSceneCode, InsightSeg[]>>();
    for (const s of segs) {
      const scene = signals.get(s.id)?.scene;
      if (!scene) continue;
      const key = groupKey(s.productId, cats);
      const g = groups.get(key) ?? new Map<VocSceneCode, InsightSeg[]>();
      const list = g.get(scene) ?? [];
      list.push(s);
      g.set(scene, list);
      groups.set(key, g);
    }
    return groups;
  };
  const curGroups = tally(current);
  const prevGroups = previous ? tally(previous) : null;
  const size = (g: Map<VocSceneCode, InsightSeg[]> | undefined) => [...(g?.values() ?? [])].reduce((n, xs) => n + xs.length, 0);

  const groups: VocSceneGroup[] = [...new Set([...curGroups.keys(), ...(prevGroups?.keys() ?? [])])].map((key) => {
    const kind: VocSceneGroup["kind"] = key === UNMATCHED ? "unmatched" : key === "" ? "uncategorized" : "category";
    const cur = curGroups.get(key);
    const old = prevGroups?.get(key);
    const total = size(cur);
    const prevTotal = prevGroups ? size(old) : null;
    const prevState: VocSceneGroup["prevState"] = !prevTotal ? "none" : prevTotal < VOC_SCENE_MIN ? "small" : "ok";
    const rows: VocSceneRow[] = VOC_SCENE_CODES.flatMap((scene) => {
      const segs = cur?.get(scene) ?? [];
      const count = segs.length;
      const prevCount = prevGroups ? (old?.get(scene)?.length ?? 0) : null;
      if (count === 0 && !prevCount) return [];
      const small = count < VOC_SCENE_MIN;
      return [
        {
          scene,
          count,
          prevCount,
          share: ratio(count, total),
          prevShare: prevTotal ? (prevCount ?? 0) / prevTotal : null,
          small,
          rising: kind === "category" && !small && prevState === "ok" && risingShare(count, total, prevCount ?? 0, prevTotal ?? 0),
          needs: topNeeds(segs, prevGroups ? (old?.get(scene) ?? []) : null, signals),
        },
      ];
    });
    rows.sort((a, b) => b.count - a.count || (b.prevCount ?? 0) - (a.prevCount ?? 0) || VOC_SCENE_CODES.indexOf(a.scene) - VOC_SCENE_CODES.indexOf(b.scene));
    return { kind, category: kind === "unmatched" ? null : key, total, prevTotal, prevState, rows };
  });
  const kindOrder = { category: 0, uncategorized: 1, unmatched: 2 } as const;
  groups.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || b.total - a.total || (b.prevTotal ?? 0) - (a.prevTotal ?? 0) || COLLATOR.compare(a.category ?? "", b.category ?? ""));

  // 售前顾虑
  const concernTally = (segs: InsightSeg[]) => {
    const m = new Map<VocConcernCode, { count: number; eligible: number; converted: number }>();
    let unclassified = 0;
    for (const s of segs) {
      if (s.stage !== "presale") continue;
      const c = signals.get(s.id)?.concern;
      if (!c) {
        unclassified += 1;
        continue;
      }
      const x = m.get(c) ?? { count: 0, eligible: 0, converted: 0 };
      x.count += 1;
      if (matured(s, now)) {
        x.eligible += 1;
        if (s.presaleOrdered) x.converted += 1;
      }
      m.set(c, x);
    }
    return { m, unclassified };
  };
  const pre = presaleMaturity(current, now);
  const prePrev = previous ? presaleMaturity(previous, now) : null;
  const avg = ratio(pre.converted, pre.eligible);
  const prevAvg = prePrev ? ratio(prePrev.converted, prePrev.eligible) : null;
  const ct = concernTally(current);
  const pt = previous ? concernTally(previous) : null;
  const concernRows: VocConcernRow[] = VOC_CONCERN_CODES.flatMap((concern) => {
    const x = ct.m.get(concern);
    if (!x) return [];
    const p = pt ? (pt.m.get(concern) ?? { count: 0, eligible: 0, converted: 0 }) : null;
    const rate = ratio(x.converted, x.eligible);
    return [
      {
        concern,
        count: x.count,
        share: ratio(x.count, pre.presale) ?? 0,
        eligible: x.eligible,
        converted: x.converted,
        rate,
        prevEligible: p ? p.eligible : null,
        prevRate: p ? ratio(p.converted, p.eligible) : null,
        low: x.eligible >= VOC_SCENE_MIN && rate !== null && avg !== null && (rate - avg) * 100 <= -VOC_CONCERN_LOW_PP + 1e-9,
      },
    ];
  }).sort((a, b) => b.count - a.count || VOC_CONCERN_CODES.indexOf(a.concern) - VOC_CONCERN_CODES.indexOf(b.concern));

  const sceneSegments = current.filter((s) => signals.get(s.id)?.scene).length;
  return {
    totals: {
      segments: current.length,
      sceneSegments,
      prevSceneSegments: previous ? previous.filter((s) => signals.get(s.id)?.scene).length : null,
      presale: pre.presale,
      eligible: pre.eligible,
      converted: pre.converted,
      observing: pre.presale - pre.eligible,
      prevEligible: prePrev?.eligible ?? null,
      prevConverted: prePrev?.converted ?? null,
      risingScenes: groups.reduce((n, g) => n + g.rows.filter((r) => r.rising).length, 0),
    },
    groups,
    concerns: { rows: concernRows, unclassified: ct.unclassified, avg, prevAvg },
  };
}

/**
 * 市场页签的场景与顾虑：current、previous 是已按时段、市场、产品筛好且去掉剔除段的 Labeled（没有上一期数据传 null）。
 * 本期带出处原话（需求摘要旁的那句），上期只要判定结果
 */
export async function vocInsights(scope: VocScope, current: Labeled[], previous: Labeled[] | null, products: InsightProduct[], now = new Date()): Promise<VocInsights> {
  const signals = await segmentSignals(scope, current, true);
  for (const [id, sig] of await segmentSignals(scope, previous ?? [])) signals.set(id, sig);
  return buildInsights({ current, previous, products, signals, now });
}

/** 按同一口径再限定场景、产品类目、售前顾虑（纯函数，signals 来自 segmentSignals） */
export function matchesPick(s: Pick<InsightSeg, "id" | "productId" | "stage">, p: VocInsightPick, signals: Map<string, SegmentSignal>, products: InsightProduct[] | Map<string, string>): boolean {
  if (p.productCategory !== undefined) {
    if (s.productId === null) return false;
    const cats = products instanceof Map ? products : categoryMap(products);
    if ((cats.get(s.productId) ?? "") !== p.productCategory.trim()) return false;
  }
  const sig = signals.get(s.id);
  if (p.scene && sig?.scene !== p.scene) return false;
  if (p.concern && (s.stage !== "presale" || sig?.concern !== p.concern)) return false;
  return true;
}

/** 原文列表用：在已按时段、市场、产品、类别筛好的段里，再按场景、产品类目、售前顾虑限定；三项都没给时原样返回、不查消息 */
export type EvidenceSegment = Labeled & Pick<VocSegmentItem, "buyerQuote">;

export async function pickInsightSegments(scope: VocScope, segs: Labeled[], products: InsightProduct[], p: VocInsightPick): Promise<EvidenceSegment[]> {
  if (!p.scene && !p.concern && p.productCategory === undefined) return segs;
  const cats = categoryMap(products);
  // 类目不对的段不必取消息；只限顾虑时只看售前段
  const candidates = segs.filter((s) =>
    (p.productCategory === undefined || (s.productId !== null && (cats.get(s.productId) ?? "") === p.productCategory)) && (!p.concern || s.stage === "presale"),
  );
  if (!p.scene && !p.concern) return candidates;
  const signals = await segmentSignals(scope, candidates, true);
  return candidates.filter((s) => matchesPick(s, p, signals, cats)).map((s) => {
    const sig = signals.get(s.id);
    const quote = p.scene ? sig?.quote : sig?.concernQuote;
    return quote?.text ? { ...s, buyerQuote: { text: quote.text, translation: quote.translation } } : s;
  });
}
