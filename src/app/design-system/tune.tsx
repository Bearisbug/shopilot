"use client";

import { useState } from "react";
import { ActionButton, ButtonGroup } from "@/components/ds/controls";
import { Slider } from "@/components/ds/slider";

export type SliderSpec = { key: string; label: string; hint: string; min: number; max: number; step: number };

/** 一条参数滑杆：名字、当前值、一句说明 */
export function TuneSlider({ spec, value, onChange }: { spec: SliderSpec; value: number; onChange: (value: number) => void }) {
  return (
    <Slider
      label={spec.label}
      title={
        <>
          {spec.label} <code className="t-micro font-normal text-muted-foreground">{spec.key}</code>
        </>
      }
      note={spec.hint}
      value={value}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      onValueChange={onChange}
    />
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
