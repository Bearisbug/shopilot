"use client";

import { animate } from "motion/mini";
import { ToggleGroup } from "radix-ui";
import { useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";

/** 底部导航栏：黑底、高 48，左起账号头像、当前入口（NavSegments）、其他入口（NavPill），品牌字标靠最右；放不下时横向滑动 */
export function NavBar({ className, ...props }: React.ComponentProps<"nav">) {
  return <nav data-hscroll="intended" className={cn("scroll-nav flex h-12 shrink-0 items-center gap-2 overflow-x-auto bg-(--ui-dock) px-1 pr-5 text-white", className)} {...props} />;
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
 * 切换时它从原来的分组滑到新的分组，宽度跟着变，圆角不变形。未选的字是白色 20%，指到时 80%，不出底色
 */
export function NavSegments({ icon, label, items, value, onValueChange }: { icon: MsName; label: string; items: readonly string[]; value: string; onValueChange: (v: string) => void }) {
  const block = useRef<HTMLSpanElement>(null);
  // 切换前选中块在屏幕上的位置：滑到一半再点，就从半路接着滑
  const from = useRef<DOMRect>(null);

  useLayoutEffect(() => {
    const el = block.current;
    const prev = from.current;
    from.current = null;
    if (!el || !prev || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = el.getBoundingClientRect();
    const slide = animate(el, { transform: [`translateX(${prev.left - to.left}px)`, "translateX(0px)"], width: [`${prev.width}px`, `${to.width}px`] }, MOTION.move);
    const settle = () => {
      el.style.removeProperty("transform");
      el.style.removeProperty("width");
    };
    slide.finished.then(settle);
    return () => slide.cancel();
  }, [value]);

  return (
    <div className="flex h-9 shrink-0 items-center gap-2.5 rounded-full border border-(--ui-primary-line) bg-primary pr-[3px] pl-3 text-sm font-semibold whitespace-nowrap text-white [--focus-ring-color:white] [--focus-ring-offset:-2px]">
      <span aria-current="page" className="flex items-center gap-1.5">
        <Ms name={icon} className="size-5.5" />
        {label}
      </span>
      <ToggleGroup.Root
        type="single"
        value={value}
        onValueChange={(v) => {
          if (!v) return;
          from.current = block.current?.getBoundingClientRect() ?? null;
          onValueChange(v);
        }}
        aria-label={`${label}分组`}
        className="flex items-center gap-2.5"
      >
        {items.map((g) => (
          <ToggleGroup.Item
            key={g}
            value={g}
            className="focus-ring relative isolate flex h-7 items-center rounded-full px-2.5 text-white/20 transition-colors duration-(--motion-duration-move) hover:text-white/80 data-[state=on]:text-white"
          >
            {g === value && <span ref={block} aria-hidden="true" className="absolute inset-y-0 left-0 -z-10 w-full rounded-full bg-white/20" />}
            {g}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </div>
  );
}
