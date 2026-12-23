"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ActionButton, ButtonGroup } from "@/components/ds/controls";
import { PersonAvatar } from "@/components/ds/display";
import { initialNav, NavBar, NavTabs } from "@/components/ds/nav-bar";
import { type AvatarSource, readAvatarUrl } from "@/lib/default-avatar";
import { DS_DEFAULTS, getDsConfig, springCurve, subscribeDsConfig, tuneDs } from "@/lib/ds-config";
import { NAV_TABS } from "../ui-test/mock";
import { MotionDemo } from "./motion-demo";

export const SAMPLE_NAMES = ["Vandat", "JACKCRING", "Hafiz Rahman", "Siti Aminah", "Nguyễn Thảo", "สมชาย", "陈小明", "Felix"];

export const useDsConfig = () => useSyncExternalStore(subscribeDsConfig, getDsConfig, () => DS_DEFAULTS);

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

const SPRING: SliderSpec[] = [
  { key: "speed", label: "速度", hint: "越大越快", min: 5, max: 30, step: 0.5 },
  { key: "damping", label: "阻尼", hint: "越小回弹越多", min: 0.3, max: 0.95, step: 0.01 },
];

export function ConfigPanel() {
  const config = useDsConfig();
  const [nav, setNav] = useState(() => initialNav(NAV_TABS));
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-8 border-t pt-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <h3 className="text-sm font-medium">动效弹簧</h3>
          <MotionDemo kind="move" labels={["滑回", "滑动"]} />
          <NavBar aria-label="弹簧示例" className="w-full rounded-lg">
            <NavTabs tabs={NAV_TABS} value={nav} onValueChange={setNav} />
          </NavBar>
          <p className="t-body text-muted-foreground">弹出、进场、展开、滑动都走这一条弹簧，包括底部导航和液态玻璃。现在从头到停稳 {springCurve(config).ms} 毫秒。</p>
        </div>
        <div className="flex flex-col gap-3">
          {SPRING.map((s) => {
            const key = s.key as "speed" | "damping";
            return <TuneSlider key={key} spec={s} value={config[key]} onChange={(v) => tuneDs({ [key]: v })} />;
          })}
        </div>
      </div>
      <AvatarConfig key={config.avatar} url={config.avatar} />
      <div className="flex flex-col gap-3 border-t pt-6">
        <TuneActions value={config} changed={Object.entries(DS_DEFAULTS).some(([k, v]) => config[k as keyof typeof config] !== v)} onReset={() => tuneDs(null)} />
        <p className="t-micro text-muted-foreground">调整只存在这台浏览器里，测试站一起变。定稿后复制参数写进 DS_DEFAULTS，才对所有人生效。</p>
      </div>
    </div>
  );
}

function AvatarConfig({ url }: { url: string }) {
  const [draft, setDraft] = useState(url);
  const [error, setError] = useState("");
  const [source, setSource] = useState<AvatarSource>();
  useEffect(() => {
    let on = true;
    readAvatarUrl(url).then((s) => on && setSource(s), () => {});
    return () => void (on = false);
  }, [url]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await readAvatarUrl(draft);
      setError("");
      tuneDs({ avatar: draft.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : "这个地址用不了");
    }
  };

  return (
    <div className="grid gap-8 border-t pt-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-3">
        <h3 className="text-sm font-medium">默认头像</h3>
        <label htmlFor="avatar-url" className="t-body text-muted-foreground">
          粘贴 DiceBear 的地址，自动认出画风和参数，全局一起换。画风在{" "}
          <a href="https://www.dicebear.com/styles/" target="_blank" rel="noreferrer" className="focus-ring rounded-sm text-(--semantic-color-text-link)">
            DiceBear 官网
          </a>{" "}
          挑
        </label>
        <div className="flex gap-2">
          <input
            id="avatar-url"
            type="url"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={!!error}
            aria-describedby="avatar-note"
            spellCheck={false}
            className="focus-ring h-9 min-w-0 flex-1 rounded-lg bg-muted px-3 text-sm"
          />
          <ActionButton type="submit">应用</ActionButton>
        </div>
        <p id="avatar-note" role="status" className="t-body text-muted-foreground">
          {error ? (
            <span className="text-destructive">{error}</span>
          ) : (
            source && (
              <>
                画风 {source.name}，许可 {source.license}
                {source.license.startsWith("CC BY") && "（正式用要署名作者）"}
                {source.ignored.length > 0 && `。没认出的参数：${source.ignored.join("、")}`}
              </>
            )
          )}
        </p>
      </form>
      <div className="flex flex-wrap content-start gap-2">
        {SAMPLE_NAMES.map((n) => (
          <PersonAvatar key={n} name={n} />
        ))}
      </div>
    </div>
  );
}
