// 一句买家原话：中文读者先看译文，原文跟在后面；下面一行是市场、平台、店铺、日期。
import { Facts } from "@/components/common/facts";
import type { VocQuoteRef } from "@/contracts/voc-v2";
import { cn } from "@/lib/utils";
import type { VocNames } from "./voc-lib";

const PLATFORM = { shopee: "Shopee", tiktok: "TikTok" } as const;

export function QuoteBlock({ quote, names, compact, className }: { quote: VocQuoteRef; names: VocNames; /** 卡片里：只留两行译文，不带原文和店铺 */ compact?: boolean; className?: string }) {
  return (
    <blockquote className={cn("min-w-0 border-s-2 border-line ps-3", className)}>
      <p className={cn("text-sm text-pretty [overflow-wrap:anywhere]", compact && "line-clamp-2")}>「{quote.translation ?? quote.text}」</p>
      {!compact && quote.translation && <p className="mt-0.5 line-clamp-3 text-[13px] leading-5 text-pretty text-muted-foreground [overflow-wrap:anywhere]">{quote.text}</p>}
      <footer className="type-note mt-1 tabular-nums">
        <Facts items={[names.market(quote.market), PLATFORM[quote.platform], !compact && quote.shopName, quote.day.slice(5)]} />
      </footer>
    </blockquote>
  );
}
