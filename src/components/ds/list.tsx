"use client";

import { AnimatePresence, domMax, LayoutGroup, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import { Children, useState } from "react";
import { TableBody, TableRow } from "@/components/ui/table";
import { getSpring } from "@/lib/ds-config";
import { MOTION } from "@/lib/motion";

/* 列表动效，用 Motion 的 AnimatePresence 和 layout：
   第一次出现，各行逐个淡入、上浮一点（theme.css 的 data-enter="list"，用 CSS 写，脚本没加载完也能播）；
   之后增减、换序，走的行先淡出，留下的滑到新位置，新来的逐个淡入。快慢跟全局弹簧的速度，但不回弹：一屏几十行一起弹会很浮夸 */

/** 先让走的行淡出、留下的行让位，80 毫秒后新行开始出；前 8 行依次晚 25 毫秒，再往后和第 8 行一起出 */
const delay = (i: number) => 0.08 + Math.min(i, 7) * 0.025;

/** 临界阻尼：滑到位就停，不冲过头 */
function spring() {
  const { omega } = getSpring();
  return { type: "spring", stiffness: omega ** 2, damping: 2 * omega } as const;
}

const row = (i: number) => ({
  layout: "position" as const,
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { ...spring(), delay: delay(i) } },
  exit: { opacity: 0, transition: MOTION.exit },
  transition: { layout: spring() },
});

/** 包住会变长变短的列表和它下面的内容：下面的内容用 ListBelow，列表高度变了会跟着滑，不跳。滚动容器用 ListScroll */
export function ListMotion({ children }: { children: React.ReactNode }) {
  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        <LayoutGroup>{children}</LayoutGroup>
      </MotionConfig>
    </LazyMotion>
  );
}

/** 列表所在的滚动容器：让 Motion 量位置时扣掉滚动距离 */
export function ListScroll(props: React.ComponentProps<typeof m.main>) {
  return <m.main layoutScroll {...props} />;
}

export function ListBelow(props: React.ComponentProps<typeof m.div>) {
  return <m.div layout="position" transition={{ layout: spring() }} {...props} />;
}

/** 列表空了的提示：等走的行淡完再淡入 */
export function ListEmpty(props: React.ComponentProps<typeof m.p>) {
  return <m.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ ...MOTION.enter, delay: MOTION.exit.duration }} {...props} />;
}

/** 首次入场播完就交给 Motion；还没播完时列表就变了，也立刻交出去 */
function useFirstEnter(children: React.ReactNode) {
  const keys = Children.toArray(children).map((c) => (typeof c === "object" && "key" in c ? c.key : "")).join();
  const [first] = useState(keys);
  const [live, setLive] = useState(false);
  if (!live && keys !== first) setLive(true);
  return {
    "data-enter": live ? undefined : "list",
    onAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void (e.target === e.currentTarget.lastElementChild && setLive(true)),
  };
}

/** 普通列表，里面放 ListRow，每行给 key 和序号 */
export function List({ children, ...props }: React.ComponentProps<"ul">) {
  const enter = useFirstEnter(children);
  return (
    <ul {...props} {...enter}>
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </ul>
  );
}
export function ListRow({ index, ...props }: { index: number } & React.ComponentProps<typeof m.li>) {
  return <m.li {...row(index)} {...props} />;
}

/** 表格的列表体，里面放 ListTableRow */
export function ListTableBody({ children, ...props }: React.ComponentProps<typeof TableBody>) {
  const enter = useFirstEnter(children);
  return (
    <TableBody {...props} {...enter}>
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </TableBody>
  );
}
const MotionTableRow = m.create(TableRow);
export function ListTableRow({ index, ...props }: { index: number } & React.ComponentProps<typeof MotionTableRow>) {
  return <MotionTableRow {...row(index)} {...props} />;
}
