import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { siShopee, siTiktok } from "simple-icons";
import type { BrandMark } from "./icons";
import type { Platform } from "./mock";
import { UiTestWorkbench } from "./workbench";
import "./ui-test.css";

// 设计师测试站：照设计稿还原的工作台会话页，免登录、全是假数据，不进搜索引擎
export const metadata: Metadata = {
  title: "UI 测试站",
  robots: { index: false, follow: false },
};

// 品牌标在服务端从 simple-icons 取，只把用到的两个传给客户端
const mark = ({ title, hex, path }: BrandMark): BrandMark => ({ title, hex, path });
const BRANDS: Record<Platform, BrandMark> = { tiktok: mark(siTiktok), shopee: mark(siShopee) };

// 设计稿用 Inter；这一版全站是 Nunito，所以在本页把 body 换成 Inter，弹出的提示和下拉也跟着换
const inter = Inter({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap" });

export default function UiTestPage() {
  return (
    <>
      <style>{`body:has(.ui-test){font-family:${inter.style.fontFamily},"PingFang SC","Microsoft YaHei",system-ui,sans-serif}`}</style>
      <UiTestWorkbench brands={BRANDS} />
    </>
  );
}
