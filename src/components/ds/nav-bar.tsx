"use client";

import { ToggleGroup } from "radix-ui";
import { Fragment } from "react";
import { cn } from "@/lib/utils";
import { VDivider } from "./display";
import { GlassSlide } from "./glass-slide";
import { Ms, type MsName } from "./icons";

/** 底部导航栏：黑底、高 48，左起账号头像、一组入口（NavTabs），品牌字标靠最右；放不下时横向滑动 */
export function NavBar({ className, ...props }: React.ComponentProps<"nav">) {
  return <nav data-glass-layer data-hscroll="intended" className={cn("scroll-nav flex h-12 shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden bg-(--ui-dock) px-1 pr-5 text-white", className)} {...props} />;
}

const TONE = {
  blue: "border-(--ui-primary-line) bg-primary",
  orange: "border-white/20 bg-(--ui-nav-orange)",
  green: "border-white/20 bg-(--ui-nav-green)",
} as const;

export type NavTab = {
  value: string;
  label: string;
  icon: MsName;
  /** 展开时换成实心图标 */
  activeIcon: MsName;
  tone: keyof typeof TONE;
  /** 展开后里面的分组；没有分组的入口只变色 */
  groups: readonly string[];
};

/** 当前入口，和每个入口各自选中的分组 */
export type NavState = { tab: string; groups: Record<string, string> };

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

const MOVE = "duration-(--motion-duration-move) ease-(--motion-ease-move) motion-reduce:transition-none";

/**
 * 一个入口，高 36、图标 22、字 14 粗。收起是深色胶囊；展开换成自己的颜色，分组从名称右边拉出来。
 * 选中的分组是白色 20% 底、白字，高 28，离胶囊边 4，切换时化成液态玻璃滑过去（GlassSlide）；未选的字是白色 20%，指到时 80%，不出底色
 */
function NavEntry({ tab, open, group, onOpen, onGroupChange }: { tab: NavTab; open: boolean; group: string; onOpen: () => void; onGroupChange: (g: string) => void }) {
  const { label, icon, activeIcon, tone, groups } = tab;
  return (
    <div
      className={cn(
        "flex h-9 shrink-0 items-center rounded-full border text-sm font-semibold whitespace-nowrap text-white transition-[background-color,border-color] [--focus-ring-color:white] [--focus-ring-offset:-2px]",
        MOVE,
        open ? TONE[tone] : "border-white/10 bg-(--ui-dock-raised)",
      )}
    >
      <button type="button" aria-current={open ? "page" : undefined} onClick={onOpen} className={cn("focus-ring flex h-full items-center gap-1.5 rounded-full px-3", open && "cursor-default")}>
        <Ms name={open ? activeIcon : icon} className="size-5.5" />
        {label}
      </button>
      {groups.length > 0 && (
        <div
          inert={!open}
          onTransitionEnd={(e) => {
            // 窄屏上展开后可能有一截在屏幕外，滑进来
            if (open && e.target === e.currentTarget) e.currentTarget.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
          }}
          className={cn("grid transition-[grid-template-columns,opacity]", MOVE, open ? "grid-cols-[1fr]" : "grid-cols-[0fr] opacity-0")}
        >
          {/* 宽度没到位时按当前宽度裁掉多余的；展开后四周让出 12，途中变大的玻璃不被裁 */}
          <div className={cn("min-w-0 transition-[clip-path]", MOVE, open ? "[clip-path:inset(-12px)]" : "overflow-hidden [clip-path:inset(-12px_0)]")}>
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
        </div>
      )}
    </div>
  );
}
