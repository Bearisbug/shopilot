"use client";

import { domAnimation, LazyMotion, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { getSpring } from "@/lib/ds-config";
import { cn } from "@/lib/utils";

/** 让位：一排按钮中间时有时无的东西。有内容时让出 width，没有时收成 0，旁边的按钮跟着滑过去，不跳。临界阻尼，不冲过头 */
export function RevealSlot({ open, width, className, children }: { open: boolean; width: number; className?: string; children: React.ReactNode }) {
  const still = useReducedMotion();
  const { omega } = getSpring();
  return (
    <LazyMotion features={domAnimation} strict>
      <m.div initial={false} animate={{ width: open ? width : 0 }} transition={still ? { duration: 0 } : { type: "spring", stiffness: omega ** 2, damping: 2 * omega }} className={cn("flex items-center", className)}>
        {children}
      </m.div>
    </LazyMotion>
  );
}
