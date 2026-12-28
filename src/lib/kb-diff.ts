// 两条内容的差异（REQ-KB-021）：型号与数字按「另一边有没有」标，其余文字按最长公共子序列标。检查页左右对比与服务端给建议前的核对共用

/** 型号的写法：英文名 + 数字（Tiny 2、Tail2 Lite）或英文名 + 版本词（Tail Air、Tiny SE）；接口与协议的版本号不算型号 */
const SUFFIX = "lite|pro|max|mini|plus|ultra|air|se|adv|ndi|flip";
const MODEL = new RegExp(`(?<![A-Za-z])(?!(?:usb|hdmi|type|class|version|ver|wifi|bluetooth|bt|qc|pd|ip|iso|sd|dp|ac|dc|or|and|for|with|the|to|in|on|at|of|is|vs)(?![A-Za-z]))[A-Za-z]{2,}[ ]?(?:(?:air[ ]?)?\\d{1,3}(?![\\d.,]*\\d)(?!\\s*(?:mm|cm|kg|fps|gb|tb|w|v|k|p|°|%|倍|米|年|天|元|寸)(?![A-Za-z]))|(?:${SUFFIX})(?![A-Za-z]))(?:[ ]?(?:${SUFFIX})(?![A-Za-z]))*`, "gi");
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export function modelsIn(text: string): string[] {
  return [...new Set([...text.matchAll(MODEL)].map((m) => norm(m[0])))];
}

const CN: Record<string, string> = { 一: "1", 两: "2", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9" };
const NUM = /(?<![A-Za-z\d.])(?:[-−]?\d+(?:[.,/]\d+)*(?!\d|[.,/]\d|\s*(?:个(?!月|小时|工作日)|轴))(?:\s*(?:(?:°C|°\/s|°|%|万|倍|年|天|米|寸|英寸|小时|分钟|元)|(?:fps|mm|cm|µm|nm|Mbps|GB|TB|K|P|g|W|V|A|x)(?![A-Za-z\d])))?)|[一两二三四五六七八九](?=年|天|倍|个月|小时)/gi;
const numKey = (s: string) => CN[s] ?? /\d+(?:[.,/]\d+)*/.exec(s)?.[0] ?? s;

/** key：型号或数字，只有这一边有；word：其他不同的字；same：两边都有 */
export type Bit = { text: string; mark: "same" | "word" | "key" };
type Tok = { text: string; key: string; kind: "model" | "num" | "char" };

function tokens(s: string): Tok[] {
  const hits: Array<{ at: number; text: string; kind: "model" | "num" }> = [];
  for (const m of s.matchAll(MODEL)) hits.push({ at: m.index, text: m[0], kind: "model" });
  for (const m of s.matchAll(NUM)) if (!hits.some((h) => h.kind === "model" && m.index >= h.at && m.index < h.at + h.text.length)) hits.push({ at: m.index, text: m[0], kind: "num" });
  hits.sort((a, b) => a.at - b.at);
  const out: Tok[] = [];
  const plain = (t: string) => {
    for (const w of t.match(/[A-Za-z][A-Za-z&'-]*|\s+|[\s\S]/gu) ?? []) out.push({ text: w, key: norm(w), kind: "char" });
  };
  let i = 0;
  for (const h of hits) {
    if (h.at < i) continue;
    plain(s.slice(i, h.at));
    out.push({ text: h.text, key: h.kind === "model" ? norm(h.text) : numKey(h.text), kind: h.kind });
    i = h.at + h.text.length;
  }
  plain(s.slice(i));
  return out;
}

const QUIET = /^[\s，。、；：！？,.;:!?（）()【】“”"'~\-—*]*$/;

export function diffText(a: string, b: string): [Bit[], Bit[]] {
  const x = tokens(a);
  const y = tokens(b);
  const w = y.length + 1;
  const t = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = x[i].key === y[j].key ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const sameX = new Set<number>();
  const sameY = new Set<number>();
  for (let i = 0, j = 0; i < x.length && j < y.length; ) {
    if (x[i].key === y[j].key) {
      sameX.add(i++);
      sameY.add(j++);
    } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  const bits = (list: Tok[], same: Set<number>, other: Tok[]): Bit[] => {
    const have = new Set(other.filter((o) => o.kind !== "char").map((o) => o.key));
    const out: Bit[] = [];
    list.forEach((k, i) => {
      const mark = k.kind !== "char" ? (have.has(k.key) ? "same" : "key") : same.has(i) || QUIET.test(k.text) ? "same" : "word";
      const last = out.at(-1);
      if (last?.mark === mark && mark !== "key") last.text += k.text;
      else out.push({ text: k.text, mark });
    });
    return out;
  };
  return [bits(x, sameX, y), bits(y, sameY, x)];
}

/** models：两边写的型号，不一样时才有；numbers：只有一边有的数字；buttons：两边让按的键，都写了又没有一个相同时才有；far：回复重合不到四成 */
export type PairFacts = { models: [string[], string[]] | null; numbers: [string[], string[]]; buttons: [string[], string[]] | null; far: boolean };
type Facing = { kind: "qa" | "card"; questions: string[]; name: string; answer: string; conditions: string[]; products: string[] };

const numbersOnly = (bits: Bit[]) => [...new Set(bits.filter((b) => b.mark === "key" && modelsIn(b.text).length === 0).map((b) => b.text.trim()))];

/** 正文里让买家按的键：「长按电源键」「按一次电池按键」→ 电源键、电池键 */
const buttonsIn = (s: string) => [...new Set([...s.matchAll(/(?:按下|按住|按|双击)(?:一次|一下|两次|两下)?[「“\s]*([^\s，。、；：「」“”按键钮]{1,6})(?:按键|按钮|键)/g)].map((m) => `${m[1]}键`))];

export function pairFacts(kind: "qa" | "card", a: Omit<Facing, "kind">, b: Omit<Facing, "kind">): PairFacts {
  const head = (x: Omit<Facing, "kind">) => (kind === "qa" ? x.questions.join(" ") : x.name);
  // 产品是商户自己标的，名字里常带品牌：和文字里写的型号对得上就用文字里的写法，免得同一款认成两款
  const models = (x: Omit<Facing, "kind">) => {
    const text = modelsIn(head(x));
    const tagged = x.products.flatMap((p) => modelsIn(p).slice(-1)).filter((p) => !text.some((t) => p.endsWith(t) || t.endsWith(p)));
    return [...new Set([...text, ...tagged])].sort();
  };
  const [ma, mb] = [models(a), models(b)];
  const [da, db] = diffText(kind === "qa" ? a.answer : a.name, kind === "qa" ? b.answer : b.name);
  const [ba, bb] = [buttonsIn(a.answer), buttonsIn(b.answer)];
  const len = (bits: Bit[], all: boolean) => bits.reduce((n, x) => n + (all || x.mark === "same" ? x.text.length : 0), 0);
  const total = len(da, true) + len(db, true);
  return {
    models: ma.length && mb.length && ma.join() !== mb.join() ? [ma.map(modelLabel), mb.map(modelLabel)] : null,
    numbers: [numbersOnly(da), numbersOnly(db)],
    buttons: ba.length && bb.length && !ba.some((x) => bb.includes(x)) ? [ba, bb] : null,
    far: kind === "qa" && total > 0 && (len(da, false) + len(db, false)) / total < 0.4,
  };
}

/** tiny2lite → Tiny 2 Lite */
function modelLabel(m: string): string {
  return m
    .replace(/(\d+)/g, " $1 ")
    .replace(new RegExp(`(?<=[a-z ])(${SUFFIX})(?=$| )`, "g"), " $1")
    .trim()
    .split(/\s+/)
    .map((w) => (/^(se|adv|ndi)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

/** 文字里的型号和数字，看外语版时逐个对 */
export function keyFacts(text: string): string[] {
  return [...new Set(tokens(text).filter((t) => t.kind !== "char").map((t) => t.text.trim()))];
}

/** 不分大小写和标点去重，保留先出现的写法 */
export function uniqText(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = s.toLowerCase().replace(/[\s\p{P}]/gu, "") || s;
    return !seen.has(k) && !!seen.add(k);
  });
}

type Conditions = { conditions: string[]; conditionMode: "all" | "any" };
/** 「全部满足」的几条并成一句，才能和另一张卡的条件放进「满足任一」里 */
const asAny = (c: Conditions) => (c.conditionMode === "all" && c.conditions.length > 1 ? [c.conditions.map((x) => x.replace(/[；;。]+$/, "")).join("；并且")] : c.conditions);
/** 两张卡合并后的调用条件（RULE-KB-015），合并后按「满足任一」算；服务端执行与页面预览同一份 */
export const mergeConditions = (keep: Conditions, other: Conditions) => uniqText([...asAny(keep), ...asAny(other)]);

const COUNTRY: Record<string, string> = { MY: "马来西亚", TH: "泰国", VN: "越南", PH: "菲律宾", SG: "新加坡", ID: "印尼" };
export const countries = (list: string[]) => list.map((m) => COUNTRY[m] ?? m).join("、");
