"use client";

import { usePathname } from "next/navigation";
import { RouteSkeleton } from "@/components/shell/page";

// 侧栏切换到还没预取完的页面时立即显示（没有 loading 边界时旧页面会停住，直到新页面的脚本与载荷都到）。
// 去商户设置时，设置自己的加载态到达前显示的也是这里：占位照设置页的居中限宽和两栏排，两个加载态接替时标题、导航和内容不横移（TC-SET-020）
export default function AppLoading() {
  const pathname = usePathname();
  return <RouteSkeleton settings={pathname === "/settings" || pathname.startsWith("/settings/")} />;
}
