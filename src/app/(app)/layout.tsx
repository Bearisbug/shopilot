import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import { auth } from "@/server/auth/auth";

// 受保护页入口：未登录重定向到 /login（DESIGN §13）。
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const h = await headers();
  const session = await auth().api.getSession({ headers: h });
  if (!session) {
    const path = h.get("x-shopilot-path") ?? "/wb";
    redirect(`/login?next=${encodeURIComponent(path)}`);
  }
  return <AppShell>{children}</AppShell>;
}
