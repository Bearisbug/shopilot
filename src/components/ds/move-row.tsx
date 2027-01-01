"use client";

import { AnimatePresence, domMax, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import { Children, isValidElement } from "react";
import { getSpring } from "@/lib/ds-config";
import { MOTION } from "@/lib/motion";

/** 一排会增减、会换的按钮：走的原地淡出，新来的在自己的位置上淡入，留下的滑到新位置，不跳、不回弹。
 *  放在按钮组里，按右边对齐。每个孩子写 key，同一个 key 算同一个按钮；state 变了才量位置，拖分栏线这类尺寸变化不带动画 */
export function MoveRow({ state, children }: { state: string; children: React.ReactNode }) {
  const { omega } = getSpring();
  const spring = { type: "spring", stiffness: omega ** 2, damping: 2 * omega } as const;
  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        <AnimatePresence initial={false} mode="popLayout" anchorX="right">
          {Children.toArray(children)
            .filter(isValidElement)
            .map((child) => (
              <m.div key={child.key} layout="position" layoutDependency={state} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: spring }} exit={{ opacity: 0, pointerEvents: "none", transition: MOTION.exit }} transition={{ layout: spring }} className="flex shrink-0 items-center">
                {child}
              </m.div>
            ))}
        </AnimatePresence>
      </MotionConfig>
    </LazyMotion>
  );
}
