"use client";

import { domAnimation, LazyMotion, type MotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import * as m from "motion/react-m";
import { useEffect } from "react";
import { cn } from "@/lib/utils";

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** 转轮上的一个数字：离现在的数差几格就挪几行，超过半圈从另一边绕过来 */
function Face({ turn, digit }: { turn: MotionValue<number>; digit: number }) {
  const y = useTransform(turn, (v) => {
    const off = (((digit - v) % 10) + 10) % 10;
    return `${(off > 5 ? off - 10 : off) * 100}%`;
  });
  return (
    <m.span className="absolute inset-0" style={{ y }}>
      {digit}
    </m.span>
  );
}

/** 一位数字：count 是这一位及以上一共走了多少，个位走 10 格，十位才走 1 格 */
function Wheel({ count }: { count: number }) {
  const still = useReducedMotion();
  const turn = useSpring(count, { stiffness: 420, damping: 38 });
  useEffect(() => {
    if (still) turn.jump(count);
    else turn.set(count);
  }, [turn, count, still]);
  return (
    <span className="relative inline-block h-[1lh] w-[1ch] overflow-hidden text-center mask-[linear-gradient(transparent,black_25%,black_75%,transparent)]">
      {DIGITS.map((d) => (
        <Face key={d} turn={turn} digit={d} />
      ))}
    </span>
  );
}

/** 滚动的数字：数变了，每一位像转轮一样滚到新的数。decimals 是固定几位小数，位数不跳。减少动态效果时直接换。只给眼睛看，读屏的文字由外面给 */
export function RollingNumber({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  // 换成整数再拆位，避开小数误差
  const whole = Math.round(Math.abs(value) * 10 ** decimals);
  const length = Math.max(String(whole).length, decimals + 1);
  return (
    <LazyMotion features={domAnimation}>
      <span aria-hidden="true" className={cn("inline-flex tabular-nums", className)}>
        {value < 0 && whole > 0 && "-"}
        {Array.from({ length }, (_, i) => length - 1 - i).map((place) => (
          // 按离末位多远认，进位多出一位时，其他位接着滚
          <span key={place} className="inline-flex">
            <Wheel count={Math.floor(whole / 10 ** place)} />
            {place === decimals && decimals > 0 && "."}
          </span>
        ))}
      </span>
    </LazyMotion>
  );
}
