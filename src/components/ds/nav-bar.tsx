"use client";

import { ToggleGroup } from "radix-ui";
import { Fragment, useLayoutEffect, useRef } from "react";
import { getSpring } from "@/lib/ds-config";
import { type Spring, stepSpring } from "@/lib/spring";
import { cn } from "@/lib/utils";
import { VDivider } from "./display";
import { GlassSlide } from "./glass-slide";
import { Ms, type MsName } from "./icons";

/** 底部导航栏：黑底、高 48，左起账号头像、一组入口（NavTabs），品牌字标靠最右；放不下时横向滑动。
    切换用的玻璃画布比底栏高，竖向必须压过 .scroll-nav 的 auto，否则整条能上下滚 */
export function NavBar({ className, ...props }: React.ComponentProps<"nav">) {
  return <nav data-enter="fade" data-glass-layer data-hscroll="intended" className={cn("scroll-nav select-none flex h-12 shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden! bg-(--ui-dock) px-1 pr-5 text-(--ui-on-dock)", className)} {...props} />;
}

/** 有自己色板的模块，取值在 theme.css */
export type ModuleName = "wb" | "tickets" | "dashboard";
/** 用哪组颜色：跟某个页签走，或者 global。不属于任何页签的窗口（接待设置、用量与套餐）用 global */
export type Palette = ModuleName | "global";

export type NavTab = {
  value: ModuleName;
  label: string;
  icon: MsName;
  /** 展开时换成实心图标 */
  activeIcon: MsName;
  /** 展开后里面的分组；没有分组的入口只变色 */
  groups: readonly string[];
};

/** 当前入口，和每个入口各自选中的分组 */
export type NavState = { tab: ModuleName; groups: Record<string, string> };

/** 默认停在第一个入口，每个入口选中第一个分组 */
export const initialNav = (tabs: readonly NavTab[]): NavState => ({ tab: tabs[0].value, groups: Object.fromEntries(tabs.map((t) => [t.value, t.groups[0]])) });

/** 底栏的入口，同时只展开一个：点开一个，原来那个同步收起。收起的入口记住自己的分组，再展开时还在原处 */
export function NavTabs({ tabs, value, onValueChange }: { tabs: readonly NavTab[]; value: NavState; onValueChange: (next: NavState) => void }) {
  return tabs.map((t, i) => (
    <Fragment key={t.value}>
      {i > 0 && <VDivider tone="inverse" />}
      <NavEntry
        tab={t}
        open={t.value === value.tab}
        group={value.groups[t.value]}
        onOpen={() => onValueChange({ ...value, tab: t.value })}
        onGroupChange={(g) => onValueChange({ ...value, groups: { ...value.groups, [t.value]: g } })}
      />
    </Fragment>
  ));
}

/** 分组区的宽度按全局弹簧走：展开冲过头再回来，收起也会多缩一点再弹回。中途反向时接着当前的位置和速度走 */
function useSpringOpen(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const spring = useRef<Spring>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const goal = open ? 1 : 0;
    const s = (spring.current ??= { x: goal, v: 0 });
    if (s.x === goal && s.v === 0) return;

    const rest = () => {
      spring.current = { x: goal, v: 0 };
      el.removeAttribute("style");
      // 窄屏上展开后可能有一截在屏幕外，滑进来
      if (open) el.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return rest();

    el.style.width = "auto";
    const full = el.getBoundingClientRect().width;
    // 宽度没到位时裁掉多余的，右边按胶囊内缘的圆头裁（内高 34）；左边放宽 16，第一个选项的圆头和变大的玻璃会伸出去
    el.style.clipPath = "inset(-3px 0 -3px -16px round 0 17px 17px 0)";
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const still = stepSpring(s, goal, getSpring(), Math.min(Math.max(now - last, 0) / 1000, 0.05));
      last = now;
      if (still) return rest();
      // 宽度不能为负，收过头的部分用负边距让胶囊再窄一点
      el.style.width = `${Math.max(s.x, 0) * full}px`;
      el.style.marginRight = `${Math.min(s.x, 0) * full}px`;
      el.style.opacity = `${Math.min(Math.max(s.x, 0), 1)}`;
      frame = requestAnimationFrame(tick);
    };
    tick(last);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return ref;
}

/**
 * 一个入口，高 36、图标 22、字 14 粗。收起是深色胶囊；展开换成自己的颜色，分组从名称右边拉出来。
 * 选中的分组是白色 20% 底、白字，高 28，离胶囊边 4，切换时化成液态玻璃滑过去（GlassSlide）；未选的字是白色 20%，指到时 80%，不出底色
 */
function NavEntry({ tab, open, group, onOpen, onGroupChange }: { tab: NavTab; open: boolean; group: string; onOpen: () => void; onGroupChange: (g: string) => void }) {
  const { label, icon, activeIcon, groups } = tab;
  const groupsRef = useSpringOpen(open);
  return (
    <div
      data-module={tab.value}
      className={cn(
        "flex h-9 shrink-0 select-none items-center rounded-full border text-sm font-semibold whitespace-nowrap text-(--ui-on-dock) transition-[background-color,border-color] duration-(--motion-duration-move) ease-(--motion-ease-move) motion-reduce:transition-none [&_*]:[--focus-ring-color:white] [--focus-ring-offset:-2px]",
        open ? "border-(--ui-primary-line) bg-primary" : "border-white/10 bg-(--ui-dock-raised)",
      )}
    >
      <button type="button" aria-current={open ? "page" : undefined} onClick={onOpen} className={cn("focus-ring flex h-full items-center gap-1.5 rounded-full px-3", open && "cursor-default")}>
        <Ms name={open ? activeIcon : icon} className="size-5.5" />
        {label}
      </button>
      {groups.length > 0 && (
        <div ref={groupsRef} inert={!open} className={cn("shrink-0", !open && "w-0 overflow-hidden")}>
          <ToggleGroup.Root type="single" value={group} onValueChange={(v) => v && onGroupChange(v)} aria-label={`${label}分组`} className="group/glass relative mr-[3px] -ml-0.5 flex w-max items-center gap-2.5">
            <GlassSlide value={group} />
            {groups.map((g) => (
              <ToggleGroup.Item
                key={g}
                value={g}
                className="focus-ring relative isolate flex h-7 items-center rounded-full px-2.5 text-white/20 hover:text-white/80 data-[state=off]:transition-colors data-[state=off]:duration-(--motion-duration-move) data-[state=on]:text-white group-data-glass/glass:data-[state=on]:text-white/20"
              >
                {g === group && <span data-glass-block aria-hidden="true" className="absolute inset-0 -z-10 rounded-full bg-white/20 group-data-glass/glass:opacity-0" />}
                {g}
              </ToggleGroup.Item>
            ))}
          </ToggleGroup.Root>
        </div>
      )}
    </div>
  );
}
