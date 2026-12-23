"use client";

import { useState } from "react";
import { ActionButton, ButtonGroup } from "@/components/ds/controls";

export type SliderSpec = { key: string; label: string; hint: string; min: number; max: number; step: number };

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
        className="focus-ring col-span-2 mt-1.5 h-4 w-full cursor-pointer accent-primary"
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
