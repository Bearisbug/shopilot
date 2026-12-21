"use client";

import { useState } from "react";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BrandIcon, Ms, type BrandMark } from "./icons";
import { PLATFORM_LABEL, type ConversationRow, type Platform } from "./mock";

/** 店铺 + 平台：蓝底店铺标叠在平台品牌标前面 */
function ShopMarks({ platform, brands }: { platform: Platform; brands: Record<Platform, BrandMark> }) {
  return (
    <span className="inline-flex shrink-0 items-center">
      <span className="grid size-4 place-items-center rounded-full bg-primary text-primary-foreground ring-1 ring-background">
        <Ms name="storefront" className="size-2.5" />
      </span>
      <BrandIcon mark={brands[platform]} className="-ml-0.5 ring-1 ring-background" />
    </span>
  );
}

export function ConversationList({ rows, activeId, onSelect, brands }: { rows: ConversationRow[]; activeId: string; onSelect: (id: string) => void; brands: Record<Platform, BrandMark> }) {
  const [pinned, setPinned] = useState(() => new Set(rows.filter((r) => r.pinned).map((r) => r.id)));
  const toggle = (id: string) =>
    setPinned((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section aria-label="会话列表" className="scroll-y min-h-0 border-r max-md:hidden">
      <ul>
        {rows.map((row) => {
          const active = row.id === activeId;
          const isPinned = pinned.has(row.id);
          return (
            <li key={row.id} className={cn("relative border-b", active && "bg-card")}>
              <button type="button" aria-current={active ? "true" : undefined} onClick={() => onSelect(row.id)} className="state-layer focus-ring flex w-full flex-col gap-2 px-4 pt-3 pb-3.5 text-left">
                <span className="flex w-full items-center gap-2.5 pr-8">
                  <Avatar className="size-8 rounded-lg after:rounded-lg">
                    <AvatarImage src={row.avatar} alt="" className="rounded-lg" />
                  </Avatar>
                  <span className="min-w-0 flex-1">
                    <span className="t-body block truncate font-medium">{row.buyer}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                      <ShopMarks platform={row.platform} brands={brands} />
                      <span className="truncate">
                        {PLATFORM_LABEL[row.platform]} · {row.shop}
                      </span>
                    </span>
                  </span>
                </span>
                <span className="flex w-full items-start gap-3">
                  <span className="t-body line-clamp-2 flex-1">{row.preview}</span>
                  <time className="text-xs text-muted-foreground tabular-nums">{row.time}</time>
                </span>
                {row.status.kind === "overdue" ? (
                  <Badge className="h-6 w-full justify-start rounded-md border-(--ui-notice-border) bg-(--ui-notice) px-2 text-xs font-normal text-foreground">
                    <span className="truncate">{row.status.text}</span>
                  </Badge>
                ) : (
                  <span className="flex items-center gap-2 text-xs">
                    <Badge variant="secondary" className="h-6 rounded-md px-2 text-xs font-normal">
                      {row.status.source}
                    </Badge>
                    {row.status.text}
                  </span>
                )}
              </button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={isPinned ? `取消置顶 ${row.buyer}` : `置顶 ${row.buyer}`}
                aria-pressed={isPinned}
                onClick={() => toggle(row.id)}
                className={cn("absolute top-3 right-3", !isPinned && "text-muted-foreground")}
              >
                <Ms name={isPinned ? "keep" : "keep_off"} className="size-4" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
