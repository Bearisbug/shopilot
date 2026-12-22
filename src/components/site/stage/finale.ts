import type { Shot } from "./gl";
import { clamp, glide, hex, lerp } from "./math";
import { FRAG_SHEETS, rotation, sheetUniforms, type Fit, type Sheet } from "./sheets";

/** 收尾：三片玻璃从远处飞来，叠成标志。错开的量和标志矢量图一致：每层向右 .3、向上 .333 */
export interface FinaleState {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  aim: [number, number];
  /** 0 散着，1 合成标志 */
  join: number;
  /** 画面松开以后又滚走了几屏 */
  gone: number;
  fit: Fit;
}

const TONE = {
  dark: ["#FFF3E4", "#FFA748", "#FF7A2E"].map(hex),
  light: ["#2F1F16", "#FFA748", "#FFC98F"].map(hex),
};

export function finaleShot(s: FinaleState): Shot {
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const dark = s.dark;
  const lens = { yaw: 0.34 * (1 - glide(s.join)) + s.aim[0] * 0.16, pitch: 0.12 * (1 - glide(s.join)) - s.aim[1] * 0.12, roll: 0, scale: tall ? 0.72 : 1.02, focus: 8, aperture: 0.01 };
  const m = rotation(lens);
  // 竖屏的页尾停住时标志只剩一截，让它比文字先离开，不留尾巴在状态栏后面
  const lift = tall ? s.gone * 0.8 : 0;
  // 标志的中心：三片叠起来的外框正中
  const mid = [0.3, 0.2, -0.3];
  const at = [0, 1].map((k) => (m[k] * mid[0] + m[k + 3] * mid[1] + m[k + 6] * mid[2]) * lens.scale);
  const depth = 8 / 2.4;
  const sheets = [0, 1, 2].map((i): Sheet => {
    const t = glide(clamp(s.join * 1.5 - i * 0.22));
    const away = 1 - t;
    return {
      x: i * 0.3 + away * (i - 0.6) * 2.6,
      y: i * 0.333 + away * (1.4 - i * 1.1) + Math.sin(s.time * 0.8 + i) * 0.012,
      z: -i * 0.34 - away * (4 + i * 3),
      s: 1,
      r: away * (i % 2 ? -0.7 : 0.6),
      h: 0.2,
      alpha: clamp(t * 1.6),
      lum: dark ? [1.05, 1.15, 1][i] : 1,
      c: TONE[dark ? "dark" : "light"][i],
      density: dark ? [0.1, 0.3, 0.3][i] : [1.15, 0.9, 0.8][i],
      frost: i ? 0 : 0.05,
      shine: dark ? [1.1, 2.6, 2][i] : 1,
    };
  });
  return {
    frag: FRAG_SHEETS,
    bloom: dark ? 0.2 : 0.1,
    cut: dark ? 0.72 : 1.02,
    knee: dark ? 0.82 : 1,
    grain: dark ? 0.022 : 0.01,
    seed: (s.time % 1) * 61,
    uniforms: sheetUniforms(sheets, { ...lens, x: -at[0], y: ((tall ? 0.42 : 0.38) + lift) * depth - at[1] }, {
      dark: dark ? 1 : 0, time: s.time, bg: hex(dark ? "#191410" : "#FFFCF8"), halo: hex(dark ? "#5A2A12" : "#FFDFC2"),
      glow: [0, tall ? 0.4 : 0.36, 1.15, lerp(0.2, dark ? 0.9 : 1, s.join)], aim: s.aim,
      shade: dark ? [0, 0, 1, 0] : [0.05, tall ? 0.16 : 0.09, tall ? 0.24 : 0.33, 0.3 * s.join * clamp(1 - lift * 6)], shadeColor: hex("#E8A878"),
    }, s.fit, aspect),
  };
}
