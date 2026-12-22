import type { Shot } from "./gl";
import { blend, clamp, glide, hex, lerp, noise, ramp, smooth } from "./math";
import { FRAG_SHEETS, rotation, sheetUniforms, type Camera, type Fit, type Rgb, type Sheet } from "./sheets";

/**
 * 长镜头：首屏、宣言、排队、语言、档位五幕共用同一批气泡，滚动把它们从一个队形推到下一个队形。
 * 每幕写成一个「队形」函数，给出每片气泡和镜头的位置；filmShot 按各幕的进度混合相邻两幕。
 */

const STREAM = 25;
/** 最前面那片代表商户自己的收件箱，始终在场 */
const FRONT = STREAM;

export interface FilmState {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  /** 指针在画面里的位置，-1 到 1，y 向上 */
  aim: [number, number];
  /** 各幕的位置，单位是屏：-1 刚露头，0 正好铺满，正数是钉住以后又滚了多少 */
  statement: number;
  queue: number;
  voices: number;
  modes: number;
  /** 接待档位，0 到 3，切换途中是小数 */
  tier: number;
  /** 首屏、宣言、排队、语言、档位五幕各自的画面缩放 */
  fits: Fit[];
}

interface Look {
  dark: boolean;
  hot: Rgb[];
  front: Pick<Sheet, "c" | "density" | "frost" | "shine">;
  agent: Pick<Sheet, "c" | "density" | "frost" | "shine">;
  bg: Rgb;
  halo: Rgb;
}

const NIGHT: Look = {
  dark: true,
  hot: ["#FFE9CF", "#FFCB92", "#FFA748", "#F67A2E", "#D2481A", "#8A2A12"].map(hex),
  front: { c: hex("#FFDDB8"), density: 0.04, frost: 0.085, shine: 0.3 },
  agent: { c: hex("#FF9A3C"), density: 0.12, frost: 0.03, shine: 1.2 },
  bg: hex("#191410"),
  halo: hex("#4A1F0C"),
};
const DAY: Look = {
  dark: false,
  hot: ["#FFD3AA", "#FFBE82", "#FFAB5E", "#FF964A", "#FF8246", "#FF7048"].map(hex),
  front: { c: hex("#6B4630"), density: 0.95, frost: 0.1, shine: 0.55 },
  agent: { c: hex("#FFA748"), density: 0.75, frost: 0.03, shine: 1 },
  bg: hex("#FFFCF8"),
  halo: hex("#FFE4CB"),
};

type Scene = { cam: Camera; glow: [number, number, number, number]; sheet: (k: number) => Sheet };

const base = (look: Look, u: number): Sheet => ({
  x: 0, y: 0, z: 0, s: 1, r: 0, h: 0.06, alpha: 1, lum: 0.85, c: ramp(look.hot, u), density: look.dark ? 0.09 : 0.3 - 0.12 * u, frost: 0, shine: 1,
});
const frontSheet = (look: Look): Sheet => ({ ...base(look, 0), h: 0.15, lum: 1, ...look.front });

/** 把世界里的一点放到画面的 (sx, sy)，返回镜头要挪的量 */
function aimAt(cam: Omit<Camera, "x" | "y">, p: [number, number, number], sx: number, sy: number): Camera {
  const m = rotation(cam);
  const at = [0, 1, 2].map((i) => (m[i] * p[0] + m[i + 3] * p[1] + m[i + 6] * p[2]) * cam.scale);
  const depth = (8 - at[2]) / 2.4;
  return { ...cam, x: sx * depth - at[0], y: sy * depth - at[1] };
}

/* 尖角的位置：螺旋绕着它转 */
const TIP: [number, number] = [-0.95, -1.18];

function spiral(look: Look, u: number, time: number, depth: number): Sheet {
  const r = 7.4 * u;
  const s = Math.exp(-1.2 * u);
  const [c, n] = [Math.cos(r), Math.sin(r)];
  const pulse = Math.exp(-(((u - (1.15 - ((time * 0.13) % 1.35))) / 0.07) ** 2));
  return {
    ...base(look, u),
    x: TIP[0] - (c * TIP[0] - n * TIP[1]) * s,
    y: TIP[1] - (n * TIP[0] + c * TIP[1]) * s,
    z: -depth * u - 0.14,
    s,
    r,
    h: 0.09 * (1 - 0.35 * u),
    alpha: smooth(0, 0.05, u) * smooth(1, 0.88, u),
    lum: 0.85 + 0.75 * pulse,
  };
}

function intro(look: Look, s: FilmState, flow: number): Scene {
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const lens = { yaw: (tall ? 0.36 : 0.45) + s.aim[0] * 0.07, pitch: 0.25 - s.aim[1] * 0.05, roll: 0, scale: tall ? Math.min(1.4, 1.5 * aspect) : Math.min(1.56, 0.94 * aspect), focus: 8, aperture: 0.0012 };
  return {
    cam: aimAt(lens, [-0.75, -0.1, -0.8], (tall ? -0.02 : 0.06) * aspect, tall ? 0.4 : 0.26),
    glow: tall ? [-0.1, 0.3, 0.9, 0.9] : look.dark ? [-0.35, 0.25, 1.2, 0.6] : [0.5, 0.05, 1.3, 0.9],
    sheet: (k) => (k === FRONT ? frontSheet(look) : spiral(look, (k + 1 - flow) / STREAM, s.time, tall ? 3.4 : 5)),
  };
}

/** 宣言：气泡散开，漂在文字四周。近处几片大而虚，远处的小而清楚，滚动时按远近错开 */
function statement(look: Look, s: FilmState): Scene {
  const p = clamp(s.statement, -1, 2);
  const aspect = s.w / s.h;
  const cam: Camera = { yaw: 0.42 + s.aim[0] * 0.06, pitch: 0.16 - s.aim[1] * 0.05, roll: 0, x: 0, y: 0, scale: 1, focus: 12, aperture: 0.016 };
  const m = rotation(cam);
  return {
    cam,
    glow: [aspect * 0.55, 0.35, 1.5, look.dark ? 0.75 : 0.9],
    sheet: (k) => {
      if (k === FRONT) return { ...frontSheet(look), z: 3, alpha: 0, frost: 0 };
      const [near, u, v, turn] = [NEAR[k], noise(k, 5), noise(k, 9), noise(k, 13)];
      const depth = near ? near[2] * (aspect < 1 ? 1.7 : 1) : 9 + 13 * noise(k, 1);
      const sx = near ? near[0] * aspect : (u * 2.3 - 1.15) * aspect;
      const sy = (near ? near[1] : v * 2.2 - 1.1) + (p * 3.4) / depth + Math.sin(s.time * 0.25 + k * 2.1) * 0.02;
      const view = [(sx * depth) / 2.4, (sy * depth) / 2.4, 8 - depth];
      const heat = noise(k, 17);
      // 文字后面的那几片退淡
      const clear = aspect < 1 ? 0.5 : lerp(0.36, 1, smooth(-0.3, 0.3, sx / aspect));
      return {
        ...base(look, heat),
        x: m[0] * view[0] + m[1] * view[1] + m[2] * view[2],
        y: m[3] * view[0] + m[4] * view[1] + m[5] * view[2],
        z: m[6] * view[0] + m[7] * view[1] + m[8] * view[2],
        r: (turn - 0.5) * 1.1 + p * 0.12 * (turn - 0.5),
        h: 0.12,
        alpha: (near ? 0.75 : 0.9) * clear,
        lum: near ? 0.42 : lerp(0.62, 0.28, (depth - 9) / 13),
        density: look.dark ? 0.08 : near ? 0.14 : 0.2,
      };
    },
  };
}
/* 前景里那几片的位置：横、纵（以半屏为 1）和离镜头的远近 */
const NEAR: Record<number, [number, number, number] | undefined> = {
  1: [0.86, 0.5, 3.6],
  4: [0.62, -0.95, 4.6],
  9: [-1.02, -0.72, 5.2],
  14: [0.3, 1.02, 6],
};

/* 每段会话已经等了多久的名次，0 等得最久。固定的乱序，排队那一幕把它理顺 */
const RANK = (() => {
  const order = Array.from({ length: STREAM }, (_, k) => k).sort((a, b) => noise(a, 3) - noise(b, 3));
  const rank = new Array<number>(STREAM);
  order.forEach((k, i) => (rank[k] = i));
  return rank;
})();

/** 排队：螺旋拉直成一列，侧面看过去；随后按等待时间各自跳到该在的位置 */
function queue(look: Look, s: FilmState): Scene {
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const sorted = clamp(s.queue / 0.9);
  const lens = { yaw: (tall ? 0.62 : 1.12) + s.aim[0] * 0.05, pitch: (tall ? 0.5 : 0.2) - s.aim[1] * 0.04, roll: 0, scale: tall ? 0.8 : 0.92, focus: 9.6, aperture: 0.004 };
  return {
    cam: aimAt(lens, [0, 0, 0], tall ? 0.16 : aspect * 0.62, tall ? 0.02 : -0.12),
    glow: look.dark ? [aspect * 0.5, -0.1, 1.1, 0.8] : [aspect * 0.5, -0.1, 1.2, 0.8],
    sheet: (k) => {
      const gap = 0.47;
      if (k === FRONT) return { ...frontSheet(look), z: 1.5, alpha: 0, frost: 0 };
      const rank = RANK[k];
      // 等得越久越先动
      const t = glide((sorted * 1.75 - (rank / STREAM) * 0.75) / 1);
      const slot = lerp(k, rank, t);
      const hop = Math.sin(Math.PI * t) * Math.min(1.15, 0.28 + Math.abs(k - rank) * 0.07);
      const heat = rank / (STREAM - 1);
      return {
        ...base(look, look.dark ? heat : 0.62 * (1 - heat)),
        y: hop + Math.sin(s.time * 0.9 + k * 0.7) * 0.02,
        z: -slot * gap,
        r: -hop * 0.12,
        h: 0.1,
        lum: lerp(1.25, 0.5, heat) + hop * 0.35,
        density: look.dark ? 0.1 : lerp(0.44, 0.14, heat),
      };
    },
  };
}

export const VOICES = 6;

/** 语言：转到正面，像标志那样错开叠放；每读完一句，最前面那片就迎面飞走 */
function voices(look: Look, s: FilmState): Scene {
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const head = voiceStep(s.voices);
  const lens = { yaw: 0.26 + s.aim[0] * 0.07, pitch: 0.12 - s.aim[1] * 0.05, roll: 0, scale: tall ? 1.02 : Math.min(1.95, 1.2 * aspect), focus: 8, aperture: 0.004 };
  return {
    cam: aimAt(lens, [0, 0, 0], tall ? -0.04 : aspect * 0.36, tall ? 0.3 : -0.1),
    glow: look.dark ? [aspect * 0.42, 0.25, 1.2, 0.85] : [aspect * 0.4, 0.1, 1.2, 0.9],
    sheet: (k) => {
      // 前六片依次读到；其余排在后面淡出
      const order = k === FRONT ? VOICES - 1 : RANK[k] < VOICES - 1 ? RANK[k] : RANK[k] + 1;
      const v = order - head;
      const gone = clamp(-v);
      const back = Math.max(v, 0);
      const near = 1 - clamp(back);
      const layer = base(look, 0.12 + (look.dark ? 0.16 : 0.1) * back);
      const face = look.front;
      return {
        ...layer,
        x: 0.3 * back - 2.6 * gone * gone,
        y: 0.333 * back - 0.5 * gone * gone,
        z: -0.62 * back + 2.6 * gone,
        r: 0.35 * gone * gone,
        h: 0.15,
        alpha: (order < VOICES ? 1 : 0) * smooth(1, 0.35, gone),
        lum: lerp(look.dark ? 0.95 : 0.45, 1, near),
        c: blend(layer.c, face.c, near),
        // 暗色版的前片压深一些，浅色的原话才读得清
        density: lerp(look.dark ? 0.12 : 0.34, look.dark ? 0.5 : face.density, near),
        frost: lerp(0, look.dark ? 0.2 : 0.12, near) * smooth(0.6, 0.1, gone),
        shine: lerp(1, face.shine, near),
      };
    },
  };
}

/** 当前读到第几句：整数附近停一会儿，两句之间才翻 */
export function voiceStep(pos: number): number {
  const x = clamp(pos / 0.7, 0, VOICES - 1);
  const i = Math.floor(x);
  return i + glide((x - i - 0.36) / 0.5);
}

/** 档位：只剩两片，一片是客服，一片是 AI；谁在前，买家看到的就是谁 */
function modes(look: Look, s: FilmState): Scene {
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const at = (v: [number, number, number, number]) => {
    const i = Math.min(2, Math.floor(s.tier));
    return lerp(v[i], v[i + 1], s.tier - i);
  };
  const lens = { yaw: 0.62 + s.aim[0] * 0.08, pitch: 0.2 - s.aim[1] * 0.05, roll: 0, scale: tall ? 0.84 : 1.42, focus: 8, aperture: 0.005 };
  return {
    cam: aimAt(lens, [0, 0, -0.3], tall ? 0 : aspect * 0.36, tall ? 0.42 : 0.06),
    glow: look.dark ? [aspect * 0.4, 0.15, 1.1, at([0.25, 0.45, 0.8, 1])] : [aspect * 0.4, 0.1, 1.2, at([0.3, 0.5, 0.8, 1])],
    sheet: (k) => {
      if (k === FRONT) {
        const auto = clamp(s.tier - 2);
        return { ...frontSheet(look), z: -1.3 * auto, x: 0.42 * auto, y: 0.46 * auto, lum: 1 - 0.45 * auto, alpha: 1 - 0.25 * auto, frost: look.front.frost * (1 - auto) };
      }
      if (RANK[k] === 0) {
        return {
          ...base(look, 0.4),
          ...look.agent,
          x: at([0.9, 0.62, 0.34, 0]),
          y: at([1, 0.69, 0.38, 0]),
          z: at([-6.5, -2.3, -0.75, 0.55]),
          h: 0.15,
          lum: at([0.06, 0.34, 1.15, 1.5]),
          alpha: at([0.12, 0.6, 1, 1]),
          frost: at([0, 0, 0, look.dark ? 0.12 : 0.1]),
        };
      }
      return { ...base(look, 0.8), x: 2, y: 2.2, z: -7 - RANK[k] * 0.3, alpha: 0 };
    },
  };
}

const mixSheet = (a: Sheet, b: Sheet, t: number): Sheet => ({
  x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), s: lerp(a.s, b.s, t), r: lerp(a.r, b.r, t), h: lerp(a.h, b.h, t),
  alpha: lerp(a.alpha, b.alpha, t), lum: lerp(a.lum, b.lum, t), c: blend(a.c, b.c, t), density: lerp(a.density, b.density, t),
  frost: lerp(a.frost, b.frost, t), shine: lerp(a.shine, b.shine, t),
});

/** 某一刻全部气泡和镜头的姿态。画面按它画，贴在玻璃上的文字也按它摆 */
export interface FilmPose {
  look: Look;
  cam: Camera;
  glow: Scene["glow"];
  sheets: Sheet[];
  fit: Fit;
}

/** 螺旋的流动（flow）只在首屏走；离开首屏就停在原处，回来接着走，气泡不会跳 */
export function filmPose(s: FilmState & { flow: number }): FilmPose {
  const look = s.dark ? NIGHT : DAY;
  const at = [s.statement, s.queue, s.voices, s.modes].map((p) => clamp(p + 1));
  const make = [() => intro(look, s, s.flow), () => statement(look, s), () => queue(look, s), () => voices(look, s), () => modes(look, s)];
  // 正在进场的那一幕：它之前的都已经走完
  const i = at.findLastIndex((t) => t > 0) + 1;
  const to = make[i]();
  const t = i ? at[i - 1] : 1;
  if (t >= 1) return { look, cam: to.cam, glow: to.glow, fit: s.fits[i], sheets: Array.from({ length: STREAM + 1 }, (_, k) => to.sheet(k)) };
  const from = make[i - 1]();
  const g = glide(t);
  return {
    look,
    cam: Object.fromEntries((Object.keys(to.cam) as (keyof Camera)[]).map((key) => [key, lerp(from.cam[key], to.cam[key], g)])) as unknown as Camera,
    glow: to.glow.map((v, j) => lerp(from.glow[j], v, g)) as Scene["glow"],
    fit: [lerp(s.fits[i - 1][0], s.fits[i][0], g), lerp(s.fits[i - 1][1], s.fits[i][1], g)],
    // 靠前的先动，后面的跟上，队伍有拖尾
    sheets: Array.from({ length: STREAM + 1 }, (_, k) => mixSheet(from.sheet(k), to.sheet(k), glide(t * 1.35 - (k === FRONT ? 0 : (k / STREAM) * 0.35)))),
  };
}

export function filmShot(s: FilmState, { look, cam, glow, sheets, fit }: FilmPose): Shot {
  const first = 1 - clamp(s.statement + 1);
  return {
    frag: FRAG_SHEETS,
    bloom: look.dark ? 0.16 : 0.12,
    cut: look.dark ? 0.7 : 1.02,
    knee: look.dark ? 0.82 : 1,
    grain: look.dark ? 0.022 : 0.01,
    seed: (s.time % 1) * 61,
    uniforms: sheetUniforms(sheets, cam, {
      dark: look.dark ? 1 : 0, time: s.time, bg: look.bg, halo: look.halo, glow, aim: s.aim,
      shade: look.dark || !first ? [0, 0, 1, 0] : [0.42 * (s.w / s.h), -0.07, 0.62, 0.26 * first], shadeColor: hex("#F0A469"),
    }, fit, s.w / s.h),
  };
}

/**
 * 第 j 句原话所在那片玻璃的姿态，写成 CSS 的变换；元素中心放在画面正中再套这个变换，就正好贴在玻璃上。
 * 着色器的镜头换算过来：透视距离是 1.2 倍画面高，世界里 1 个单位是 0.15 倍画面高。
 */
export function voiceTransform({ cam, sheets, fit }: FilmPose, h: number, j: number): string {
  const at = sheets[j === VOICES - 1 ? FRONT : RANK.indexOf(j)];
  const m = rotation(cam);
  const [c, n] = [Math.cos(at.r), Math.sin(at.r)];
  const u = h * 0.15;
  const move = [cam.x, cam.y, 0].map((v, i) => (v + (m[i] * at.x + m[i + 3] * at.y + m[i + 6] * at.z) * cam.scale) * u);
  // y 轴在着色器里向上、在 CSS 里向下，和 y 有关的一次项都变号
  const cells = [
    c * m[0] + n * m[3], -(c * m[1] + n * m[4]), c * m[2] + n * m[5], 0,
    -(c * m[3] - n * m[0]), c * m[4] - n * m[1], -(c * m[5] - n * m[2]), 0,
    m[6], -m[7], m[8], 0,
    move[0], -move[1], move[2], 1,
  ];
  const lift = (-fit[1] * h * (1 - fit[0])) / 2;
  return `translateY(${lift.toFixed(1)}px) scale(${fit[0].toFixed(4)}) perspective(${(h * 1.2).toFixed(1)}px) matrix3d(${cells.map((v) => v.toFixed(5)).join(",")})`;
}
