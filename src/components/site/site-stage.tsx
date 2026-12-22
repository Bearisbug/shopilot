"use client";

import { useEffect, useRef } from "react";
import { Pause, Play } from "lucide-react";
import type { SiteCopy } from "./content";

/**
 * 官网画面的入口：页面可用以后才取画面脚本，再让它接管各章的画面。
 * 取不到脚本或浏览器画不了 WebGL2 时，拿掉页面根的 data-film，各章退回普通段落。
 * 按钮停下和恢复全页自动播放的动画（MOTION-045），画面真正动起来以后才出现。
 */
export function SiteStage({ copy }: { copy: SiteCopy["motion"] }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".site-root");
    const toggle = button.current;
    if (!root || !toggle) return;
    let stop: (() => void) | null = null;
    let left = false;
    import("./stage/player")
      .then(({ play }) => {
        if (left) return;
        stop = play(root, toggle);
        if (!stop) delete root.dataset.film;
      })
      .catch(() => {
        delete root.dataset.film;
      });
    return () => {
      left = true;
      stop?.();
    };
  }, []);
  return (
    <button ref={button} type="button" hidden aria-label={copy.pause} data-pause={copy.pause} data-play={copy.play} className="site-motion state-layer focus-ring">
      <Pause aria-hidden className="site-motion-pause" />
      <Play aria-hidden className="site-motion-play" />
    </button>
  );
}
