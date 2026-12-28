"use client";

import { animate } from "motion/mini";
import { useRef, useState } from "react";
import { ActionButton } from "@/components/ds/controls";
import { MOTION } from "@/lib/motion";

const CURVE = { pop: "快起慢停", popExit: "慢起快走", enter: "快起慢停", exit: "慢起快走", swap: "两头慢", move: "两头慢" } as const;

/** 时长和缓动，直接读 lib/motion.ts */
export function motionSpec(...keys: (keyof typeof MOTION)[]) {
  return keys.map((k) => `${MOTION[k].duration * 1000} 毫秒 ${CURVE[k]}`).join(" · ");
}

const POSES = {
  /** 弹出、收起 */
  pop: [
    { opacity: 0, transform: "scale(0.96)" },
    { opacity: 1, transform: "scale(1)" },
  ],
  enter: [
    { opacity: 0, transform: "translateY(8px)" },
    { opacity: 1, transform: "translateY(0px)" },
  ],
  move: [{ transform: "translateX(0px)" }, { transform: "translateX(160px)" }],
} as const;
const TIMING = { pop: ["popExit", "pop"], enter: ["exit", "enter"], move: ["move", "move"] } as const;

/** 点一下在两个状态之间切换一次，用的就是产品里的时长和缓动 */
export function MotionDemo({ kind, labels }: { kind: keyof typeof POSES; labels: readonly [string, string] }) {
  const [on, setOn] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const next = on ? 0 : 1;
    setOn(!on);
    if (!box.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    animate(box.current, POSES[kind][next], still ? { duration: 0 } : MOTION[TIMING[kind][next]]);
  };
  return (
    <div className="flex items-center gap-6">
      <ActionButton size="s" className="w-16" onClick={toggle}>
        {labels[on ? 0 : 1]}
      </ActionButton>
      <div className="w-50">
        <div ref={box} aria-hidden="true" style={POSES[kind][1]} className="size-10 origin-top-left rounded-lg bg-foreground" />
      </div>
    </div>
  );
}
