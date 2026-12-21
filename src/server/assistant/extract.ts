// 悬浮助手附件的类型核对与文字提取（DESIGN §8「悬浮助手」附件）：类型按文件内容认，扩展名只用来分组；
// 图片只读尺寸，文本类直接解码（UTF-8，不是就按 GB18030），Excel 用 SheetJS，Word 解压后读 document.xml，PDF 用 pdfium 读文字层。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFiumLibrary } from "@hyzyla/pdfium";
import { unzipSync } from "fflate";
import * as XLSX from "xlsx";
import { ASSISTANT_ATTACH, ASSISTANT_TYPES_TEXT, type AssistantFileExt } from "@/contracts/assistant";
import { imageInfo } from "@/server/files/image";
import { Problem } from "@/server/http/problem";

export type Sniffed = { kind: "image"; format: "png" | "jpg" | "webp" | "gif"; mime: string; width: number | null; height: number | null } | { kind: "file"; format: AssistantFileExt; mime: string };

/** 解压时单个条目最多这么大，防压缩炸弹 */
const UNZIP_MAX = 50 * 1024 * 1024;
/** 入库的提取文字最多这么多字（带进提示词时再按 ASSISTANT_ATTACH.textChars 截） */
const STORE_CHARS = 60_000;

const MIME: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

const mismatch = (ext: string) => new Problem("unsupported-type", { detail: `文件内容和扩展名 .${ext} 对不上，或者文件坏了。能附的有：${ASSISTANT_TYPES_TEXT}。`, code: "content_mismatch" });

/** 不是 UTF-8 时按 GB18030 解（国内 Excel 另存的 CSV 常见）；含 NUL 字节的不算文本 */
function decodeText(b: Uint8Array): string | null {
  if (b.subarray(0, 8192).includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(b);
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: true }).decode(b);
    } catch {
      return null;
    }
  }
}

function zipHas(b: Uint8Array, entry: string): boolean {
  let found = false;
  try {
    unzipSync(b, {
      filter: (f) => {
        if (f.name === entry) found = true;
        return false;
      },
    });
  } catch {
    return false;
  }
  return found;
}

/** 按内容认类型：扩展名是图片的，内容得是 PNG、JPG、WebP 或 GIF；其余扩展名，内容得是那一类 */
export function sniff(ext: AssistantFileExt, b: Buffer): Sniffed {
  if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "gif") {
    const img = imageInfo(b);
    if (img) return { kind: "image", format: img.ext, mime: img.mime, width: img.width || null, height: img.height || null };
    if (b.length >= 10 && (b.toString("ascii", 0, 6) === "GIF87a" || b.toString("ascii", 0, 6) === "GIF89a")) return { kind: "image", format: "gif", mime: "image/gif", width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    throw mismatch(ext);
  }
  const ok =
    ext === "pdf"
      ? b.toString("latin1", 0, 1024).includes("%PDF-")
      : ext === "docx"
        ? b[0] === 0x50 && b[1] === 0x4b && zipHas(b, "word/document.xml")
        : ext === "xlsx"
          ? b[0] === 0x50 && b[1] === 0x4b && zipHas(b, "xl/workbook.xml")
          : ext === "xls"
            ? [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => b[i] === v)
            : decodeText(b) !== null;
  if (!ok) throw mismatch(ext);
  return { kind: "file", format: ext, mime: MIME[ext] };
}

const g = globalThis as unknown as { __pdfium?: Promise<PDFiumLibrary> };
function pdfium(): Promise<PDFiumLibrary> {
  g.__pdfium ??= readFile(path.join(process.cwd(), "node_modules/@hyzyla/pdfium/dist/pdfium.wasm")).then((wasm) =>
    PDFiumLibrary.init({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer }),
  );
  return g.__pdfium;
}

const unreadable = (detail: string) => new Problem("validation", { detail, code: "attachment_unreadable" });

const XML_ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : XML_ENTITY[e.toLowerCase()]));

/** Word：段落换行、单元格用 | 隔开、制表符照留；只取正文 document.xml */
export function docxText(b: Uint8Array): string {
  let xml: Uint8Array | undefined;
  try {
    xml = unzipSync(b, { filter: (f) => f.name === "word/document.xml" && f.originalSize <= UNZIP_MAX })["word/document.xml"];
  } catch {
    xml = undefined;
  }
  if (!xml) throw unreadable("这份 Word 文档打不开，可能已损坏或加了密码。");
  return unescapeXml(
    new TextDecoder()
      .decode(xml)
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (cell) => `${cell.replace(/<\/w:p>/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()} | `)
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/ \| (\n|$)/g, "$1")
    .replace(/\n{3,}/g, "\n\n");
}

/** Excel：每张工作表一段，表头写表名，行按 CSV 拼；每张最多读 sheetRows 行，多出的记进 cut */
export function sheetText(b: Uint8Array): { text: string; more: boolean } {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(b, { type: "buffer", sheetRows: ASSISTANT_ATTACH.sheetRows, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false, password: "" } as XLSX.ParsingOptions);
  } catch {
    throw unreadable("这份表格打不开，可能已损坏或加了密码。");
  }
  let more = false;
  const parts = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    if (ws["!fullref"] && ws["!ref"] && ws["!fullref"] !== ws["!ref"]) more = true;
    const csv = XLSX.utils.sheet_to_csv(ws, { blankrows: false }).trim();
    return csv ? `## 工作表：${name}\n${csv}` : "";
  }).filter(Boolean);
  return { text: parts.join("\n\n"), more };
}

/** PDF：按页读文字层，最多 pdfPages 页；没有文字层（扫描件）时拒收，请用户截图 */
export async function pdfText(b: Uint8Array): Promise<{ text: string; more: boolean }> {
  const lib = await pdfium();
  let doc;
  try {
    doc = await lib.loadDocument(b);
  } catch {
    throw unreadable("这份 PDF 打不开，可能加了密码或已损坏。");
  }
  try {
    const count = doc.getPageCount();
    const pages: string[] = [];
    for (let i = 0; i < Math.min(count, ASSISTANT_ATTACH.pdfPages); i++) {
      const t = doc.getPage(i).getText().replace(/\r\n?/g, "\n").trim();
      if (t) pages.push(count > 1 ? `## 第 ${i + 1} 页\n${t}` : t);
    }
    if (!pages.length) throw unreadable("这份 PDF 里读不出文字，可能是扫描件。可以截图后粘贴进来。");
    return { text: pages.join("\n\n"), more: count > ASSISTANT_ATTACH.pdfPages };
  } finally {
    doc.destroy();
  }
}

/** 提取文字：返回入库的文字（截到 STORE_CHARS）与提取到的总字数；超出读取范围（页数、行数）时 chars 记为截断后的字数加一，表示还有 */
export async function extractText(format: AssistantFileExt, b: Buffer): Promise<{ text: string; chars: number }> {
  let text: string;
  let more = false;
  if (format === "docx") text = docxText(b);
  else if (format === "xlsx" || format === "xls") ({ text, more } = sheetText(b));
  else if (format === "pdf") ({ text, more } = await pdfText(b));
  else text = (decodeText(b) ?? "").replace(/^\uFEFF/, "");
  text = text.replace(/\r\n?/g, "\n").trim();
  if (!text) throw unreadable("这个文件里没有读到文字。");
  const chars = [...text];
  return { text: chars.slice(0, STORE_CHARS).join(""), chars: chars.length + (more ? 1 : 0) };
}
