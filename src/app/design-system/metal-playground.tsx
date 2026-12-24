"use client";

/* eslint-disable @next/next/no-img-element -- 示例要的就是普通图片，自己选的文件是本地 blob 地址 */
import { useEffect, useState } from "react";
import { Ms } from "@/components/ds/icons";
import { Metal } from "@/components/ds/metal";
import { METAL_DEFAULTS, type MetalOptions } from "@/lib/metal/defaults";
import { type SliderSpec, TuneActions, TuneSlider } from "./tune";

type Control = SliderSpec & { key: keyof MetalOptions };
const GROUPS: [string, Control[]][] = [
  [
    "形状",
    [
      { key: "outline", label: "轮廓", hint: "只留一圈边，0 是整块", min: 0, max: 0.3, step: 0.005 },
      { key: "bevel", label: "斜面", hint: "从边缘往里鼓多宽", min: 0.02, max: 1, step: 0.01 },
      { key: "smooth", label: "圆滑", hint: "越大，棱线和转角越柔", min: 0, max: 0.2, step: 0.005 },
      { key: "edge", label: "边线", hint: "最外圈压暗的边有多宽", min: 0, max: 0.12, step: 0.002 },
    ],
  ],
  [
    "明暗",
    [
      { key: "angle", label: "光的方向", hint: "0 是正上方，顺时针，投影落在对面", min: -180, max: 180, step: 1 },
      { key: "bright", label: "亮部", hint: "光带扫到的地方有多亮", min: 0.3, max: 1, step: 0.01 },
      { key: "base", label: "中间调", hint: "光带之外有多亮", min: 0, max: 1, step: 0.01 },
      { key: "dark", label: "暗部宽度", hint: "黑色占多宽，0 是全亮，1 是全暗", min: 0, max: 1, step: 0.01 },
      { key: "shade", label: "暗面", hint: "背光的面再暗多少", min: 0, max: 0.6, step: 0.01 },
      { key: "soft", label: "光带柔度", hint: "亮灰交界有多软", min: 0, max: 1.2, step: 0.01 },
    ],
  ],
  [
    "投影",
    [
      { key: "shadowLength", label: "长度", hint: "往背光方向拖出多远", min: 0, max: 0.6, step: 0.01 },
      { key: "shadowBlur", label: "弥散", hint: "边缘散开多宽，越远越散", min: 0, max: 0.4, step: 0.01 },
      { key: "shadowOpacity", label: "透明度", hint: "最深处有多黑，0 是没有投影", min: 0, max: 1, step: 0.01 },
      { key: "shadowFade", label: "梯度", hint: "从近到远淡掉多少，1 是末端完全淡掉", min: 0, max: 1, step: 0.01 },
    ],
  ],
  [
    "流动",
    [
      { key: "direction", label: "流动方向", hint: "0 往上，90 往右，180 往下，-90 往左", min: -180, max: 180, step: 1 },
      { key: "period", label: "周期", hint: "光带几秒走一轮，0 是静止", min: 0, max: 12, step: 0.05 },
      { key: "wrap", label: "环绕", hint: "光带绕着弧面错开多少，越大明暗越交错", min: 0, max: 8, step: 0.1 },
      { key: "spread", label: "光带数量", hint: "同时看得到几条主光带", min: 0, max: 5, step: 0.05 },
      { key: "detail", label: "层次", hint: "主光带之间叠多少细暗线和银灰过渡", min: 0, max: 1, step: 0.01 },
      { key: "bend", label: "弯曲", hint: "光带顺着轮廓弯多少，0 是笔直的", min: 0, max: 1.5, step: 0.01 },
    ],
  ],
];

/** 同一组参数作用在四种内容上，也可以选自己的图来试 */
export function MetalPlayground() {
  const [options, setOptions] = useState(METAL_DEFAULTS);
  const [file, setFile] = useState("");
  useEffect(() => () => URL.revokeObjectURL(file), [file]);
  const changed = GROUPS.some(([, controls]) => controls.some((c) => options[c.key] !== METAL_DEFAULTS[c.key]));
  const samples: [string, React.ReactNode][] = [
    ["SVG", <Ms key="svg" name="send" className="size-32" />],
    ["图片", <img key="img" src={file || "/brand/symbol.svg"} alt="示例图片" className="h-28 w-auto max-w-full" />],
    ["div", <div key="div" className="h-24 w-44 rounded-3xl bg-foreground" />],
    ["文字", <span key="text" className="block px-1 text-[7rem]/28 font-semibold">43</span>],
  ];
  return (
    <div className="grid gap-8 border-t pt-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-8 lg:self-start">
        <ul className="grid gap-px overflow-hidden rounded-3xl border bg-border sm:grid-cols-2">
          {samples.map(([name, node]) => (
            <li key={name} className="relative grid h-60 place-items-center bg-card">
              <Metal options={options}>{node}</Metal>
              <span className="t-micro absolute bottom-3 left-4 text-muted-foreground">{name}</span>
            </li>
          ))}
        </ul>
        <label className="t-body flex flex-wrap items-center gap-3 text-muted-foreground">
          换成自己的图（SVG 或透明底 PNG，只在本机读取，不上传）
          <input type="file" accept="image/svg+xml,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ? URL.createObjectURL(e.target.files[0]) : "")} className="focus-ring max-w-full min-w-0 rounded-md text-foreground" />
        </label>
      </div>
      <div className="flex flex-col gap-6">
        {GROUPS.map(([title, controls]) => (
          <fieldset key={title} className="flex flex-col gap-3">
            <legend className="mb-3 text-sm font-medium">{title}</legend>
            {controls.map((c) => (
              <TuneSlider key={c.key} spec={c} value={options[c.key]} onChange={(v) => setOptions((o) => ({ ...o, [c.key]: v }))} />
            ))}
          </fieldset>
        ))}
        <TuneActions value={options} changed={changed} onReset={() => setOptions(METAL_DEFAULTS)} />
      </div>
    </div>
  );
}
