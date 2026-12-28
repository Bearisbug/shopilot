"use client";

import { useEffect } from "react";

/** 滚到时播一次的入场（PAGE-SITE）：给 [data-reveal] 标 data-in，样式见 site-chapters.css。不渲染任何内容 */
export function SiteReveal() {
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          target.setAttribute("data-in", "");
          seen.unobserve(target);
        }
      },
      { rootMargin: "0px 0px -20% 0px" },
    );
    document.querySelectorAll(".site-root [data-reveal]").forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, []);
  return null;
}
