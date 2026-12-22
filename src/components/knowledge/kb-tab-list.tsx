"use client";

// 页签条（质检、买家之声、知识库管理视图与只读视图共用）：窄屏放不下时横向滑动（data-hscroll="intended"），滚动条隐藏、仍可滑（RESP-016）；
// 还有内容的一侧渐隐，到头不渐隐（RESP-021）。用首尾页签是否完全可见来判断，写成 IntersectionObserver，不监听 scroll 事件；
// 当前页签（打开带 ?tab= 的链接、切页签后）滚进可见区，scroll-padding 让它不停在渐隐带里。
// 横向滚动的列表同时裁上下，页签又和列表同高：焦点线内缩画在页签盒内（I18N-014），
// 底部分隔线用内阴影画、不占高度（VIS-020），页签整个落在列表的裁切范围里，列表没有纵向溢出
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { TabsList, pointerFocusProps } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

// 渐隐带 40px：比一个字宽，停在边上的那枚页签有一截是淡的，看得出后面还有
const FADE = 40;

/**
 * 横向滚动的页签条：两端渐隐，当前页签滚进可见区。返回值交给滚动容器的 style。
 * count 是页签数，变了重新认首尾两项；value 是当前页签
 */
export function useTabStrip(ref: RefObject<HTMLElement | null>, count: number, value: string): CSSProperties {
  const [more, setMore] = useState({ start: false, end: false });

  useEffect(() => {
    const el = ref.current;
    const first = el?.firstElementChild;
    const last = el?.lastElementChild;
    if (!el || !first || !last) return;
    const io = new IntersectionObserver(
      (entries) =>
        setMore((m) => {
          const next = { ...m };
          for (const e of entries) {
            if (e.target === first) next.start = e.intersectionRatio < 1;
            if (e.target === last) next.end = e.intersectionRatio < 1;
          }
          return next;
        }),
      { root: el, threshold: 1, rootMargin: "1px" },
    );
    io.observe(first);
    io.observe(last);
    return () => io.disconnect();
  }, [ref, count]);

  // 只改页签条自己的横向位置，不动页面的纵向滚动
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[data-state="active"]');
    if (!el || !active) return;
    const from = active.offsetLeft - FADE;
    const to = active.offsetLeft + active.offsetWidth + FADE - el.clientWidth;
    const left = from < el.scrollLeft ? from : to > el.scrollLeft ? to : null;
    if (left === null) return;
    el.scrollTo({ left, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [ref, value]);

  const s = more.start ? FADE : 0;
  const e = more.end ? FADE : 0;
  return {
    scrollPaddingInline: FADE,
    // 不透明底减去两端渐变带；带宽为 0 时不遮任何内容
    mask: `linear-gradient(#000, #000) no-clip subtract, linear-gradient(to right, #000, transparent) 0 0 / ${s}px 100% no-repeat no-clip, linear-gradient(to right, transparent, #000) 100% 0 / ${e}px 100% no-repeat no-clip`,
  };
}

/**
 * bare：所在的一行还放着别的东西、整行共用一条分隔线时传，页签条自己不画线，当前项的 2px 底边压在那一行的线上（一处只有一条线）。
 * tour：新手指南「带我去」圈这个页签时用的名字。
 * onIntent：指到或聚焦某个页签时调用，给页面提前取这个页签的数据用
 */
export function KbTabList({ tabs, value, label, bare, onIntent }: { tabs: ReadonlyArray<{ value: string; label: React.ReactNode; tour?: string }>; value: string; label: string; bare?: boolean; onIntent?: (value: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const strip = useTabStrip(ref, tabs.length, value);
  return (
    <TabsList
      ref={ref}
      variant="line"
      aria-label={label}
      data-hscroll="intended"
      // .scroll-nav 的 overscroll-behavior: contain 只留给横向：鼠标停在页签条上滚滚轮，页面照常纵向滚动
      className={cn(
        "scroll-nav -ms-2 w-[calc(100%+0.5rem)] justify-start gap-3 overflow-x-auto overscroll-y-auto! rounded-none p-0 group-data-[orientation=horizontal]/tabs:h-auto",
        !bare && "[background:linear-gradient(var(--border),var(--border))_0.5rem_100%/100%_var(--semantic-layout-hairline)_no-repeat]",
      )}
      style={strip}
    >
      {/* 共享 TabsTrigger 的 line 变体与 state-layer 的 ::after 冲突，直接用 Radix 触发器，底边线用 ::before 画（换页签时的滑动标记照它画）；
          当前项的 2px 底边线只有文字那么宽，压在列表的分隔线上。左右内边距 8px：内缩 2px 的焦点线离文字 6px；
          页签条整体左移 8px，第一个页签的字和页面左边线对齐，分隔线从左边线起画 */}
      {tabs.map((t) => (
        <TabsPrimitive.Trigger
          key={t.value}
          value={t.value}
          data-tour={t.tour}
          {...pointerFocusProps({})}
          onPointerEnter={onIntent && (() => onIntent(t.value))}
          onFocus={onIntent && (() => onIntent(t.value))}
          className="state-layer focus-ring inline-flex h-10 shrink-0 pointer-coarse:h-11 items-center rounded-t-sm px-2 text-sm whitespace-nowrap text-muted-foreground [--focus-ring-offset:-2px] before:absolute before:inset-x-2 before:bottom-0 before:h-0.5 before:bg-(--semantic-color-text-link) before:opacity-0 data-[state=active]:font-semibold data-[state=active]:text-(--semantic-color-text-link) data-[state=active]:before:opacity-100"
        >
          {t.label}
        </TabsPrimitive.Trigger>
      ))}
    </TabsList>
  );
}
