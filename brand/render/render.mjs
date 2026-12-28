// 官网上的立体气泡：建模、渲染、编码。用法见 README.md
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { outline, slab } from "./bubble.mjs";
import { shoot } from "./shoot.mjs";

const OUT = fileURLToPath(new URL("../../public/site/", import.meta.url));
/** 标志的 1 格折成多少模型单位 */
const UNIT = 1 / 34;
const DEG = Math.PI / 180;

// 两种橙比标志色浅一点：色调映射会压掉一些蓝，压完正好落在标志色上
const CREAM = "#FFF8F1";
const INK = "#2F1F16";
const ORANGE = "#FFB45E";
const APRICOT = "#FFD6A2";
const TONE = {
  dark: { color: "#3A271C", roughness: 0.3, word: CREAM },
  cream: { color: CREAM, roughness: 0.4, word: INK },
  orange: { color: ORANGE, roughness: 0.34, word: INK },
  apricot: { color: APRICOT, roughness: 0.36, word: INK },
};
/** 主光在左上，右后一条橙的边光，左后一条弱的，底下补一点 */
const LIGHTS = [
  { at: [-3, 4.4, 5.6], size: [4.4, 4.4], power: 8, color: "#fff4e6" },
  { at: [4.2, 2.6, -2.6], size: [2, 5], power: 24, color: "#ffa24a" },
  { at: [-4.4, -2.6, -2.2], size: [1.2, 4], power: 9, color: "#ff9638" },
  { at: [1, -4, 5], size: [5, 3], power: 1.4, color: "#ffe8d0" },
];

/** 平着建好的板立起来，正面朝镜头，前后挪 back 格 */
const stand = (body, back) => `${body} | rot(90, 0, 0) | move(0, ${(back * UNIT).toFixed(5)}, 0) | smooth(50)`;

/** 招呼：站点、写什么、身子多宽、颜色、朝哪边偏（度） */
const HI = {
  "hi-my": ["Hai", 58, "dark", [-5, 20, 6]],
  "hi-th": ["สวัสดีค่ะ", 78, "cream", [-7, -18, -6]],
  "hi-vn": ["Shop ơi", 88, "orange", [-6, 18, -7]],
  "hi-ph": ["Hello po", 94, "dark", [7, -20, 5]],
  "hi-sg": ["Got stock?", 111, "dark", [-6, -17, 7]],
  "hi-id": ["Halo kak", 95, "apricot", [6, 19, -5]],
};
function greeting([text, width, tone, turn]) {
  const deep = 17;
  const { word, ...body } = TONE[tone];
  return {
    model: `body = ${stand(slab(outline(width), { deep, rim: 6.5, inset: 3.5, scale: UNIT, map: (x, y) => [x - 8 - width / 2, 57 - y] }), deep / 2)}`,
    parts: { body },
    turn,
    word: { text, color: word, size: 17 * UNIT, z: (deep / 2 + 0.12) * UNIT, glow: tone === "dark" ? 0.35 : 0 },
    frame: [0, -0.12, 1.85],
    // 每格 2.3 像素，两倍屏再翻一倍；取景高 3.7 个模型单位
    encode: (png, name) => {
      const [w] = trim(png);
      const width1 = Math.round((w * 3.7 * 2.3) / UNIT / 1000);
      for (const k of [1, 2]) webp(png, `${name}-${k}`, width1 * k);
    },
  };
}

/** 三片叠着的标志。片与片在画面上错开 (9, -10)，和 symbol.svg 一样：一部分是自带的偏移，其余来自斜着看时的纵深 */
function symbol() {
  const deep = 13;
  const step = deep + 8;
  const turn = [12, -17, 0];
  const dx = 9 - step * Math.sin(-turn[1] * DEG);
  const dy = -10 + step * Math.sin(turn[0] * DEG);
  const sheet = (name, i) => `${name} = ${stand(slab(outline(60, 46, i === 0), { deep, rim: 5.5, inset: 3.5, scale: UNIT, map: (x, y) => [x + dx * i - 47, 54 - y - dy * i] }), i * step)}`;
  return {
    model: ["front", "middle", "back"].map(sheet).join("\n"),
    parts: { front: { color: CREAM, roughness: 0.34 }, middle: { color: ORANGE, roughness: 0.34 }, back: { color: APRICOT, roughness: 0.34 } },
    turn,
    // 后两片贴着右边那盏边光，调暗一些才不发粉
    lights: LIGHTS.map((l) => (l.power > 20 ? { ...l, power: 11, color: "#ffb468" } : l)),
    exposure: 1.2,
    frame: [0, 0, 1.75],
    encode: (png, name) => {
      trim(png);
      for (const k of [1, 2]) webp(png, `${name}-${k}`, 208 * k);
    },
  };
}

/** 订单拆层图最上面那只：平放着，从 (1, 1, 1) 看过去，和 site-figures.ts 的等距线稿是同一套坐标（x、y 换位后是右手系） */
function order() {
  const S = 3.1;
  const bottom = 136;
  const deep = 24;
  const lift = (z) => (z * UNIT).toFixed(5);
  const line = ([x, y, w], i) => {
    const r = 4.6;
    const bar = slab([[x + r, y, r, 90, 270], [x + w - r, y, r, 270, 450]], { deep: 3.4, rim: 1.6, inset: 1.4, steps: 5, scale: UNIT, map: (u, v) => [v, u] });
    return `line${i} = ${bar} | move(0, 0, ${lift(bottom + deep - 0.8)}) | smooth(50)`;
  };
  const body = slab(outline(), { deep, rim: 9, inset: 2.9, scale: UNIT, map: (x, y) => [(y - 57) * S, (x - 38) * S] });
  // 画面上的右、上、朝外，换成模型的坐标
  const eye = ([a, b, c]) => [-a / Math.SQRT2 - b / Math.sqrt(6) + c / Math.sqrt(3), (2 * b) / Math.sqrt(6) + c / Math.sqrt(3), -a / Math.SQRT2 + b / Math.sqrt(6) - c / Math.sqrt(3)];
  const [x, y, w, h] = [-214, -256, 348, 204];
  const k = UNIT / Math.sqrt(1.5);
  const middle = [(x + w / 2) * k, -(y + h / 2) * k];
  return {
    model: [`body = ${body} | move(0, 0, ${lift(bottom)}) | smooth(50)`, ...[[-56, -26, 62], [-56, 0, 112], [-56, 26, 88]].map(line)].join("\n"),
    parts: { body: { color: ORANGE, roughness: 0.34 }, line0: { color: INK, roughness: 0.4 }, line1: { color: INK, roughness: 0.4 }, line2: { color: INK, roughness: 0.4 } },
    lights: LIGHTS.map((l) => ({ ...l, at: eye(l.at.map((v, i) => v + (middle[i] ?? 0))), to: eye([...middle, 0]) })),
    from: eye([0, 0, 20]),
    aspect: w / h,
    frame: [...middle, (h / 2) * k],
    encode: (png, name) => webp(png, name, 2 * w),
  };
}

const magick = (...args) => execFileSync("magick", args, { encoding: "utf8" });
/** 裁掉四周的透明，返回宽高 */
function trim(png) {
  magick(png, "-trim", "+repage", png);
  return magick("identify", "-format", "%w %h", png).split(" ").map(Number);
}
const webp = (png, name, width) => magick(png, "-filter", "Lanczos", "-resize", `${width}x`, "-define", "webp:method=6", "-define", "webp:alpha-quality=90", "-quality", "86", `${OUT}${name}.webp`);

const MAKE = { ...Object.fromEntries(Object.entries(HI).map(([k, v]) => [k, () => greeting(v)])), symbol, order };
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(MAKE);
const tmp = mkdtempSync(join(tmpdir(), "bubbles-"));
try {
  const jobs = names.map((name) => {
    const { model, encode, ...job } = MAKE[name]();
    const file = join(tmp, name);
    writeFileSync(`${file}.sculta`, `${model}\n`);
    execFileSync("sculta", ["eval", "--scene", "--smooth", "50", "--out", `${file}.glb`, `${file}.sculta`], { stdio: ["ignore", "ignore", "inherit"] });
    return { encode, job: { lights: LIGHTS, exposure: 1.3, aspect: 1, height: 1000, samples: 360, ...job, glb: readFileSync(`${file}.glb`, "base64") } };
  });
  await shoot(
    jobs.map((j) => j.job),
    (data, i) => {
      const png = join(tmp, `${names[i]}.png`);
      writeFileSync(png, data);
      jobs[i].encode(png, names[i]);
      console.log(names[i]);
    },
  );
} finally {
  rmSync(tmp, { recursive: true });
}
