import { Music2Icon, ShoppingBagIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** 保留平台名和站点，单色图形辅助区分来源。它是标签不是可操作对象：用浅底不用外框，行里多个标签时不显得框套框。 */
export function PlatformBadge({ platform, market, className }: { platform: "shopee" | "tiktok"; market?: string | null; className?: string }) {
  const Icon = platform === "shopee" ? ShoppingBagIcon : Music2Icon;
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-sm bg-well px-1.5 text-xs whitespace-nowrap text-muted-foreground", className)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {platform === "shopee" ? "Shopee" : "TikTok"}
      {market ? ` · ${market}` : ""}
    </span>
  );
}
