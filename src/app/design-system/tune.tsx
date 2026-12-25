"use client";

import { useState } from "react";
import { ActionButton, ButtonGroup } from "@/components/ds/controls";
import { cn } from "@/lib/utils";

export type SliderSpec = { key: string; label: string; hint: string; min: number; max: number; step: number };

const TRACK =
  "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--primary)_var(--fill),var(--ui-track)_var(--fill))] [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[linear-gradient(to_right,var(--primary)_var(--fill),var(--ui-track)_var(--fill))]";
const THUMB =
  "[&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary";

/** 一条参数滑杆：名字、当前值、一句说明 */
export function TuneSlider({ spec, value, onChange }: { spec: SliderSpec; value: number; onChange: (value: number) => void }) {
  return (
    <label className="grid grid-cols-[1fr_auto] gap-x-3 text-sm">
      <span>
        {spec.label} <code className="t-micro text-muted-foreground">{spec.key}</code>
      </span>
      <span className="tabular-nums">{value}</span>
      <input
        type="range"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
        // 底槽自己画：用 accent-color 时，浏览器会按主色深浅擅自把底槽换成白色
        style={{ "--fill": `${((value - spec.min) / (spec.max - spec.min)) * 100}%` } as React.CSSProperties}
        className={cn("focus-ring col-span-2 mt-1.5 h-4 w-full cursor-pointer appearance-none rounded-full bg-transparent", TRACK, THUMB)}
      />
      <span className="t-micro col-span-2 text-muted-foreground">{spec.hint}</span>
    </label>
  );
}

/** 复制参数、恢复默认 */
export function TuneActions({ value, changed, onReset }: { value: object; changed: boolean; onReset: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <ButtonGroup size="s">
      <ActionButton onClick={copy}>{copied ? "已复制" : "复制参数"}</ActionButton>
      <ActionButton onClick={onReset} disabled={!changed} className="bg-secondary text-foreground">
        恢复默认
      </ActionButton>
    </ButtonGroup>
  );
}
