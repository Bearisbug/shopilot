import { Music2Icon, ShoppingBagIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** 保留平台名和站点，单色图形辅助区分来源。它是标签不是可操作对象：只有图形和灰字、不带底色和外框，排在行首时和这一块的左边线对齐。 */
export function PlatformBadge({ platform, market, className }: { platform: "shopee" | "tiktok"; market?: string | null; className?: string }) {
  const Icon = platform === "shopee" ? ShoppingBagIcon : Music2Icon;
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground", className)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {platform === "shopee" ? "Shopee" : "TikTok"}
      {market ? ` · ${market}` : ""}
    </span>
  );
}
