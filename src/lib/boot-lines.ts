/* 加载页上轮着出的话。默认值对所有人生效；/design-system#config 里改的存在这台浏览器，
   另写一份 cookie：加载页随首屏 HTML 到，比脚本早，只有服务器能把改过的话写进去 */

export const BOOT_LINES: readonly string[] = ["六个站点的买家消息，汇到一处", "六种语言，读成一种", "你下班了，灯还亮着", "订单跟着对话走"];
export const BOOT_COOKIE = "shopilot-boot";
export const BOOT_LIMIT = { lines: 8, chars: 30 };

/** 一句一项，去掉空行和句末的句号 */
export const cleanLines = (lines: readonly unknown[]) => lines.flatMap((l) => (typeof l === "string" && l.replace(/[\s。]+$/, "").trim()) || []);

/** 能不能用；能用就没有返回值 */
export function linesProblem(lines: readonly string[]) {
  if (!lines.length) return "至少写一句";
  if (lines.length > BOOT_LIMIT.lines) return `最多 ${BOOT_LIMIT.lines} 句，现在有 ${lines.length} 句`;
  const long = lines.find((l) => [...l].length > BOOT_LIMIT.chars);
  if (long) return `每句最多 ${BOOT_LIMIT.chars} 个字：「${long.slice(0, 10)}…」有 ${[...long].length} 个`;
}

/** 从浏览器存的值读回来；没存、读不懂、不合规都用默认 */
export function parseLines(raw: unknown): readonly string[] {
  try {
    const value: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    const lines = Array.isArray(value) ? cleanLines(value) : [];
    return linesProblem(lines) ? BOOT_LINES : lines;
  } catch {
    return BOOT_LINES;
  }
}
