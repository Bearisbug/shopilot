import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SiteLanding, siteMetadata, siteViewport } from "@/components/site/site-landing";
import { homePath } from "@/lib/home";
import { auth } from "@/server/auth/auth";
import { loadMemberContext } from "@/server/auth/context";

export const metadata = siteMetadata("zh");
export const viewport = siteViewport;

// 官网中文版（PAGE-SITE）：已登录的成员按角色进今日看板或工作台
export default async function Home() {
  // 先取 headers()：页面由此标为动态，构建时不会在没有环境变量的情况下调用 auth()
  const h = await headers();
  const session = await auth().api.getSession({ headers: h });
  if (session) {
    const ctx = await loadMemberContext(new Request("http://localhost/", { headers: h }), "home").catch(() => null);
    redirect(ctx ? homePath(ctx.membership.role) : "/wb");
  }
  return <SiteLanding locale="zh" />;
}
