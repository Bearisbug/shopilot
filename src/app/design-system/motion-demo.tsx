"use client";

import { animate } from "motion/mini";
import { useRef, useState } from "react";
import { ActionButton } from "@/components/ds/controls";
import { ProductCard, ProductImage } from "@/components/ds/display";
import { List, ListMotion, ListRow } from "@/components/ds/list";
import { takeOff, useLanding } from "@/components/ds/magic-move";
import { dsTiming } from "@/lib/ds-config";
import { MOTION } from "@/lib/motion";
import { product } from "../ui-test/mock";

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

const DEMO_ROWS = [
  { id: "T-1185", platform: "TikTok" },
  { id: "T-1183", platform: "TikTok" },
  { id: "T-1174", platform: "Shopee" },
  { id: "T-1168", platform: "TikTok" },
  { id: "T-1161", platform: "Shopee" },
];
const DEMO_FILTERS = ["全部", "TikTok", "Shopee"];

/** 列表逐行淡入，换筛选时柔和过渡，用的就是 components/ds/list.tsx */
export function ListDemo() {
  const [filter, setFilter] = useState(DEMO_FILTERS[0]);
  const [run, setRun] = useState(0);
  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex gap-2">
        {DEMO_FILTERS.map((f) => (
          <ActionButton key={f} size="s" aria-pressed={f === filter} className={f === filter ? undefined : "opacity-50"} onClick={() => setFilter(f)}>
            {f}
          </ActionButton>
        ))}
        <ActionButton size="s" onClick={() => setRun(run + 1)}>
          重播
        </ActionButton>
      </div>
      <div className="h-50 w-60">
        <ListMotion key={run}>
          <List>
            {DEMO_ROWS.filter((r) => filter === "全部" || r.platform === filter).map((r, i) => (
              <ListRow key={r.id} index={i} className="flex h-10 items-center justify-between border-b text-sm">
                <span className="font-medium">{r.id}</span>
                <span className="text-muted-foreground">{r.platform}</span>
              </ListRow>
            ))}
          </List>
        </ListMotion>
      </div>
    </div>
  );
}

const DEMO_IMAGE = product("#d9dde6", "#1f2937");
function Landed({ id }: { id: string }) {
  return <ProductCard ref={useLanding<HTMLDivElement>(id)} image={DEMO_IMAGE} title="OBSBOT Tiny 2 Lite 4K PTZ Webcam" price="MYR 799.00" />;
}

/** 右边的图飞进左边新出现的卡片，用的就是 components/ds/magic-move.ts */
export function MagicDemo() {
  const [run, setRun] = useState(0);
  const image = useRef<HTMLSpanElement>(null);
  const go = () => {
    takeOff(`demo-${run + 1}`, image.current);
    setRun(run + 1);
  };
  return (
    <div className="flex h-60 w-full max-w-xl items-stretch gap-6">
      <div className="flex min-w-0 flex-1 items-end">{run > 0 && <Landed key={run} id={`demo-${run}`} />}</div>
      <div className="flex flex-col items-end gap-3">
        <ProductImage ref={image} src={DEMO_IMAGE} className="size-18" />
        <ActionButton size="s" onClick={go}>
          发送
        </ActionButton>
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
        <div ref={box} aria-hidden="true" style={POSES[kind][1]} className="size-10 origin-top-left rounded-lg bg-(--ui-solid)" />
      </div>
    </div>
  );
}
