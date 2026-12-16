// 卖家 SKU 的建议产品（API-KB-046）：线索唯一、明确时才给，供管理员核对，不自动保存。纯计算，不碰数据库。
// 线索是产品的物料编码、官方名称、别名：按非字母数字切成词（不分大小写、全半角），整词连续出现在卖家 SKU 或商品标题里才算命中，
// 所以 Tiny 不会命中 Tiny2，TL2 不会命中 TL2B，Falcon 不会命中 Falconry。

export type SuggestVia = "code" | "name" | "alias";
export type Suggestion = { productId: string; via: SuggestVia };
type Clue = { productId: string; via: SuggestVia; firm: boolean };
/** longer：两个词以上的线索，它自己和它的每一段开头（Tiny 2 Lite 的 Tiny 2、Tiny 2 Lite）各属于哪些产品 */
export type SuggestIndex = { clues: Map<string, Clue[]>; maxWords: number; longer: Map<string, string[]> };

/** 少于 3 个字符的线索不参与（同识别买家文字里的产品时的下限） */
const MIN_CHARS = 3;
/** 能单独作为建议依据的线索至少几个字符 */
const FIRM_CHARS = 4;
/** 同一个产品被几种线索命中时报哪一种 */
const RANK: Record<SuggestVia, number> = { code: 0, name: 1, alias: 2 };

/** 词首的组合记号去掉：紧贴在表情符号后面的词会带上表情的变体选择符，不去掉就和线索对不上 */
const words = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .map((x) => x.replace(/^\p{M}+/u, ""))
    .filter(Boolean);

/**
 * 能单独作为建议依据的线索：至少 4 个字符，并且是两个词以上（Tail Air、Tiny 2、TL2-B），或一个同时含字母和数字的词（TINY2）。
 * 单个纯字母或纯数字的词（Tiny、2024）太常见，出现在更长的文字里只用来发现冲突；整段文字就是这个词的情形见 suggestProduct
 */
const firm = (w: string[]) => w.join("").length >= FIRM_CHARS && (w.length > 1 || (/\p{L}/u.test(w[0]) && /\p{N}/u.test(w[0])));

export function buildSuggestIndex(products: Array<{ id: string; code: string; name: string; aliases: string[] }>): SuggestIndex {
  const clues = new Map<string, Clue[]>();
  const longer = new Map<string, string[]>();
  let maxWords = 0;
  const add = (productId: string, via: SuggestVia, text: string) => {
    const w = words(text);
    if (w.join("").length < MIN_CHARS) return;
    const key = w.join(" ");
    clues.set(key, [...(clues.get(key) ?? []), { productId, via, firm: firm(w) }]);
    maxWords = Math.max(maxWords, w.length);
    let head = w[0];
    for (const x of w.slice(1)) {
      head += ` ${x}`;
      longer.set(head, [...(longer.get(head) ?? []), productId]);
    }
  };
  for (const p of products) {
    add(p.id, "code", p.code);
    add(p.id, "name", p.name);
    for (const a of p.aliases) add(p.id, "alias", a);
  }
  return { clues, maxWords, longer };
}

/**
 * texts 的第一项是卖家 SKU，后面是它的商品标题；variantProductIds 是同一平台商品下各规格已经对应到的产品。
 * 命中的产品恰好一个、依据够明确、同商品的其他规格也没有对到别的产品时才给建议；
 * 命中多个产品（标题里同时有 Tiny 和 Tiny 2，或两个产品叫同一个名字）一律不猜
 */
export function suggestProduct(index: SuggestIndex, texts: string[], variantProductIds: string[] = []): Suggestion | null {
  const found = new Map<string, SuggestVia | null>();
  for (const [t, text] of texts.entries()) {
    const w = words(text);
    // 整段文字只有一个词、至少 4 个字符时，和它相等的线索在两种情形下也当依据：
    // 这个词含汉字（中文不靠空格分词，一个词就可能是完整的名称，如「石英灯王」）；
    // 或者这段文字是商品标题、线索是官方名称（标题就叫 Falcon）。卖家 SKU 是单个英文词时不算，MINI、PRO 这类多是规格代号；
    // 单个英文词的别名、编码也不算。标题更长的（石英灯王 黑色、Falcon Pro）不在此列
    const whole = w.length === 1 && w[0].length >= FIRM_CHARS ? w[0] : "";
    const han = /\p{Script=Han}/u.test(whole);
    const named = t > 0 && /\p{L}/u.test(whole);
    for (let i = 0; i < w.length; i++) {
      let key = "";
      for (let n = 1; n <= index.maxWords && i + n <= w.length; n++) {
        key = n === 1 ? w[i] : `${key} ${w[i + n - 1]}`;
        const hits = index.clues.get(key);
        if (!hits) continue;
        // 线索后面紧跟的词说明这多半是另一个型号时，这次命中只算冲突，不当依据：
        // 紧跟一个数字（线索是 Tiny，标题写的是 Tiny 2）；或者接上它正好是别的产品更长线索的开头
        //（清单里既有 Tiny 2 又有 Tiny 2 Lite 4K，标题写的是 Tiny 2 Lite AI）
        const next = w[i + n] ?? "";
        const numbered = /^\p{N}+$/u.test(next);
        const family = next ? (index.longer.get(`${key} ${next}`) ?? []) : [];
        for (const c of hits) {
          const clear = !numbered && !family.some((id) => id !== c.productId) && (c.firm || han || (named && c.via === "name"));
          const via = clear ? c.via : null;
          const cur = found.get(c.productId) ?? null;
          found.set(c.productId, cur && (!via || RANK[cur] <= RANK[via]) ? cur : via);
        }
      }
    }
  }
  if (found.size !== 1) return null;
  const [[productId, via]] = found;
  if (!via || variantProductIds.some((id) => id !== productId)) return null;
  return { productId, via };
}
