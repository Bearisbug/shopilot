import { readFile } from "node:fs/promises";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { siShopee, siTiktok } from "simple-icons";
import type { BrandMark } from "@/components/ds/icons";
import "@/components/ds/theme.css";
import { BOOT_COOKIE, parseLines } from "@/lib/boot-lines";
import type { Conv } from "./demo-data";
import type { Platform } from "./mock";
import { UiTestSite } from "./site";

// 设计师测试站：照设计稿还原的工作台和工单页，免登录、全是假数据，不进搜索引擎
export const metadata: Metadata = {
  title: "UI 测试站",
  robots: { index: false, follow: false },
};

// 品牌标在服务端从 simple-icons 取，只把用到的两个传给客户端
const mark = ({ title, hex, path }: BrandMark): BrandMark => ({ title, hex, path });
const BRANDS: Record<Platform, BrandMark> = { tiktok: mark(siTiktok), shopee: mark(siShopee) };

/** 线上会话的脱敏副本，只放在测试站服务器上，不进仓库（仓库公开）；没有这个文件就只有演示数据 */
async function readShadow(): Promise<Conv[]> {
  try {
    return JSON.parse(await readFile("data/ui-test-shadow.json", "utf8")) as Conv[];
  } catch {
    return [];
  }
}

/** 每次打开从随机一句开始，后面的顺序也打乱 */
const shuffled = (lines: readonly string[]) => lines.map((line) => ({ line, at: Math.random() })).sort((a, b) => a.at - b.at).map((x) => x.line);

export default async function UiTestPage() {
  const lines = parseLines((await cookies()).get(BOOT_COOKIE)?.value);
  return <UiTestSite brands={BRANDS} shadow={await readShadow()} lines={shuffled(lines)} />;
}
