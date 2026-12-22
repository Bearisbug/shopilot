"use client";

import * as m from "motion/react-m";
import { useState } from "react";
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
    { opacity: 0, scale: 0.96 },
    { opacity: 1, scale: 1 },
  ],
  enter: [
    { opacity: 0, y: 8 },
    { opacity: 1, y: 0 },
  ],
  move: [{ x: 0 }, { x: 160 }],
} as const;
const TIMING = { pop: ["popExit", "pop"], enter: ["exit", "enter"], move: ["move", "move"] } as const;

/** 点一下在两个状态之间切换一次，用的就是产品里的时长和缓动 */
export function MotionDemo({ kind, labels }: { kind: keyof typeof POSES; labels: readonly [string, string] }) {
  const [on, setOn] = useState(true);
  const step = on ? 1 : 0;
  return (
    <div className="flex items-center gap-6">
      <ActionButton size="s" className="w-16" onClick={() => setOn((v) => !v)}>
        {labels[on ? 0 : 1]}
      </ActionButton>
      <div className="w-50">
        <m.div aria-hidden="true" initial={false} animate={POSES[kind][step]} transition={MOTION[TIMING[kind][step]]} className="h-10 w-10 origin-top-left rounded-lg bg-foreground" />
      </div>
    </div>
  );
}
