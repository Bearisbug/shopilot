"use client";

import { useServerInsertedHTML } from "next/navigation";
import { useRef } from "react";
import { THEME_SCRIPT } from "@/lib/ds-theme";

/** 把判断明暗的脚本随首屏 HTML 发下去；站内跳转时不需要，由 useFollowTheme 接手 */
export function ThemeScript() {
  const sent = useRef(false);
  useServerInsertedHTML(() => {
    if (sent.current) return null;
    sent.current = true;
    return <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />;
  });
  return null;
}
