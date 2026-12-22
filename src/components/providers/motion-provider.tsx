"use client";

import { LazyMotion, MotionConfig } from "motion/react";
import { MOTION } from "@/lib/motion";

const loadFeatures = () => import("@/lib/motion-features").then((m) => m.default);

/**
 * 全站动效由 Motion 驱动：组件用 `motion/react-m` 的 m.*，时长和缓动取 lib/motion.ts。
 * 动画引擎在页面可交互之后才下载；strict 会拦下 motion.*，它会把整个引擎打进首屏。
 * 系统开了「减少动态效果」时位移和缩放直接到位，只留淡入淡出
 */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user" transition={MOTION.enter}>
        {children}
      </MotionConfig>
    </LazyMotion>
  );
}
