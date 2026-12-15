"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { useState } from "react";

/**
 * 卡片里换页时的衔接。直接打开的那一页不做入场；之后每换到另一个认证页（含浏览器前进后退），新内容淡入一次（.auth-swap）。
 * 卡片、标志和衬底都在这一层外面，换页时不动。
 */
export function LoginFrame({ children }: { children: React.ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const [shown, setShown] = useState(segment);
  const [moved, setMoved] = useState(false);
  if (shown !== segment) {
    setShown(segment);
    setMoved(true);
  }
  return (
    <div key={segment} className={moved ? "auth-swap" : undefined}>
      {children}
    </div>
  );
}
