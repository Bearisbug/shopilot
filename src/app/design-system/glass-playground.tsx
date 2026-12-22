"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActionButton, ButtonGroup } from "@/components/ds/controls";
import { ProductImage } from "@/components/ds/display";
import { GlassLayer } from "@/components/ds/glass-layer";
import { NavBar, NavSegments } from "@/components/ds/nav-bar";
import { followGlassTuning, getGlass, GLASS_DEFAULTS, type GlassOptions, subscribeGlass, tuneGlass } from "@/lib/glass/defaults";
import { UPLOADS } from "../ui-test/mock";

type Control = { key: keyof GlassOptions; label: string; hint: string; min: number; max: number; step: number };
const OPTICS: Control[] = [
  { key: "bevel", label: "厚度", hint: "弧面有多宽", min: 0.2, max: 1.4, step: 0.01 },
  { key: "refract", label: "折射", hint: "边缘把画面往里拉多远", min: 0, max: 1.2, step: 0.01 },
  { key: "magnify", label: "放大", hint: "中间放大多少", min: 0, max: 1.2, step: 0.01 },
  { key: "dispersion", label: "色散", hint: "边缘的彩色错位", min: 0, max: 0.3, step: 0.002 },
  { key: "frost", label: "磨砂", hint: "下面的内容糊多少，0 是全透", min: 0, max: 0.3, step: 0.005 },
  { key: "rim", label: "高光", hint: "边缘那圈亮线", min: 0, max: 1.5, step: 0.01 },
  { key: "shadow", label: "投影", hint: "玻璃下面的影子", min: 0, max: 0.5, step: 0.01 },
];
const SLIDE: Control[] = [
  { key: "growWidth", label: "途中变宽", hint: "滑动时宽度多出的比例", min: 0, max: 0.5, step: 0.01 },
  { key: "growHeight", label: "途中变高", hint: "滑动时高度多出的比例", min: 0, max: 0.35, step: 0.01 },
  { key: "speed", label: "速度", hint: "越大滑得越快", min: 5, max: 30, step: 0.5 },
  { key: "damping", label: "阻尼", hint: "越小到位时回弹越多", min: 0.3, max: 0.95, step: 0.01 },
];
const TABS = ["待认领", "我处理中", "他人处理"];

/** 滑杆加实时预览：上面的玻璃跟着指针走，下面的导航点一下看切换 */
export function GlassPlayground() {
  const glass = useSyncExternalStore(subscribeGlass, getGlass, () => GLASS_DEFAULTS);
  const [tab, setTab] = useState(TABS[0]);
  const [at, setAt] = useState({ x: 170, y: 120 });
  const [copied, setCopied] = useState(false);
  const lens = useMemo(() => ({ ...at, width: 200, height: 96, radius: 48 }), [at]);
  useEffect(followGlassTuning, []);

  const copy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(glass, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-28 lg:self-start">
        <div
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setAt({ x: e.clientX - r.left, y: e.clientY - r.top });
          }}
          className="relative h-60 touch-none overflow-hidden rounded-3xl border bg-card p-6"
        >
          <p className="text-2xl font-semibold">移动指针，看玻璃怎么折射下面的内容</p>
          <p className="t-body mt-2 text-muted-foreground">文字、图标、图片和底色都会被弯折，边缘带一点彩色错位和高光。</p>
          <div className="mt-5 flex gap-3">
            {UPLOADS.slice(0, 5).map((src) => (
              <ProductImage key={src} src={src} className="size-18" />
            ))}
          </div>
          <GlassLayer lens={lens} />
        </div>
        <NavBar aria-label="玻璃切换示例" className="w-full rounded-lg">
          <NavSegments icon="call_to_action" label="工作台" items={TABS} value={tab} onValueChange={setTab} />
        </NavBar>
      </div>

      <div className="flex flex-col gap-6">
        {(
          [
            ["玻璃", OPTICS],
            ["切换动作", SLIDE],
          ] as const
        ).map(([title, controls]) => (
          <fieldset key={title} className="flex flex-col gap-3">
            <legend className="mb-3 text-sm font-medium">{title}</legend>
            {controls.map((c) => (
              <label key={c.key} className="grid grid-cols-[1fr_auto] gap-x-3 text-sm">
                <span>
                  {c.label} <code className="t-micro text-muted-foreground">{c.key}</code>
                </span>
                <span className="tabular-nums">{glass[c.key]}</span>
                <input
                  type="range"
                  min={c.min}
                  max={c.max}
                  step={c.step}
                  value={glass[c.key]}
                  onChange={(e) => tuneGlass({ [c.key]: e.target.valueAsNumber })}
                  className="focus-ring col-span-2 mt-1.5 h-4 w-full cursor-pointer accent-primary"
                />
                <span className="t-micro col-span-2 text-muted-foreground">{c.hint}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <ButtonGroup size="s">
          <ActionButton onClick={copy}>{copied ? "已复制" : "复制参数"}</ActionButton>
          <ActionButton onClick={() => tuneGlass(null)} disabled={glass === GLASS_DEFAULTS} className="bg-secondary text-foreground">
            恢复默认
          </ActionButton>
        </ButtonGroup>
        <p className="t-micro text-muted-foreground">调整只存在这台浏览器里。定稿后复制参数写进 GLASS_DEFAULTS，才对所有人生效。</p>
      </div>
    </div>
  );
}

/** 使用方法：直接显示 lib/glass/README.md，人和 agent 看的是同一份 */
export function GlassGuide({ text }: { text: string }) {
  return (
    <div className="mt-10 grid gap-8 border-t pt-6">
      <p className="t-body text-muted-foreground">
        使用方法，和代码里的 <code>src/lib/glass/README.md</code> 是同一份。
      </p>
      {text
        .split(/^## /m)
        .filter((s) => s.trim())
        .map((section) => {
          const [title, ...rest] = section.split("\n");
          return (
            <section key={title} className="grid min-w-0 gap-3 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
              <h3 className="text-sm font-medium">{title}</h3>
              <div className="flex min-w-0 flex-col gap-3">
                {rest
                  .join("\n")
                  .split(/```\w*\n/)
                  .map((part, i) =>
                    i % 2 ? (
                      <pre key={i} tabIndex={0} className="focus-ring overflow-x-auto rounded-lg border bg-card p-3 font-mono text-xs leading-5">
                        {part.trim()}
                      </pre>
                    ) : (
                      part.trim() && (
                        <p key={i} className="t-body">
                          {part
                            .trim()
                            .split("`")
                            .map((t, j) => (j % 2 ? <code key={j}>{t}</code> : t))}
                        </p>
                      )
                    ),
                  )}
              </div>
            </section>
          );
        })}
    </div>
  );
}
