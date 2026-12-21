// 助手附件在浏览器里的规则（DESIGN §8「悬浮助手」附件）：选进来的文件先按类型、大小、数量挑一遍，截图改个好认的名字。
import { ASSISTANT_ATTACH, ASSISTANT_TYPES_TEXT, assistantExt } from "@/contracts/assistant";

const nf = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
export const formatSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${nf.format(n / 1024)} KB` : `${nf.format(n / 1024 / 1024)} MB`);
const MB = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/** 剪贴板里的截图都叫 image.png：换成带时间的名字，好在对话里认 */
export function pastedName(f: File, now = new Date()): string {
  if (!/^image\.(png|jpe?g|gif|webp)$/i.test(f.name)) return f.name;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `截图 ${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.${f.name.split(".").pop()!.toLowerCase()}`;
}

/** 选进来的文件先在本地挑一遍：类型、单个大小、数量、合计大小；挑掉的用一句话说明 */
export function pickFiles(files: File[], current: { size: number; status: string }[]): { take: File[]; notice: string | null } {
  const notes: string[] = [];
  const take: File[] = [];
  let count = current.length;
  let total = current.reduce((s, a) => s + (a.status === "error" ? 0 : a.size), 0);
  for (const f of files) {
    if (!assistantExt(f.name)) {
      notes.push(`「${f.name}」这种文件附不了，能附的有：${ASSISTANT_TYPES_TEXT}`);
      continue;
    }
    if (f.size > ASSISTANT_ATTACH.fileBytes) {
      notes.push(`「${f.name}」超过 ${MB(ASSISTANT_ATTACH.fileBytes)}`);
      continue;
    }
    if (count >= ASSISTANT_ATTACH.maxCount) {
      notes.push(`一次最多附 ${ASSISTANT_ATTACH.maxCount} 个`);
      break;
    }
    if (total + f.size > ASSISTANT_ATTACH.totalBytes) {
      notes.push(`合计不能超过 ${MB(ASSISTANT_ATTACH.totalBytes)}`);
      break;
    }
    count += 1;
    total += f.size;
    take.push(f);
  }
  return { take, notice: notes.length ? `${notes.join("；")}。` : null };
}
