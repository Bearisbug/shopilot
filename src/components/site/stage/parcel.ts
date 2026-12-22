import type { Shot } from "./gl";
import { clamp, glide, hex, lerp, ramp, smooth } from "./math";
import { FRAG_ETCHED, rotation, sheetUniforms, type Camera, type Fit, type Rgb, type Sheet } from "./sheets";

/** 订单：一只包裹，滚动时一层层拆开。最上面是封箱带，下面四层各刻着一件和订单有关的事 */
export const LAYERS = 4;

export interface ParcelState {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  aim: [number, number];
  /** 0 合着，1 拆开 */
  open: number;
  /** 正在看哪一层，0 到 3，可以是小数；-1 都不看 */
  focus: number;
  fit: Fit;
}

const HOT_D = ["#FFCB92", "#FFA748", "#F67A2E", "#D2481A"].map(hex);
const HOT_L = ["#FFC792", "#FFB46C", "#FFA050", "#FF8F45"].map(hex);
/* 厚度，也是合着时层与层的间距 */
const THICK = 0.34;

function place(s: ParcelState): { cam: Camera; z: (i: number) => number } {
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const open = glide(s.open);
  const gap = lerp(THICK, tall ? 1.1 : 1.3, open);
  const z = (i: number) => (LAYERS / 2 - i) * gap;
  const lens = { yaw: s.aim[0] * 0.05, pitch: -lerp(0.92, 1.02, open) - s.aim[1] * 0.03, roll: 0, scale: tall ? 0.78 : lerp(1.12, 0.94, open), focus: 8, aperture: 0.002 };
  const m = rotation(lens);
  // 整摞的中心放到指定位置
  const [sx, sy] = tall ? [0, 0.2] : [aspect * 0.02, -0.06];
  const depth = 8 / 2.4;
  const mid = (z(0) + z(LAYERS) - THICK) / 2;
  return { cam: { ...lens, x: sx * depth - m[6] * mid * lens.scale, y: sy * depth - m[7] * mid * lens.scale }, z };
}

export function parcelShot(s: ParcelState): Shot {
  const { cam, z } = place(s);
  const dark = s.dark;
  const open = glide(s.open);
  const hot = dark ? HOT_D : HOT_L;
  const aspect = s.w / s.h;
  const sheets: Sheet[] = Array.from({ length: LAYERS + 1 }, (_, i) => {
    const near = s.focus < 0 ? 0 : clamp(1 - Math.abs(s.focus - (i - 1)));
    const lid = i === 0;
    const c: Rgb = lid ? hex(dark ? "#FFE4C6" : "#6B4630") : ramp(hot, (i - 1) / (LAYERS - 1));
    return {
      x: 0,
      y: 0,
      z: z(i) + Math.sin(s.time * 0.8 + i * 1.1) * 0.035 * open,
      s: 1,
      r: Math.PI / 4,
      h: lerp(THICK * 0.94, 0.15, open),
      alpha: 1,
      lum: lid ? lerp(1, 0.6, open) : lerp(0.75, 0.6 + 0.75 * near, open),
      c,
      density: dark ? (lid ? 0.05 : 0.1 + 0.1 * near) : lid ? 0.9 : lerp(0.14, 0.26, open) + 0.34 * near,
      frost: lid ? 0.04 * (1 - open) : 0,
      shine: lid ? 0.5 : 0.8,
      etch: i + 1,
    };
  });
  return {
    frag: FRAG_ETCHED,
    bloom: dark ? 0.17 : 0.1,
    cut: dark ? 0.72 : 1.02,
    knee: dark ? 0.82 : 1,
    grain: dark ? 0.022 : 0.01,
    seed: (s.time % 1) * 61,
    uniforms: {
      ...sheetUniforms(sheets, cam, {
        dark: dark ? 1 : 0, time: s.time, bg: hex(dark ? "#191410" : "#FFFCF8"), halo: hex(dark ? "#43200F" : "#FFE6CF"), glow: [aspect * 0.02, 0.05, 1.1, dark ? 0.75 : 0.9], aim: s.aim,
        shade: [0, 0, 1, 0], shadeColor: [1, 1, 1],
      }, s.fit, aspect),
      uGo: smooth(0.05, 0.75, (s.time * 0.16) % 1),
    },
  };
}

/** 每一层右侧角在画面里的位置（CSS 像素），给标注线用 */
export function parcelAnchors(s: ParcelState): [number, number][] {
  const { cam, z } = place(s);
  const m = rotation(cam);
  return Array.from({ length: LAYERS }, (_, i) => {
    const p = [1.02, 0, z(i + 1)];
    const v = [0, 1, 2].map((k) => (m[k] * p[0] + m[k + 3] * p[1] + m[k + 6] * p[2]) * cam.scale);
    const depth = 8 - v[2];
    const x = ((v[0] + cam.x) * 2.4) / depth;
    const y = ((v[1] + cam.y) * 2.4) / depth;
    return [s.w / 2 + (x * s.h) / 2, s.h / 2 - (y * s.h) / 2];
  });
}
