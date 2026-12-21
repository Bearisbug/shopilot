import { Music2Icon, ShoppingBagIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 平台与站点：单色图形区分来源。它是标签不是可操作对象：只有图形和灰字、不带底色和外框，排在行首时和这一块的左边线对齐。
 * 带站点时只写站点代码（后面通常跟着店铺名，平台名由图形表达，悬停和读屏仍给全称）；不带站点时写平台名。
 */
export function PlatformBadge({ platform, market, className }: { platform: "shopee" | "tiktok"; market?: string | null; className?: string }) {
  const Icon = platform === "shopee" ? ShoppingBagIcon : Music2Icon;
  const name = platform === "shopee" ? "Shopee" : "TikTok";
  return (
    <span title={market ? `${name} · ${market}` : undefined} className={cn("inline-flex h-5 shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground", className)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {market ? (
        <>
          <span className="sr-only">{name} · </span>
          {market}
        </>
      ) : (
        name
      )}
    </span>
  );
}
