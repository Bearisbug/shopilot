"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { BootLines, BootMark } from "@/components/ds/boot-screen";
import { ActionButton, FilledTextarea } from "@/components/ds/controls";
import { PersonAvatar } from "@/components/ds/display";
import { initialNav, NavBar, NavTabs } from "@/components/ds/nav-bar";
import { BOOT_LIMIT, cleanLines, linesProblem } from "@/lib/boot-lines";
import { type AvatarSource, readAvatarUrl } from "@/lib/default-avatar";
import { DS_DEFAULTS, getDsConfig, springCurve, subscribeDsConfig, tuneDs } from "@/lib/ds-config";
import { getGlass, GLASS_DEFAULTS, subscribeGlass, tuneGlass } from "@/lib/glass/defaults";
import { NAV_TABS } from "../ui-test/mock";
import { Appearance } from "./appearance";
import { GlassPlayground } from "./glass-playground";
import { MotionDemo } from "./motion-demo";
import { type SliderSpec, TuneActions, TuneSlider } from "./tune";

export const SAMPLE_NAMES = ["Vandat", "JACKCRING", "Hafiz Rahman", "Siti Aminah", "Nguyễn Thảo", "สมชาย", "陈小明", "Felix"];

export const useDsConfig = () => useSyncExternalStore(subscribeDsConfig, getDsConfig, () => DS_DEFAULTS);

const SPRING: SliderSpec[] = [
  { key: "speed", label: "速度", hint: "越大越快", min: 5, max: 30, step: 0.5 },
  { key: "damping", label: "阻尼", hint: "越小回弹越多", min: 0.3, max: 0.95, step: 0.01 },
];

export function ConfigPanel() {
  const config = useDsConfig();
  const glass = useSyncExternalStore(subscribeGlass, getGlass, () => GLASS_DEFAULTS);
  const changed = Object.entries(DS_DEFAULTS).some(([k, v]) => JSON.stringify(config[k as keyof typeof config]) !== JSON.stringify(v)) || Object.entries(GLASS_DEFAULTS).some(([k, v]) => glass[k as keyof typeof glass] !== v);
  const reset = () => {
    tuneDs(null);
    tuneGlass(null);
  };
  const [nav, setNav] = useState(() => initialNav(NAV_TABS));
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-sm font-medium">外观</h3>
          <p className="t-body mt-1 text-muted-foreground">默认跟着电脑的明暗走。这里可以固定成一种，测试站一起变，只影响这台浏览器。</p>
        </div>
        <Appearance name="appearance-config" />
      </div>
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
      <BootConfig key={config.bootLines.join("\n")} lines={config.bootLines} />
      <div className="border-t pt-6">
        <GlassPlayground />
      </div>
      <div className="flex flex-col gap-3 border-t pt-6">
        <TuneActions value={{ ...config, glass }} changed={changed} onReset={reset} />
        <p className="t-micro text-muted-foreground">调整只存在这台浏览器里，测试站一起变。「复制参数」一次带上弹簧、头像、加载页文案和玻璃，发过来写成默认值，才对所有人生效。</p>
      </div>
    </div>
  );
}

/** 缩小的加载页，跟着配置变 */
export function BootPreview() {
  const { bootLines } = useDsConfig();
  return (
    <div className="relative grid h-60 w-80 max-w-full place-items-center overflow-hidden rounded-2xl border bg-background">
      <BootMark className="size-60" />
      <BootLines lines={bootLines} />
    </div>
  );
}

function BootConfig({ lines }: { lines: readonly string[] }) {
  const [draft, setDraft] = useState(lines.join("\n"));
  const [error, setError] = useState<string>();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = cleanLines(draft.split("\n"));
    const problem = linesProblem(next);
    setError(problem);
    if (problem) return;
    setDraft(next.join("\n"));
    tuneDs({ bootLines: next });
  };
  return (
    <div className="grid gap-8 border-t pt-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} className="flex min-w-0 flex-col items-start gap-3">
        <h3 className="text-sm font-medium">加载页文案</h3>
        <label htmlFor="boot-lines" className="t-body text-muted-foreground">
          一行一句，每次打开测试站从随机一句开始，轮着出
        </label>
        <FilledTextarea id="boot-lines" value={draft} onChange={(e) => setDraft(e.target.value)} aria-invalid={!!error || undefined} aria-describedby="boot-note" spellCheck={false} className="min-h-32" />
        <ActionButton type="submit">应用</ActionButton>
        <p id="boot-note" role="status" className={error ? "t-body text-destructive" : "t-body text-muted-foreground"}>
          {error ?? `最多 ${BOOT_LIMIT.lines} 句，每句最多 ${BOOT_LIMIT.chars} 个字，句末的句号会自动去掉。`}
        </p>
      </form>
      <BootPreview />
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
            <span className="text-(--semantic-color-feedback-error,var(--destructive))">{error}</span>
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
