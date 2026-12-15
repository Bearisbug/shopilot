import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/home";
import { auth } from "@/server/auth/auth";
import { loadMemberContext } from "@/server/auth/context";
import { LoginForm } from "./login-form";

export const metadata = { title: "登录" };

type Query = Partial<Record<"next" | "email" | "reset" | "reason", string | string[]>>;

// 已登录再打开登录页：直接回到 next 指向的页面，没有时按角色进今日看板或工作台
export default async function LoginPage({ searchParams }: { searchParams: Promise<Query> }) {
  // 先取 headers()：页面由此标为动态，构建时不会在没有环境变量的情况下调用 auth()
  const h = await headers();
  const session = await auth().api.getSession({ headers: h });
  const query = await searchParams;
  // 同名参数出现多次时取第一个
  const one = (key: keyof Query) => {
    const v = query[key];
    return (Array.isArray(v) ? v[0] : v) ?? null;
  };
  const next = one("next");
  if (session) {
    if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login")) redirect(next);
    const ctx = await loadMemberContext(new Request("http://localhost/login", { headers: h }), "login").catch(() => null);
    redirect(ctx ? homePath(ctx.membership.role) : "/wb");
  }
  // 地址参数在这里读好再交给表单。表单外面不能包 Suspense：从别的认证页切过来时，卡片会先露出只有标志的空壳，等表单到了再撑开
  return <LoginForm next={next} email={one("email") ?? ""} notice={one("reset") === "done" ? "reset" : one("reason") === "expired" ? "expired" : null} />;
}
