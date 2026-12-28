// OBSBOT 的产品清单与短编码套装（2026-12-22 由 Vin 确认）。只给 scripts/product-catalog.ts 用，程序里不认这些编码。
import type { Catalog, CatalogBundle, CatalogProduct } from "@/server/products/catalog-seed";

const one = (code: string, hidden: string[] = []) => [{ attrs: [], codes: [code], hidden }];
const color = (value: string, code: string) => ({ attrs: [{ name: "颜色", value }], codes: [code] });
const GREY = "太空灰";
const WHITE = "云朵白";
const GREEN = "极光绿";

const main = (series: string, name: string, variants: CatalogProduct["variants"], accessoryInBundle = false): CatalogProduct => ({ series, name, kind: "main", accessoryInBundle, variants });
const accessory = (series: string, name: string, code: string): CatalogProduct => ({ series, name, kind: "accessory", accessoryInBundle: false, variants: one(code) });

const products: CatalogProduct[] = [
  main("Tiny", "OBSBOT Tiny 3", one("P.B.1.00040", ["T3Y5M"])),
  main("Tiny", "OBSBOT Tiny 3 Lite", one("P.B.1.00039", ["T3LY5M"])),
  main("Tiny", "OBSBOT Tiny 2", one("P.B.1.00021", ["T2Y5M"])),
  main("Tiny", "OBSBOT Tiny 2 Lite", one("P.B.1.00022", ["T2LY5M"])),
  main("Tiny", "OBSBOT Tiny SE", one("P.B.1.00026", ["TSY5M"])),
  main("Meet", "OBSBOT Meet 2", [color(GREY, "P.B.1.00023"), color(WHITE, "P.B.1.00024"), color(GREEN, "P.B.1.00025")]),
  main("Meet", "OBSBOT Meet SE", [color(GREY, "P.B.1.00027"), color(WHITE, "P.B.1.00028"), color(GREEN, "P.B.1.00029")]),
  main("Meet", "OBSBOT Meet Flip", one("P.B.1.00041")),
  main("Tail", "OBSBOT Tail 2", [{ attrs: [], codes: ["P.B.4.00008", "P.B.4.00004"] }]),
  main("Tail", "OBSBOT Tail 2 ADV", one("P.B.4.00009")),
  main("Tail", "OBSBOT Tail Air 2", one("P.B.4.00010")),
  main("Tail", "OBSBOT Tail Air NDI", one("P.B.4.00007")),
  main("Tail", "OBSBOT Tail Air", one("P.B.4.00001")),
  main("Talent", "OBSBOT Talent 2", one("P.B.2.00040")),
  main("Talent", "OBSBOT Talent", one("P.B.2.00027")),
  // P.B.2.00021 是 Vox 的旧编码，只用来认历史订单
  main("Vox", "OBSBOT Vox", [{ attrs: [], codes: ["P.B.2.00037"], hidden: ["P.B.2.00021"] }], true),
  main("Vox", "OBSBOT Vox SE", one("P.B.2.00039"), true),
  main("Me", "OBSBOT Me", [{ attrs: [], codes: ["P.B.1.00014", "P.B.1.00020"] }]),
  accessory("支架与云台", "三脚架球头", "S.A.1.00017"),
  accessory("支架与云台", "伸缩三脚架", "S.A.1.00010"),
  accessory("支架与云台", "磁吸球形云台", "S.A.1.00023"),
  accessory("支架与云台", "1.7 米落地支架", "S.A.1.00019"),
  accessory("支架与云台", "360° 旋转充电底座", "P.B.4.00003"),
  accessory("遥控器", "Tiny 遥控器", "S.A.1.00014"),
  accessory("遥控器", "Tail 智能遥控器", "P.B.2.00024"),
  accessory("线材与转换器", "USB-A 转 USB-C 线 5 米", "M.E.H.00109"),
  accessory("线材与转换器", "USB-A 转 USB-C 线 20 米", "P.B.2.00026"),
  accessory("线材与转换器", "USB-A/C 转 USB-C 线", "M.E.H.00100"),
  accessory("线材与转换器", "USB-C 以太网转换器", "S.A.1.00015"),
  accessory("线材与转换器", "UVC 转 HDMI 转换器", "P.B.5.00001"),
  accessory("线材与转换器", "Tiny 3 手机连接器", "P.B.2.00044"),
  accessory("灯光与背景", "16 厘米桌面补光灯", "M.A.4.00028"),
  accessory("灯光与背景", "绿幕 2.5 × 1.5 米", "S.A.1.00021"),
];

const T3 = "P.B.1.00040";
const T3L = "P.B.1.00039";
const T2 = "P.B.1.00021";
const T2L = "P.B.1.00022";
const TSE = "P.B.1.00026";
const VOX = "P.B.2.00037";
const VOX_SE = "P.B.2.00039";
const BALL = "S.A.1.00017";
const TRIPOD = "S.A.1.00010";
const FLOOR = "S.A.1.00019";
const REMOTE = "S.A.1.00014";
const TAIL_REMOTE = "P.B.2.00024";
const CABLE_5M = "M.E.H.00109";
/** 短编码里的颜色字母：H 太空灰、B 云朵白、L 极光绿 */
const MEET_2 = { H: "P.B.1.00023", B: "P.B.1.00024", L: "P.B.1.00025" };
const MEET_SE = { H: "P.B.1.00027", B: "P.B.1.00028", L: "P.B.1.00029" };

const bundle = (sku: string, name: string, mains: string[], accessories: Array<string | [string, number]>, note: string | null = null): CatalogBundle => ({
  sku,
  name,
  state: note ? "pending" : "auto",
  note,
  items: [...mains.map((code) => ({ code, qty: 1, role: "main" as const })), ...accessories.map((a) => ({ code: typeof a === "string" ? a : a[0], qty: typeof a === "string" ? 1 : a[1], role: "accessory" as const }))],
});
const byColor = (codes: typeof MEET_2, make: (letter: string, code: string) => CatalogBundle) => Object.entries(codes).map(([letter, code]) => make(letter, code));
const GUESSED = "配件照同名的 Meet SE 套装填，第二台默认灰色";
const DUAL_B: Array<string | [string, number]> = [FLOOR, TRIPOD, REMOTE, [CABLE_5M, 2]];

const bundles: CatalogBundle[] = [
  ...byColor(MEET_2, (x, code) => bundle(`M2Z5M/${x}`, "麦克风套装", [code], [TRIPOD, CABLE_5M, VOX])),
  ...byColor(MEET_SE, (x, code) => bundle(`MSZ5M/${x}`, "麦克风套装", [code], [TRIPOD, CABLE_5M, VOX])),
  bundle("MFZ5M", "麦克风套装", ["P.B.1.00041"], [TRIPOD, CABLE_5M, VOX]),
  bundle("T3Y5M", "麦克风套装", [T3], [REMOTE, CABLE_5M, VOX_SE]),
  bundle("T3LY5M", "麦克风套装", [T3L], [REMOTE, CABLE_5M, VOX_SE]),
  bundle("T2Y5M", "麦克风套装", [T2], [REMOTE, CABLE_5M, VOX]),
  bundle("T2LY5M", "麦克风套装", [T2L], [REMOTE, CABLE_5M, VOX]),
  bundle("TSY5M", "麦克风套装", [TSE], [REMOTE, CABLE_5M, VOX]),
  bundle("T2RC", "遥控套装", [T2], [REMOTE]),
  bundle("T2LRC", "遥控套装", [T2L], [REMOTE]),
  bundle("TSERC", "遥控套装", [TSE], [REMOTE]),
  bundle("TAIL2Y", "遥控套装", ["P.B.4.00008"], [TAIL_REMOTE]),
  bundle("TAILAIRY", "遥控套装", ["P.B.4.00001"], [TAIL_REMOTE]),
  ...byColor(MEET_2, (x, code) => bundle(`SP-ME2/${x}`, "竖屏直播套装", [code], [BALL, TRIPOD, CABLE_5M])),
  ...byColor(MEET_SE, (x, code) => bundle(`SP-MSE/${x}`, "竖屏直播套装", [code], [BALL, TRIPOD, CABLE_5M])),
  ...([["SP-T3", T3], ["SP-T3L", T3L], ["SP-T2", T2], ["SP-T2L", T2L], ["SP-TSE", TSE]] as const).map(([sku, code]) => bundle(sku, "竖屏直播套装", [code], [BALL, TRIPOD, CABLE_5M, REMOTE])),
  ...byColor(MEET_2, (x, code) => bundle(`ZUHE-M2-${x}`, "自由组合套装", [code], [TRIPOD, CABLE_5M])),
  ...byColor(MEET_SE, (x, code) => bundle(`ZUHE-MSE-${x}`, "自由组合套装", [code], [TRIPOD, CABLE_5M])),
  bundle("T2L+MSA", "双机位套装 A", [T2L, MEET_SE.H], []),
  bundle("T2L+MSB", "双机位套装 B", [T2L, MEET_SE.H], DUAL_B),
  bundle("T2L+M2A", "双机位套装 A", [T2L, MEET_2.H], [], GUESSED),
  bundle("T2L+M2B", "双机位套装 B", [T2L, MEET_2.H], DUAL_B, GUESSED),
];

/** 只有清单里已经有这一行时才归成旧编码，没有就不新建：它们本来就是套装的短编码，由套装表来认 */
const existingOnly = ["T3Y5M", "T3LY5M", "T2Y5M", "T2LY5M", "TSY5M"];

export const OBSBOT_CATALOG: Catalog = { products, bundles, existingOnly };
