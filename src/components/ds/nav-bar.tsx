"use client";

import { ToggleGroup } from "radix-ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GlassSlide } from "./glass-slide";
import { Ms, type MsName } from "./icons";

/** 底部导航栏：黑底、高 48，左起账号头像、当前入口（NavSegments）、其他入口（NavPill），品牌字标靠最右；放不下时横向滑动 */
export function NavBar({ className, ...props }: React.ComponentProps<"nav">) {
  return <nav data-glass-layer data-hscroll="intended" className={cn("scroll-nav flex h-12 shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden bg-(--ui-dock) px-1 pr-5 text-white", className)} {...props} />;
}

/** 其他入口：高 36 的深色胶囊，图标 22、字 14 */
export function NavPill({ icon, className, children, ...props }: { icon: MsName } & Omit<React.ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <Button className={cn("h-9 gap-1.5 rounded-full bg-(--ui-dock-raised) px-3 text-sm font-semibold text-white shadow-none [&_svg]:size-5.5", className)} {...props}>
      <Ms name={icon} />
      {children}
    </Button>
  );
}

/**
 * 当前入口：高 36 的主色胶囊，里面切换分组。选中块是白色 20% 底、白字，高 28，离胶囊边 4；
 * 切换时它化成一块液态玻璃滑过去（GlassSlide），路过的字被折射。未选的字是白色 20%，指到时 80%，不出底色
 */
export function NavSegments({ icon, label, items, value, onValueChange }: { icon: MsName; label: string; items: readonly string[]; value: string; onValueChange: (v: string) => void }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2.5 rounded-full border border-(--ui-primary-line) bg-primary pr-[3px] pl-3 text-sm font-semibold whitespace-nowrap text-white [--focus-ring-color:white] [--focus-ring-offset:-2px]">
      <span aria-current="page" className="flex items-center gap-1.5">
        <Ms name={icon} className="size-5.5" />
        {label}
      </span>
      <ToggleGroup.Root
        type="single"
        value={value}
        onValueChange={(v) => v && onValueChange(v)}
        aria-label={`${label}分组`}
        className="group/glass relative flex items-center gap-2.5"
      >
        <GlassSlide value={value} />
        {items.map((g) => (
          <ToggleGroup.Item
            key={g}
            value={g}
            className="focus-ring relative isolate flex h-7 items-center rounded-full px-2.5 text-white/20 hover:text-white/80 data-[state=off]:transition-colors data-[state=off]:duration-(--motion-duration-move) data-[state=on]:text-white group-data-glass/glass:data-[state=on]:text-white/20"
          >
            {g === value && <span data-glass-block aria-hidden="true" className="absolute inset-0 -z-10 rounded-full bg-white/20 group-data-glass/glass:opacity-0" />}
            {g}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </div>
  );
}
