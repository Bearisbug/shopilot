"use client";

import { XIcon } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Placement } from "./tour-place";

/** 说明卡的位置：目标旁边、屏幕正中，或窄屏贴在上沿 / 下沿 */
export type CardSpot = Placement | { center: true } | { dock: "top" | "bottom" };

type TipCardProps = Omit<React.ComponentProps<"div">, "title"> & {
  spot: CardSpot;
  title: React.ReactNode;
  body?: React.ReactNode;
  /** 脚部左侧的小字，如「1 / 2」 */
  counter?: React.ReactNode;
  actions?: React.ReactNode;
  onClose?: () => void;
  /** 换到下一个目标时滑过去，第一次出现时不滑 */
  glide?: boolean;
  /** 换步时变化，让内容重新淡入 */
  contentKey?: React.Key;
  /** 找目标期间占位但不可见、不可达 */
  concealed?: boolean;
};

const origin = { bottom: "top", top: "bottom", right: "left", left: "right" };

/** 引导一步的说明卡：非模态对话框，标题即名称；每步把焦点给它，读屏会念出标题 */
export function TipCard({ spot, title, body, counter, actions, onClose, glide, contentKey, concealed, className, style, ...props }: TipCardProps) {
  const titleId = useId();
  const bodyId = useId();
  const position: React.CSSProperties =
    "side" in spot
      ? { left: 0, top: 0, translate: `${spot.x}px ${spot.y}px`, transformOrigin: origin[spot.side] }
      : "center" in spot
        ? { left: "50%", top: "50%", translate: "-50% -50%" }
        : {};
  return (
    <div
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={body ? bodyId : undefined}
      tabIndex={-1}
      inert={concealed || undefined}
      {...props}
      style={{ ...position, ...style }}
      className={cn(
        "fixed z-10 rounded-(--semantic-radius-lg) border border-border bg-popover text-popover-foreground shadow-float outline-none",
        "dock" in spot
          ? cn("inset-x-3 w-auto", spot.dock === "bottom" ? "bottom-[max(0.75rem,env(safe-area-inset-bottom))]" : "top-3")
          : "w-[min(20rem,calc(100vw-1.5rem))]",
        "transition-[opacity,scale] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) starting:opacity-0 motion-safe:starting:scale-96",
        glide && "motion-safe:transition-[opacity,scale,translate] motion-safe:duration-(--semantic-motion-duration-slow)",
        concealed && "opacity-0",
        className,
      )}
    >
      <div key={contentKey} className="grid gap-1.5 p-4 transition-opacity duration-(--semantic-motion-duration-base) starting:opacity-0">
        <div className="flex items-start gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 pt-0.5 text-[0.9375rem] leading-snug font-semibold text-balance">
            {title}
          </h2>
          {onClose && (
            <Button variant="ghost" size="icon-sm" aria-label="结束引导" onClick={onClose} className="-me-2 -mt-1.5 text-muted-foreground pointer-coarse:size-11">
              <XIcon />
            </Button>
          )}
        </div>
        {body && (
          <p id={bodyId} className="text-[0.8125rem] leading-[1.5] text-pretty text-muted-foreground">
            {body}
          </p>
        )}
        {(counter || actions) && (
          <div className="mt-2 flex items-center gap-2">
            <span className="me-auto text-xs text-muted-foreground tabular-nums">{counter}</span>
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}

/** 元素渲染后的尺寸，随变化更新：把返回的 ref 给元素 */
export function useSize<T extends HTMLElement>() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const read = () => setSize((s) => (s.width === el.offsetWidth && s.height === el.offsetHeight ? s : { width: el.offsetWidth, height: el.offsetHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [size, ref] as const;
}
