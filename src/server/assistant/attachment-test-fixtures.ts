// 助手附件测试用的样例文件：在内存里现做 PNG、Excel（xlsx、xls）、Word、PDF，不进仓库二进制文件。
import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as XLSX from "xlsx";

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAEUlEQVR4nGP8z8Dwn4GBgQEAHgICAZlHIC4AAAAASUVORK5CYII=", "base64");

export function xlsxFixture(bookType: "xlsx" | "biff8" = "xlsx", rows = 3): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["订单号", "原因"], ...Array.from({ length: rows }, (_, i) => [`VD${1000 + i}`, i === 0 ? "尺码不对" : "其他"])]), "退货");
  return XLSX.write(wb, { type: "buffer", bookType }) as Buffer;
}

export function docxFixture(): Buffer {
  const body = `<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>退货政策</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">7 天内 &amp; 未拆封</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
  return Buffer.from(zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(body) }));
}

export async function pdfFixture(text: string | null): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  if (text) page.drawText(text, { x: 20, y: 100, size: 14, font: await doc.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await doc.save());
}
