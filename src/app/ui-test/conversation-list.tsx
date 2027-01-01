"use client";

import { IconButton } from "@/components/ds/controls";
import { Bone, Notice, PersonAvatar, Tag } from "@/components/ds/display";
import { BrandIcon, ShopBadge, type BrandMark } from "@/components/ds/icons";
import { List, ListMotion, ListRow } from "@/components/ds/list";
import { cn } from "@/lib/utils";
import { sceneView } from "./scenes";
import { type Scene, togglePin } from "./store";
import { PLATFORM_LABEL, type ConversationRow, type Platform } from "./mock";

/** 店铺 + 平台：蓝底店铺标叠在平台品牌标前面 */
function ShopMarks({ platform, brands }: { platform: Platform; brands: Record<Platform, BrandMark> }) {
  return (
    <span className="inline-flex shrink-0 items-center">
      <ShopBadge className="ring-1 ring-background" />
      <BrandIcon mark={brands[platform]} className="-ml-0.5 ring-1 ring-background" />
    </span>
  );
}

const LOADING = Array.from({ length: 6 }, (_, i) => (
  <div key={i} className="flex flex-col gap-2 border-b px-4 pt-3 pb-3.5">
    <div className="flex items-center gap-2.5">
      <Bone className="size-8 rounded-lg" />
      <div className="grid gap-1.5">
        <Bone className="h-3.5 w-28" />
        <Bone className="h-3 w-40" />
      </div>
    </div>
    <Bone className="h-9" />
    <Bone className="h-6" />
  </div>
));

export function ConversationList({ rows, activeId, onSelect, brands, group, scene }: { rows: ConversationRow[]; activeId: string | null; group: string; scene: Scene; onSelect: (id: string) => void; brands: Record<Platform, BrandMark> }) {
  const view = sceneView(rows.length || scene !== "normal" ? scene : "empty", { icon: "inventory_2", empty: `${group}里没有会话`, text: "有新的会话会出现在这里。", loading: LOADING });

  return (
    <section aria-label="会话列表" className="scroll-y min-h-0 border-r max-md:hidden">
      {view}
      <ListMotion>
        <List>
          {(scene === "normal" ? rows : []).map((row, i) => {
            const active = row.id === activeId;
            const isPinned = row.pinned;
            return (
              <ListRow key={row.id} index={i} data-anchor={row.id} className={cn("relative border-b", active && "bg-card")}>
                <button type="button" aria-current={active ? "true" : undefined} onClick={() => onSelect(row.id)} className="state-layer focus-ring flex w-full flex-col gap-2 px-4 pt-3 pb-3.5 text-left">
                  <span className="flex w-full items-center gap-2.5 pr-8">
                    <PersonAvatar name={row.buyer} src={row.avatar} size="sm" />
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
                    <span lang={row.lang} className="t-body line-clamp-2 flex-1 wrap-anywhere">{row.preview}</span>
                    <time className="text-xs text-muted-foreground tabular-nums">{row.time}</time>
                  </span>
                  {row.status.kind === "overdue" ? (
                    <Notice as="span" className="w-full">
                      <span className="truncate">{row.status.text}</span>
                    </Notice>
                  ) : (
                    <span className="flex items-center gap-2 text-xs">
                      <Tag tone={row.status.alert ? "overdue" : "neutral"}>{row.status.source}</Tag>
                      <span className="min-w-0 truncate">{row.status.text}</span>
                    </span>
                  )}
                </button>
                <IconButton
                  size="s"
                  icon={isPinned ? "keep" : "keep_off"}
                  label={isPinned ? `取消置顶 ${row.buyer}` : `置顶 ${row.buyer}`}
                  aria-pressed={isPinned}
                  onClick={() => togglePin(row.id)}
                  className={cn("absolute top-3 right-3", !isPinned && "text-muted-foreground")}
                />
              </ListRow>
            );
          })}
        </List>
      </ListMotion>
    </section>
  );
}
