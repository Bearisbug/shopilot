import { Lockup } from "@/components/brand/logo";

const FACTS = [
  { zh: "Shopee 与 TikTok Shop 的买家会话进同一个工作台", en: "One inbox for every shop" },
  { zh: "AI 按店铺的接待模式起草或代发回复", en: "AI drafts by shop policy" },
  { zh: "平台账号和密码始终留在你手里", en: "Your platform login stays yours" },
];

// 认证页只留认证卡片与品牌栏（IA-008）：无侧栏、顶栏、页脚；短视口可滚动不裁切。
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="scroll-y flex h-dvh flex-col bg-background px-4 py-6 sm:px-6 sm:py-10">
      <div className="m-auto grid w-full max-w-md gap-6 lg:max-w-4xl lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:gap-0 lg:overflow-hidden lg:rounded-(--semantic-radius-lg) lg:bg-card">
        <div className="flex flex-col items-center gap-3 lg:items-start lg:justify-between lg:gap-10 lg:bg-(--semantic-color-surface-warm) lg:p-10">
          <div className="flex flex-col items-center gap-2 lg:items-start">
            <Lockup className="h-7" />
            <p className="flex flex-wrap justify-center gap-x-2 text-sm text-muted-foreground lg:justify-start">
              <span>多商户聚合客服</span>
              <span lang="en" className="text-(--semantic-color-text-tertiary)">
                Unified seller support
              </span>
            </p>
          </div>
          <ul className="hidden flex-col gap-5 lg:flex">
            {FACTS.map((f) => (
              <li key={f.en} className="flex gap-3">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-balance">{f.zh}</span>
                  <span lang="en" className="block text-xs text-muted-foreground">
                    {f.en}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="w-full rounded-(--semantic-radius-lg) bg-card p-6 sm:p-8 lg:rounded-none lg:p-10">{children}</div>
      </div>
    </main>
  );
}
