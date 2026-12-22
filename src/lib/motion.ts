import type { Transition } from "motion/react";

/* 动效的时长（秒）和缓动，和 app/motion.css 的 --motion-* 同值（motion.test.ts 核对）：CSS 写的过渡读那边，Motion 写的读这里 */

type Bezier = [number, number, number, number];
export const EASE = {
  /** 进场：快起慢停 */
  enter: [0.22, 1, 0.36, 1],
  /** 退场：慢起快走 */
  exit: [0.4, 0, 1, 1],
  /** 原地换位置 */
  move: [0.45, 0, 0.55, 1],
} satisfies Record<string, Bezier>;

export const MOTION = {
  /** 菜单、提示：弹出、收起 */
  pop: { duration: 0.15, ease: EASE.enter },
  popExit: { duration: 0.1, ease: EASE.exit },
  /** 弹窗、抽屉、换页：进场、退场 */
  enter: { duration: 0.2, ease: EASE.enter },
  exit: { duration: 0.12, ease: EASE.exit },
  /** 并列内容交叉淡化 */
  swap: { duration: 0.16, ease: EASE.move },
  /** 选中标记滑动 */
  move: { duration: 0.22, ease: EASE.move },
} satisfies Record<string, Transition>;
