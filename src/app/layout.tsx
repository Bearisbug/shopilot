import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { IBM_Plex_Sans_Thai_Looped, Inter, Rubik } from "next/font/google";
import { AppProviders } from "@/components/providers/app-providers";
import "./globals.css";
// 认证外壳（LoginStage）的样式是全站依赖：根 not-found 复用这个外壳，随每个路由下发。排在 globals.css 之后，层叠顺序不变
import "./(auth)/login/login-stage.css";

const inter = Inter({ subsets: ["latin", "latin-ext", "vietnamese"], variable: "--font-inter", display: "swap" });
// 泰文字体不预加载：页面上出现泰文时浏览器才下载，手机首屏少 6 个请求
const thai = IBM_Plex_Sans_Thai_Looped({ subsets: ["thai", "latin"], weight: ["400", "500", "600"], variable: "--font-thai", display: "swap", preload: false });
// 设计系统的西文字体，只在 .ds 里用到时才下载；取值在 components/ds/theme.css
const rubik = Rubik({ subsets: ["latin", "latin-ext"], variable: "--font-rubik", display: "swap", preload: false });

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content", colorScheme: "light dark" };

export const metadata: Metadata = {
  title: { default: "Shopilot", template: "%s · Shopilot" },
  description: "多店铺聚合客服工作台",
  icons: { icon: "/brand/app-icon.svg" },
};

// 英文官网 /en 整页标 en（PAGE-SITE），其余页面是中文；路径由 proxy.ts 写进 x-shopilot-path
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const path = (await headers()).get("x-shopilot-path") ?? "";
  const lang = /^\/en(\/|\?|$)/.test(path) ? "en" : "zh-CN";
  return (
    // data-theme 由 /ui-test 和 /design-system 的首屏脚本写（lib/ds-theme.ts），水合时不比对
    <html suppressHydrationWarning lang={lang} className={`${inter.variable} ${thai.variable} ${rubik.variable}`}>
      <body className="font-sans">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
