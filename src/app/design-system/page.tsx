import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Metadata } from "next";
import { siShopee, siTiktok } from "simple-icons";
import type { BrandMark } from "@/components/ds/icons";
import "@/components/ds/theme.css";
import type { Platform } from "../ui-test/mock";
import { DesignSystem } from "./design-system";

// 设计系统：/ui-test 用到的取值和组件集中展示，免登录、不进搜索引擎
export const metadata: Metadata = {
  title: "设计系统",
  robots: { index: false, follow: false },
};

// 品牌标在服务端从 simple-icons 取，只把用到的两个传给客户端
const mark = ({ title, hex, path }: BrandMark): BrandMark => ({ title, hex, path });
const BRANDS: Record<Platform, BrandMark> = { tiktok: mark(siTiktok), shopee: mark(siShopee) };

export default async function DesignSystemPage() {
  const [glass, metal, liquid] = await Promise.all(["glass", "metal", "liquid"].map((name) => readFile(join(process.cwd(), "src/lib", name, "README.md"), "utf8")));
  return <DesignSystem brands={BRANDS} guides={{ glass, metal, liquid }} />;
}
