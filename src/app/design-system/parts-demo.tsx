"use client";

import { useState } from "react";
import { ActionButton, ButtonGroup, IconButton, LineTabs } from "@/components/ds/controls";
import { ProductImage } from "@/components/ds/display";
import { MoveRow } from "@/components/ds/move-row";
import { PaneResizer } from "@/components/ds/pane-resizer";
import { RevealSlot } from "@/components/ds/reveal-slot";
import { RollingNumber } from "@/components/ds/rolling-number";
import { Toaster, toast } from "@/components/ds/toast";

/* 从页面里收进来的零件的样例，各自记值 */

export function LineTabsDemo() {
  const [value, setValue] = useState<"all" | "ai" | "human">("all");
  return <LineTabs label="示例横排页签" items={{ all: "全部", ai: "AI", human: "人工" }} value={value} onValueChange={setValue} />;
}

export function MoveRowDemo() {
  const [mine, setMine] = useState(false);
  return (
    <div className="flex w-full max-w-sm justify-end">
      <ButtonGroup className="relative">
        <MoveRow state={String(mine)}>
          <IconButton key="resolve" variant="outline" icon="check_circle" label="标记已解决" />
          <IconButton key="ticket" variant="outline" icon="assignment" label="建工单" />
          {mine && <IconButton key="ai" variant="outline" icon="smart_toy" label="交给 AI 接待" onClick={() => setMine(false)} />}
          {mine ? (
            <ActionButton key="unclaim" tone="outline" onClick={() => setMine(false)}>
              取消认领
            </ActionButton>
          ) : (
            <ActionButton key="take" icon="room_service" onClick={() => setMine(true)}>
              接手
            </ActionButton>
          )}
        </MoveRow>
      </ButtonGroup>
    </div>
  );
}

export function ToastDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionButton tone="quiet" onClick={() => toast("改动还没保存", { description: "再打开可以接着改，保存后才生效。" })}>
        告知
      </ActionButton>
      <ActionButton tone="quiet" onClick={() => toast.success("订单已取消")}>
        做成了
      </ActionButton>
      <ActionButton tone="quiet" onClick={() => toast.error("没有取消成功", { description: "订单已经发货。" })}>
        没做成
      </ActionButton>
      <ActionButton tone="quiet" onClick={() => toast.success("工单已作废", { action: { label: "撤销", onClick: () => {} } })}>
        能撤销
      </ActionButton>
      <Toaster />
    </div>
  );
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
