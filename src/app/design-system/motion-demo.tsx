"use client";

import { animate } from "motion/mini";
import { useRef, useState } from "react";
import { ActionButton } from "@/components/ds/controls";
import { dsTiming } from "@/lib/ds-config";
import { MOTION } from "@/lib/motion";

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
/** 退场用固定的短时长；没有的（滑动）两头都走弹簧 */
const EXIT = { pop: MOTION.popExit, enter: MOTION.exit, move: null } as const;

/** 重播一次页面入场，用的就是 theme.css 里的 data-enter */
export function EnterDemo() {
  const [run, setRun] = useState(0);
  return (
    <div className="flex items-center gap-6">
      <ActionButton size="s" onClick={() => setRun(run + 1)}>
        重播
      </ActionButton>
      <div key={run} data-enter="" aria-hidden="true" className="flex gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-16 w-24 rounded-lg bg-card" />
        ))}
      </div>
    </div>
  );
}

/** 点一下在两个状态之间切换一次，用的就是组件里的弹簧和退场时长 */
export function MotionDemo({ kind, labels }: { kind: keyof typeof POSES; labels: readonly [string, string] }) {
  const [on, setOn] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const next = on ? 0 : 1;
    setOn(!on);
    if (!box.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    animate(box.current, POSES[kind][next], still ? { duration: 0 } : (!next && EXIT[kind]) || dsTiming(box.current, MOTION.move));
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
