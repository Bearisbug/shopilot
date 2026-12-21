import { parseMarkdownIntoBlocks } from "streamdown";

// 助手回答交给 Streamdown 之前的处理（移植自 Mimicset AI chat 模板的 answer-markdown.ts，去掉数学公式、脚注、提示块）。
// 回答还在写时，末尾凡是再来几个字就可能变样的部分先压住：没写完的围栏、标题记号、列表记号、分隔线、引用记号、
// 方括号没闭合的链接、表格在表头下那行横线写完之前、行尾的 * _ ~ ` 记号。等它定下来再显示，页面上不会先闪出原文再变成格式。

/** 回答还在写（open）时，只给能定下来的部分 */
export function prepare(text: string, open: boolean): string {
  return open ? text.slice(0, settle(text)) : text;
}

/* ---------- 代码：这里的规则都不碰代码 ---------- */

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

type Piece = { text: string; code: boolean };

/** 最近几段文字的切分结果：每出一个字同一段文字要读好几遍 */
const splits = new Map<string, Piece[]>();
const SPLITS = 8;

/** 把文字切成围栏代码和其余部分；没闭合的围栏一直算到末尾 */
function fences(text: string): Piece[] {
  const known = splits.get(text);
  if (known) return known;
  const pieces: Piece[] = [];
  let open: string | null = null;
  let at = 0;
  let start = 0;
  for (const line of text.split(/(?<=\n)/)) {
    const found = FENCE.exec(line.replace(/\n$/, ""));
    if (open === null) {
      // 反引号围栏的语言名里不能有反引号，否则是行内代码
      if (found && !(found[1][0] === "`" && found[2].includes("`"))) {
        if (at > start) pieces.push({ text: text.slice(start, at), code: false });
        open = found[1];
        start = at;
      }
    } else if (found && found[1][0] === open[0] && found[1].length >= open.length && !found[2].trim()) {
      pieces.push({ text: text.slice(start, at + line.length), code: true });
      open = null;
      start = at + line.length;
    }
    at += line.length;
  }
  if (at > start) pieces.push({ text: text.slice(start), code: open !== null });
  splits.set(text, pieces);
  if (splits.size > SPLITS) splits.delete(splits.keys().next().value!);
  return pieces;
}

/* ---------- 回答还在写时压住的末尾 ---------- */

/** 正在写的最后一行，只有这些时整行先压住 */
const TAIL = [
  // 围栏开头、标题记号
  /^ {0,3}(`{1,2}|~{1,2})$/,
  /^ {0,3}#{1,6}[ \t]*$/,
  // 后面还没字的列表记号、正在写的任务框
  /^\s*([-*+]|\d{1,9}[.)]?)\s*$/,
  /^\s*([-*+]|\d{1,9}[.)])\s+\[[ xX]?\]?\s*$/,
  // 分隔线或标题下划线
  /^ {0,3}([-*_=])[ \t]*(\1[ \t]*)*$/,
  // 引用记号
  /^\s*>\s*(\[!?\w*\]?)?$/,
  // 方括号还没闭合的链接或链接定义
  /^ {0,3}\[[^\]\n]*(\]:?\s*)?$/,
  // 链接定义，整行写完之前
  /^ {0,3}\[(?!\^)[^\]\n]+\]:/,
  // HTML，整行写完之前
  /^ {0,3}<[^\n]*$/,
];

/** 表格表头下那行横线 */
const DASHES = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** 回答还在写时能显示到哪 */
function settle(text: string): number {
  const pieces = fences(text);
  const last = pieces.at(-1);
  if (!last) return 0;
  const start = text.length - last.text.length;
  const lineStart = text.lastIndexOf("\n") + 1;
  const tail = text.slice(lineStart);
  if (last.code) {
    // 开头那行（语言名可能还没写完）；或正在写的收尾围栏，否则会先当代码显示出来
    if (lineStart <= start) return start;
    return /^ {0,3}(`+|~+)$/.test(tail) ? lineStart : text.length;
  }

  let cut = text.length;
  const hold = (at: number) => (cut = Math.min(cut, at));
  if (TAIL.some((line) => line.test(tail))) hold(lineStart);
  // 末尾的强调、代码、链接记号：可能是开头，也可能是收尾
  const marks = /(?:[*_~`]+|!?\[)$/.exec(text);
  if (marks) hold(marks.index);

  // 表格等表头下那行横线写完才显示，之前读出来是一行文字
  const lines = last.text.split("\n");
  let row = lines.length - 1;
  if (lines[row] === "") row--;
  let dashes = false;
  for (; row >= 0 && /^ {0,3}\|/.test(lines[row]); row--) if (row < lines.length - 1 && DASHES.test(lines[row])) dashes = true;
  if (row < lines.length - 1 && /^ {0,3}\|/.test(lines[row + 1]) && !dashes) hold(start + lines.slice(0, row + 1).join("\n").length + (row >= 0 ? 1 : 0));
  return cut;
}

/**
 * 给 remend 用（Streamdown 读之前先把末尾没闭合的记号补上）。remend 按英文规则配对 * 和 ~，紧挨中文标点时
 * （如 **注意：**这）会把已闭合的当成没闭合，于是后面什么都不补。这一步在它之后，补上最后一行里没闭合的。
 */
export const closeEmphasis = {
  name: "close-emphasis",
  priority: 1000,
  handle(text: string) {
    const last = fences(text).at(-1);
    if (!last || last.code) return text;
    const from = Math.max(text.lastIndexOf("\n") + 1, text.length - last.text.length);
    // 行内代码里的 * 和 ~ 不算
    const line = text.slice(from).replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, (span) => "x".repeat(span.length));
    const open: string[] = [];
    for (const run of line.matchAll(/(?<!\\)(\*{1,3}|~~)/g)) {
      const before = line[run.index - 1] ?? " ";
      const after = line[run.index + run[0].length] ?? " ";
      if (/\S/.test(before) && open.at(-1) === run[0]) open.pop();
      // 两个字母或数字之间的不算，如 2**10
      else if (/\S/.test(after) && !(/[A-Za-z0-9]/.test(before) && /[A-Za-z0-9]/.test(after))) open.push(run[0]);
    }
    if (!open.length) return text;
    const end = text.trimEnd().length;
    return text.slice(0, end) + open.reverse().join("") + text.slice(end);
  },
};

/* ---------- 分块 ---------- */

const LINK_DEFINITION = /^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S.*$/;

/**
 * 把回答切成 Streamdown 逐块绘制的块。链接定义先取出来，再补到每个带方括号的块后面：留在原处会让 Streamdown
 * 把整段回答当成一块，每出一个字都整段重画。
 */
export function blocks(markdown: string): string[] {
  const definitions: string[] = [];
  const body = fences(markdown)
    .map(({ text, code }) =>
      code
        ? text
        : text
            .split("\n")
            .filter((line) => !(LINK_DEFINITION.test(line) && definitions.push(line.trim())))
            .join("\n"),
    )
    .join("");
  const split = parseMarkdownIntoBlocks(body);
  if (!definitions.length) return split;
  const tail = `\n\n${definitions.join("\n")}\n`;
  // 没闭合的围栏后面不补：会被当成代码
  return split.map((block) => (block.includes("[") && !fences(block).at(-1)?.code ? block.replace(/\s*$/, "") + tail : block));
}
