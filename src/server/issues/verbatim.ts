// 核对模型抄回来的买家原话（FLOW-VOC）：必须在买家消息里逐字找得到，返回消息里的那一段；从原话里认出系统、固件、连接方式。纯函数。
import { ISSUE_CONDITION_KINDS, type IssueCondition } from "@/contracts/issues";

const flat = (s: string) => s.normalize("NFC").replace(/\s+/gu, " ").trim();
/** 手机号、单号、邮箱、网址：带这些的一段不存 */
const PRIVATE = /\d(?:[\s-]?\d){6,}|\S+@\S+|https?:\/\/|www\./iu;

/** 只放过空白和大小写的差别；找不到、太长或带个人信息时为 null。前后截在词中间（只抄了半个词）也不算 */
export function verbatim(quote: string, texts: string[], max: number): string | null {
  const q = flat(quote);
  if (!q || [...q].length > max || PRIVATE.test(q)) return null;
  for (const raw of texts) {
    const t = flat(raw);
    const lower = t.toLowerCase();
    // 少数字符转小写后长度会变，位置对不上，只按原样找
    const same = lower.length === t.length;
    const needle = same ? q.toLowerCase() : q;
    const hay = same ? lower : t;
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
      if (cut(hay[at - 1], needle[0]) || cut(needle.at(-1), hay[at + needle.length])) continue;
      return t.slice(at, at + needle.length);
    }
  }
  return null;
}
/** 两边都是拉丁字母或数字：从词中间切开了 */
const WORD = /[\p{Script=Latin}\p{N}]/u;
const cut = (a: string | undefined, b: string | undefined) => Boolean(a && b && WORD.test(a) && WORD.test(b));

const SYSTEMS: Array<[RegExp, string]> = [
  [/chrome ?(?:os|book)/i, "ChromeOS"],
  [/\b(?:iphone|ipad|ios|ipados)\b|苹果手机|蘋果手機/i, "iPhone、iPad"],
  [/\b(?:mac|macbook|macos|imac|os ?x)\b|苹果电脑|蘋果電腦/i, "Mac"],
  [/\b(?:windows|win ?(?:7|8|10|11))\b/i, "Windows"],
  [/\bandroid\b|安卓/i, "安卓"],
  [/\b(?:linux|ubuntu)\b/i, "Linux"],
];
const CONNECTIONS: Array<[RegExp, string]> = [
  [/\b(?:hub|dock|docking|dongle)\b|扩展坞|擴展塢|转接|轉接|分线器/i, "扩展坞或转接头"],
  [/bluetooth|蓝牙|藍牙|บลูทูธ/i, "蓝牙"],
  [/wi-?fi|无线网|無線網|ไวไฟ/i, "Wi-Fi"],
  [/hdmi/i, "HDMI"],
  [/\b(?:usb|type-?c)\b|数据线|數據線/i, "USB 直连"],
];

/** 原话 → 归一的写法；认不出具体是什么的不算 */
export function conditionOf(kind: unknown, quote: string): Pick<IssueCondition, "kind" | "name"> | null {
  const k = ISSUE_CONDITION_KINDS.find((x) => x === kind);
  if (!k) return null;
  if (k === "firmware") {
    const v = quote.match(/\d+(?:\.\d+)+/)?.[0];
    return v ? { kind: k, name: `固件 ${v}` } : null;
  }
  const name = (k === "system" ? SYSTEMS : CONNECTIONS).find(([re]) => re.test(quote))?.[1];
  return name ? { kind: k, name } : null;
}
