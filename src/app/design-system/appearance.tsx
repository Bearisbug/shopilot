"use client";

import { setThemeMode, type ThemeMode, useThemeMode } from "@/lib/ds-theme";

const MODES: [ThemeMode, string][] = [["system", "跟随系统"], ["light", "浅色"], ["dark", "暗色"]];

/** 明暗切换：立即生效，测试站一起变。name 区分同一页上的两处 */
export function Appearance({ name }: { name: string }) {
  const mode = useThemeMode();
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">外观</legend>
      {MODES.map(([value, label]) => (
        <label key={value} className="cursor-pointer rounded-full border border-(--ui-solid-line) px-3 py-[0.3125rem] text-[0.8125rem]/4 font-medium select-none has-checked:bg-(--ui-solid) has-checked:text-background has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--focus-ring-color)">
          <input type="radio" name={name} value={value} checked={mode === value} onChange={() => setThemeMode(value)} className="sr-only" />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
