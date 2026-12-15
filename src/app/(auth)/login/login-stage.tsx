import { LoginFrame } from "./login-frame";

// 样式在同目录的 login-stage.css，由根布局（app/layout.tsx）引入，这里不能 import：
// 本外壳被根 not-found 复用，样式跟着组件走会被每个路由预取、却只在 404 时用上（TC-OPS-048）。

// 全部认证页共用的外壳（PAGE-LOGIN、PAGE-SIGNUP 等）：钉在视口上的衬底，上面一张居中卡片，卡片顶部是方形标志。
// 页面随文档滚动：卡片比视口高、软键盘弹起、报错把表单撑长时，整页上下滚，卡片不压缩也不裁切。
// 外壳在 (auth) 的布局里，认证页之间跳转时不重新挂载：衬底的光不重播，卡片和标志留在原位，只换卡片里的内容（LoginFrame）。
// 卡片的边由投影里那圈细环画出，四周的留白不小于投影的外扩量。
// lazyLogo：外壳由服务端渲染、却不一定显示时（随每个路由下发的 404 兜底页）传 true，没显示它的页面不会去取这张标志。
export function LoginStage({ children, lazyLogo }: { children: React.ReactNode; lazyLogo?: boolean }) {
  return (
    <div className="login-stage flex min-h-svh flex-col">
      <div aria-hidden="true" className="login-backdrop">
        <span className="login-grain" />
      </div>
      <main className="relative flex flex-1 flex-col pt-[calc(2.25rem+env(safe-area-inset-top))] pr-[calc(1.5rem+env(safe-area-inset-right))] pb-[calc(2.25rem+env(safe-area-inset-bottom))] pl-[calc(1.5rem+env(safe-area-inset-left))]">
        <div className="m-auto w-full max-w-100 shrink-0 rounded-[calc(var(--semantic-radius-lg)*1.6)] bg-popover px-5 pt-7 pb-6 text-popover-foreground shadow-float forced-colors:outline min-[30rem]:px-8 min-[30rem]:pt-9 min-[30rem]:pb-8">
          {/* 认证页用原彩标志，和官网衔接；深色底换反白版 */}
          <picture className="mx-auto mb-4 block size-8">
            <source media="(prefers-color-scheme: dark)" srcSet="/brand/symbol-reverse.svg" />
            <img src="/brand/symbol.svg" alt="Shopilot" width={96} height={96} loading={lazyLogo ? "lazy" : undefined} className="size-full" />
          </picture>
          <LoginFrame>{children}</LoginFrame>
        </div>
      </main>
    </div>
  );
}
