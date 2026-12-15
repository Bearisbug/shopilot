"use client";

import { useEffect } from "react";

/* 阅读线是视口中线。观察区的上沿伸到页面顶端之外、下沿收在中线，
   所以「与观察区相交」就等于「这一节的顶边已经到线或越过线」，哪怕整节已经滚出视口上方。
   每一节的判定只看它此刻的位置，不看是怎么滚过来的：瞬间跳转（减少动效、Home 键、拖滚动条）跨过好几节时，
   每一节的状态变化都会各自通知到，不留下过期的记录。 */
const READING_LINE = "100000px 0px -50% 0px";

/**
 * 直达锚点的当前位置（REQ-SITE-001、PAGE-SITE）：只做增强，不渲染任何内容。
 * 当前节是文档顺序里最后一个顶边到达阅读线的顶层 section[id]；
 * 三处锚点列表（.site-anchors）里 href 指向它的链接标 aria-current="location"，样式见 site.css。
 * 列表里没有这一节的链接时，这个列表不标任何一项：页首、工作台示例、常见问题都是这样。
 * 两节之间的空隙仍算前一节，标记不会在空隙里闪灭。只在当前节变化时写属性。
 */
export function AnchorSpy() {
  useEffect(() => {
    const root = document.querySelector(".site-root");
    if (!root) return;

    const sections: HTMLElement[] = [];
    root.querySelectorAll<HTMLElement>("section[id]").forEach((section) => {
      if (!section.parentElement?.closest("section[id]")) sections.push(section);
    });
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('.site-anchors a[href^="#"]'));

    const reached = new Set<Element>();
    let current = "";

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) reached.add(entry.target);
          else reached.delete(entry.target);
        }
        let next = "";
        for (const section of sections) {
          if (reached.has(section)) next = section.id;
        }
        if (next === current) return;
        current = next;
        const href = `#${next}`;
        for (const link of links) {
          if (link.getAttribute("href") === href) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        }
      },
      { rootMargin: READING_LINE },
    );
    for (const section of sections) observer.observe(section);

    return () => {
      observer.disconnect();
      for (const link of links) link.removeAttribute("aria-current");
    };
  }, []);

  return null;
}
