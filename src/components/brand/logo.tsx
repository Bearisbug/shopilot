/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import { cn } from "@/lib/utils";

/** 保留「叠信」的原始轮廓和层次。随页面切换明暗，避免深色底上的黑色字标。所在界面由服务端渲染、却不一定显示时（认证页的共享外壳、404 兜底页）传 loading="lazy"，不然没显示它的页面也会预加载这张图。 */
export function Lockup({ className, loading }: { className?: string; loading?: "lazy" | "eager" }) {
  return <img src="/brand/lockup.svg" alt="Shopilot" width={450} height={96} loading={loading} className={cn("h-6 w-auto grayscale dark:invert", className)} />;
}

export function Symbol({ className }: { className?: string }) {
  return <img src="/brand/symbol.svg" alt="Shopilot" width={96} height={96} className={cn("size-8 grayscale dark:invert", className)} />;
}

/**
 * 「叠信」的线性版：三层叠放的对话气泡，后两层只画露出来的上沿和右沿。24 网格、只用描边、颜色跟 currentColor，
 * 描边粗细随全局 .lucide（--semantic-icon-stroke），和界面图标同一套；16、20、24 px 都分得清三层。源文件 brand/assets/symbol-line.svg
 */
export function SymbolLine({ className, ...rest }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cn("lucide size-6", className)} {...rest}>
      <path d="M10.27 3.8A3.5 3.5 0 0 1 12.5 3h6A3.5 3.5 0 0 1 22 6.5V10" />
      <path d="M6.77 7.3A3.5 3.5 0 0 1 9 6.5h6a3.5 3.5 0 0 1 3.5 3.5v3.5" />
      <path d="M5.5 10h6a3.5 3.5 0 0 1 3.5 3.5V16a3.5 3.5 0 0 1-3.5 3.5H7L2 22v-8.5A3.5 3.5 0 0 1 5.5 10z" />
    </svg>
  );
}
