"use client";

import { useState } from "react";
import { ActionButton, IconButton, LineTabs } from "@/components/ds/controls";
import { ProductImage } from "@/components/ds/display";
import { PaneResizer } from "@/components/ds/pane-resizer";
import { RevealSlot } from "@/components/ds/reveal-slot";
import { RollingNumber } from "@/components/ds/rolling-number";

/* 从页面里收进来的零件的样例，各自记值 */

export function LineTabsDemo() {
  const [value, setValue] = useState<"all" | "ai" | "human">("all");
  return <LineTabs label="示例横排页签" items={{ all: "全部", ai: "AI", human: "人工" }} value={value} onValueChange={setValue} />;
}

export function ResizerDemo() {
  const [width, setWidth] = useState(160);
  return (
    <div className="relative grid h-32 w-full max-w-md overflow-hidden rounded-lg border bg-card" style={{ gridTemplateColumns: `${width}px minmax(0,1fr)` }}>
      <p className="p-4 text-xs text-muted-foreground tabular-nums">宽 {width}</p>
      <p className="border-l p-4 text-xs text-muted-foreground">拖中间的线</p>
      <PaneResizer label="示例分栏线" grow="right" measure={() => ({ width, min: 120, max: 280 })} onResize={setWidth} onReset={() => setWidth(160)} className="col-start-2" />
    </div>
  );
}

export function RollingDemo() {
  const [value, setValue] = useState(1184);
  return (
    <div className="flex items-center gap-4">
      <RollingNumber value={value} className="text-sm font-medium" />
      <ActionButton tone="quiet" size="s" onClick={() => setValue((v) => (v === 1184 ? 2367 : 1184))}>
        换个数
      </ActionButton>
    </div>
  );
}

export function RevealDemo({ src }: { src: string }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="flex h-12 items-center gap-1">
      <RevealSlot open={open} width={60}>
        {open && <ProductImage src={src} className="size-11" />}
      </RevealSlot>
      <IconButton icon="delivery_truck_speed" label="发卡片" />
      <ActionButton tone="quiet" size="s" onClick={() => setOpen(!open)}>
        {open ? "拿掉" : "放回"}
      </ActionButton>
    </div>
  );
}
