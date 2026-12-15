"use client";

// 知识库页签条（管理视图与只读视图共用）：窄屏放不下时横向滑动（data-hscroll="intended"），滚动条隐藏、仍可滑（RESP-016）；
// 还有内容的一侧渐隐，到头不渐隐（RESP-021）。用首尾页签是否完全可见来判断，写成 IntersectionObserver，不监听 scroll 事件；
// 当前页签（打开带 ?tab= 的链接、切页签后）滚进可见区，scroll-padding 让它不停在渐隐带里
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { TabsList } from "@/components/ui/tabs";

const FADE = 24;

export function KbTabList({ tabs, value, label }: { tabs: ReadonlyArray<{ value: string; label: React.ReactNode }>; value: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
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
  }, [tabs.length]);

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
  }, [value]);

  const s = more.start ? FADE : 0;
  const e = more.end ? FADE : 0;
  return (
    <TabsList
      ref={ref}
      variant="line"
      aria-label={label}
      data-hscroll="intended"
      className="scroll-nav w-full justify-start gap-5 overflow-x-auto rounded-none border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto"
      style={{
        scrollPaddingInline: FADE,
        // 不透明底减去两端渐变带；带宽为 0 时不遮任何内容
        mask: `linear-gradient(#000, #000) no-clip subtract, linear-gradient(to right, #000, transparent) 0 0 / ${s}px 100% no-repeat no-clip, linear-gradient(to right, transparent, #000) 100% 0 / ${e}px 100% no-repeat no-clip`,
      }}
    >
      {/* 共享 TabsTrigger 的 line 变体与 state-layer 的 ::after 冲突，直接用 Radix 触发器画底边线 */}
      {tabs.map((t) => (
        <TabsPrimitive.Trigger
          key={t.value}
          value={t.value}
          className="state-layer focus-ring -mb-px inline-flex h-10 shrink-0 items-center rounded-t-sm border-b-2 border-transparent px-1 text-sm whitespace-nowrap text-muted-foreground data-[state=active]:border-(--semantic-color-text-link) data-[state=active]:font-semibold data-[state=active]:text-(--semantic-color-text-link)"
        >
          {t.label}
        </TabsPrimitive.Trigger>
      ))}
    </TabsList>
  );
}
