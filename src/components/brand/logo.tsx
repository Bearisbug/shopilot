/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import { cn } from "@/lib/utils";

/** 保留「叠信」的原始轮廓和层次。随页面切换明暗，避免深色底上的黑色字标。所在界面由服务端渲染、却不一定显示时（认证页的共享外壳、404 兜底页）传 loading="lazy"，不然没显示它的页面也会预加载这张图。 */
export function Lockup({ className, loading }: { className?: string; loading?: "lazy" | "eager" }) {
  return <img src="/brand/lockup.svg" alt="Shopilot" width={450} height={96} loading={loading} className={cn("h-6 w-auto grayscale dark:invert", className)} />;
}

export function Symbol({ className }: { className?: string }) {
  return <img src="/brand/symbol.svg" alt="Shopilot" width={96} height={96} className={cn("size-8 grayscale dark:invert", className)} />;
}
