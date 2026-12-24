"use client";

import { useMemo, useState } from "react";
import { ActionButton, ButtonGroup } from "@/components/ds/controls";
import { Liquid, type LiquidBlob } from "@/components/ds/liquid";
import { LIQUID_DEFAULTS, type LiquidOptions } from "@/lib/liquid/defaults";
import { type SliderSpec, TuneActions, TuneSlider } from "./tune";

const CONTROLS: (SliderSpec & { key: keyof LiquidOptions })[] = [
  { key: "blend", label: "粘连", hint: "靠多近开始融在一起，连接处的弧有多大", min: 0, max: 100, step: 1 },
  { key: "drift", label: "浮动", hint: "停下来后副块轻轻动的幅度，0 是不动", min: 0, max: 20, step: 0.5 },
  { key: "period", label: "浮动周期", hint: "一个来回几秒", min: 0.4, max: 6, step: 0.1 },
  { key: "shadow", label: "投影", hint: "整块下面的影子", min: 0, max: 0.4, step: 0.01 },
];

const Lines = () => (
  <span className="grid flex-1 gap-2">
    <span className="h-1.5 w-full rounded-full bg-(--ui-track)" />
    <span className="h-1.5 w-2/3 rounded-full bg-(--ui-track)" />
  </span>
);
const Dot = () => <span className="size-6 shrink-0 rounded-full bg-(--ui-track) ring-2 ring-card" />;
const Tip = ({ children }: { children?: string }) => <span className="grid size-full place-items-center text-xs font-semibold whitespace-nowrap">{children}</span>;

/** 三种形态，两块 id 不变，切换时形状流过去 */
const SCENES: { name: string; blobs: LiquidBlob[] }[] = [
  {
    name: "消息",
    blobs: [
      { id: "body", x: 26, y: 78, width: 252, height: 90, radius: 32, children: <span key="m" className="flex h-full animate-in items-center gap-3 px-4 pr-12 fade-in"><span className="size-8 shrink-0 rounded-full bg-(--ui-track)" /><Lines /></span> },
      { id: "tip", x: 246, y: 142, width: 44, height: 40, radius: 14 },
    ],
  },
  {
    name: "分享",
    blobs: [
      { id: "body", x: 12, y: 74, width: 224, height: 98, radius: 22, children: <span key="s" className="flex h-full animate-in items-center gap-3 px-4 fade-in"><span className="flex -space-x-1.5"><Dot /><Dot /><Dot /></span><Lines /></span> },
      { id: "tip", x: 226, y: 101, width: 78, height: 44, radius: 15, children: <Tip>分享</Tip> },
    ],
  },
  {
    name: "网格",
    blobs: [
      { id: "body", x: 36, y: 62, width: 248, height: 162, radius: 18, children: <span key="g" className="grid h-full animate-in grid-cols-2 gap-1.5 p-2 fade-in">{[0, 1, 2, 3].map((i) => <span key={i} className="rounded-lg bg-(--ui-track)" />)}</span> },
      { id: "tip", x: 42, y: 30, width: 78, height: 46, radius: 16, children: <Tip>网格</Tip> },
    ],
  },
];

export function LiquidPlayground() {
  const [options, setOptions] = useState(LIQUID_DEFAULTS);
  const [scene, setScene] = useState(0);
  const changed = CONTROLS.some((c) => options[c.key] !== LIQUID_DEFAULTS[c.key]);
  const blobs = useMemo(() => SCENES[scene].blobs, [scene]);
  return (
    <div className="grid gap-8 border-t pt-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid h-72 place-items-center overflow-hidden rounded-3xl border">
          <Liquid blobs={blobs} options={options} className="h-64 w-80" />
        </div>
        <ButtonGroup size="s">
          {SCENES.map((s, i) => (
            <ActionButton key={s.name} aria-pressed={i === scene} onClick={() => setScene(i)} className={i === scene ? undefined : "bg-secondary text-foreground"}>
              {s.name}
            </ActionButton>
          ))}
        </ButtonGroup>
      </div>
      <div className="flex flex-col gap-3">
        {CONTROLS.map((c) => (
          <TuneSlider key={c.key} spec={c} value={options[c.key]} onChange={(v) => setOptions((o) => ({ ...o, [c.key]: v }))} />
        ))}
        <TuneActions value={options} changed={changed} onReset={() => setOptions(LIQUID_DEFAULTS)} />
      </div>
    </div>
  );
}
