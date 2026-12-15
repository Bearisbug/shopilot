"use client";

import { useId, useState } from "react";
import { Clock3, Info, Moon } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { SiteCopy } from "./content";
import { INITIAL_MODE_SHOPS, isTierAllowed, setShopTier, type ModeSlot } from "./modes";

const SELECTED = "data-[state=on]:bg-accent data-[state=on]:text-(--semantic-color-text-link)";

/** 店铺接待设置示例：选店铺，再给工作时间内、外各选一档；Shopee 店铺的自动档不可选。只改本页状态，不连任何商户 */
export function ModesDemo({ copy }: { copy: SiteCopy["modes"] }) {
  const id = useId();
  const [shops, setShops] = useState(INITIAL_MODE_SHOPS);
  const [shopId, setShopId] = useState(INITIAL_MODE_SHOPS[0].id);
  const shop = shops.find((s) => s.id === shopId) ?? shops[0];
  const locked = !isTierAllowed(shop.platform, "auto");
  const slots: { slot: ModeSlot; label: string }[] = [
    { slot: "inHours", label: copy.demo.inHours },
    { slot: "afterHours", label: copy.demo.afterHours },
  ];

  return (
    <div role="group" aria-labelledby={`${id}-title`} className="site-panel @container p-4 sm:p-6">
      <p id={`${id}-title`} className="text-sm font-semibold">
        {copy.demo.label}
      </p>

      <p id={`${id}-shops`} className="mt-4 text-xs text-muted-foreground">
        {copy.demo.shopsLabel}
      </p>
      <ToggleGroup
        type="single"
        variant="outline"
        value={shopId}
        onValueChange={(v) => {
          if (v) setShopId(v);
        }}
        aria-labelledby={`${id}-shops`}
        className="mt-2 grid w-full grid-cols-2 items-stretch @md:grid-cols-4"
      >
        {shops.map((s) => (
          <ToggleGroupItem key={s.id} value={s.id} className={cn("h-auto flex-col items-start justify-start gap-0.5 px-3 py-2 text-start whitespace-normal", SELECTED)}>
            <span className="font-semibold">{s.name}</span>
            <span className="flex flex-wrap gap-x-1.5 text-xs font-normal text-muted-foreground">
              <span>{s.platform}</span>
              <span>{s.market}</span>
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div className="site-divided mt-6">
        {slots.map(({ slot, label }) => {
          const current = shop.tiers[slot];
          const Icon = slot === "inHours" ? Clock3 : Moon;
          return (
            <div key={slot} className="py-4 first:pt-0 last:pb-0">
              <p id={`${id}-${slot}`} className="flex items-center gap-2 text-sm font-semibold">
                <Icon aria-hidden className="size-4" />
                {label}
              </p>
              <ToggleGroup
                type="single"
                variant="outline"
                spacing={0}
                value={current}
                onValueChange={(v) => {
                  if (v) setShops((prev) => setShopTier(prev, shop.id, slot, v));
                }}
                aria-labelledby={`${id}-${slot}`}
                aria-describedby={`${id}-${slot}-desc`}
                className="mt-2 w-full"
              >
                {copy.tiers.map((t) => {
                  // 不能选的档位保持可聚焦并说明原因（A11Y-007）；点了由 setShopTier 拒绝，值不变
                  const blocked = !isTierAllowed(shop.platform, t.key);
                  return (
                    <ToggleGroupItem
                      key={t.key}
                      value={t.key}
                      aria-disabled={blocked || undefined}
                      aria-describedby={blocked ? `${id}-locked` : undefined}
                      className={cn("min-w-0 flex-1 px-2 max-sm:flex-auto max-sm:px-1 max-sm:text-xs aria-disabled:cursor-not-allowed", SELECTED)}
                    >
                      {t.name}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
              {/* 四档的说明叠在同一格里，按最长的一档占高，切换档位时面板不跳（RESP-010） */}
              <div className="mt-3 grid text-xs leading-relaxed text-muted-foreground">
                {copy.tiers.map((t) => (
                  <dl key={t.key} id={t.key === current ? `${id}-${slot}-desc` : undefined} className={cn("col-start-1 row-start-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1", t.key !== current && "invisible")}>
                    <dt className="font-semibold text-foreground">{copy.table.ai}</dt>
                    <dd>{t.ai}</dd>
                    <dt className="font-semibold text-foreground">{copy.table.agent}</dt>
                    <dd>{t.agent}</dd>
                  </dl>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* 只对 Shopee 店铺显示；TikTok Shop 店铺时留着位置不显示，换店铺时面板高度不变 */}
      <p id={`${id}-locked`} className={cn("site-rule-t mt-5 flex gap-2 pt-4 text-xs leading-relaxed text-muted-foreground", !locked && "invisible")}>
        <span className="flex h-lh shrink-0 items-center">
          <Info aria-hidden="true" className="size-4" />
        </span>
        <span>{copy.demo.autoLocked}</span>
      </p>
    </div>
  );
}
