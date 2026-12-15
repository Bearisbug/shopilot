import Link from "next/link";
import { LoginStage } from "@/app/(auth)/login/login-stage";
import { Button } from "@/components/ui/button";

// 品牌名由根布局的标题模板接在后面，这里只写页面名
export const metadata = { title: "找不到页面" };

// 未匹配的地址与 notFound() 的兜底页：与认证页同一版式（IA-008），说明原因并给出回去的路（IA-009）。
// 这一页随每个路由在服务端渲染；标志延迟加载，没走到 404 的页面不会去取这张图。
export default function NotFound() {
  return (
    <LoginStage lazyLogo>
      <div className="text-center">
        {/* 状态码是这页的来由，不是标题：小字、加字距。字距会在末尾多出一截，行首补同样的量，让它和标题落在同一条中线上 */}
        <p className="mb-2 ps-[0.2em] text-xs font-semibold tracking-[0.2em] text-muted-foreground tabular-nums">404</p>
        <h1 className="text-2xl font-semibold tracking-tight text-balance wrap-anywhere">找不到这个页面</h1>
        <p className="mt-2 text-sm text-pretty wrap-anywhere text-muted-foreground">地址可能输错了，或者页面已经移走。可以回到工作台继续接待；还没登录时会先带你去登录页。</p>
      </div>
      <Button asChild size="lg" className="mt-7 h-auto min-h-10 w-full py-2 text-center whitespace-normal wrap-anywhere">
        <Link href="/wb">回到工作台</Link>
      </Button>
    </LoginStage>
  );
}
