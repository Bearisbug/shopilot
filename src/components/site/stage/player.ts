import { filmPose, filmShot, VOICES, voiceStep, voiceTransform } from "./film";
import { finaleShot } from "./finale";
import { Painter, type Edge, type Shot } from "./gl";
import { buildWall, lensShot, type LensWall } from "./lens";
import { clamp, glide, hex, lerp, smooth } from "./math";
import { LAYERS, parcelAnchors, parcelShot } from "./parcel";
import { ringAnchors, ringsShot } from "./rings";
import { dawnShot, lanternShot } from "./room";
import { WHOLE, type Fit } from "./sheets";
import { wallEntries } from "./wall";

/**
 * 把滚动、指针和时间换成每章的画面状态画出来，顺手更新跟画面走的文字。
 * 滚动由浏览器自己滚，这里只读位置，从不接管滚轮。
 */

interface Frame {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  dt: number;
  /** 指针在画面里的位置，-1 到 1，y 向上；没有指针时回到正中 */
  aim: [number, number];
  /** 指针在视口里的像素位置和它多久没动了（秒） */
  pointer: { x: number; y: number; idle: number };
  /** 某一章走到哪：-1 刚从底边露头，0 铺满，之后每滚一屏加 1 */
  at: (el: HTMLElement) => number;
  /** 系统开了减少动态效果 */
  calm: boolean;
  /** 连续的进度；减少动态效果时只停在 n 等分的几个状态上 */
  step: (x: number, n: number) => number;
  /** 文字在画面下方：画面原本画到 bottom（占画面高的几分之几，竖屏、横屏各一），碰到文字就往顶栏下沿缩。横屏不给就是文字在旁边，不用缩 */
  above: (el: HTMLElement, tall: number, wide?: number) => Fit;
  /** 文字在画面上方：画面原本从 top 画起，碰到文字就往底边缩 */
  below: (el: HTMLElement, tall: number, wide: number) => Fit;
  /** 画面自己还没停稳时置真，下一帧接着画 */
  busy: boolean;
}
/** 一章每帧怎么画。pos 同 Frame.at；p 是钉住期间的进度，0 刚钉住，1 正要松开 */
type Draw = (f: Frame, pos: number, p: number) => Shot;

const all = (el: Element, selector: string) => Array.from(el.querySelectorAll<HTMLElement>(selector));
/** 状态变了才写属性，不让样式每帧重算 */
const mark = (el: Element, name: string, on: boolean) => {
  if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on);
};
const only = (list: Element[], i: number) => list.forEach((el, k) => mark(el, "data-on", k === i));
const follow = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);
/** 把标注钉到画面里的一点，怎么用由样式决定 */
const pin = (el: HTMLElement, [x, y]: [number, number]) => {
  el.style.setProperty("--x", `${x.toFixed(1)}px`);
  el.style.setProperty("--y", `${y.toFixed(1)}px`);
};

function film(el: HTMLElement): Draw {
  const intro = el.querySelector<HTMLElement>(".intro")!;
  const [statement, queue, voices, modes] = ["statement", "queue", "voices", "modes"].map((act) => el.querySelector<HTMLElement>(`[data-act=${act}]`)!);
  const lines = all(el, ".voice");
  const said = all(el, ".voice-said");
  const jumps = all(el, ".voice-jump a");
  const tiers = all(el, ".tier input") as HTMLInputElement[];
  let flow = 0;
  let clock = 0;
  let tier = 2;
  return (f) => {
    const near = (act: HTMLElement) => {
      const pos = f.at(act);
      return pos < 0 ? -f.step(-pos, 1) : pos;
    };
    // 离开首屏时螺旋慢慢停住
    flow = (flow + (f.time - clock) * 0.16 * smooth(-0.9, -1, f.at(statement))) % 1;
    clock = f.time;
    const chosen = tiers.findIndex((t) => t.checked);
    tier = f.dt ? lerp(tier, chosen, follow(f.dt, 8)) : chosen;
    f.busy ||= Math.abs(chosen - tier) > 0.004;
    const read = near(voices);
    const line = near(queue);
    const s = {
      w: f.w, h: f.h, dark: f.dark, time: f.time, aim: f.aim, flow, tier,
      statement: near(statement),
      queue: line < 0 ? line : f.step(line / 0.9, 1) * 0.9,
      voices: read > 0 && f.calm ? Math.round(voiceStep(read)) * 0.7 : read,
      modes: near(modes),
      // 首屏的图形按宽度定大小，屏幕越矮胖画得越靠下
      fits: [f.above(intro, 0.32 + (0.45 * f.w) / f.h, 0.7), WHOLE, f.above(queue, 0.64), f.above(voices, 0.545), f.above(modes, 0.45)],
    };
    const pose = filmPose(s);
    // 原话贴在各自的玻璃上：只在这一幕里显示，轮到它时才清楚
    const stage = smooth(-0.3, -0.04, s.voices) * smooth(-0.62, -0.9, s.modes);
    const reading = voiceStep(s.voices);
    said.forEach((node, j) => {
      const ahead = j - reading;
      const shown = stage * (ahead < 0 ? smooth(0.32, 0.04, -ahead) : smooth(0.7, 0.24, ahead));
      node.style.opacity = shown.toFixed(3);
      if (shown > 0) node.style.transform = voiceTransform(pose, f.h, j);
    });
    const now = clamp(Math.round(reading), 0, VOICES - 1);
    only(lines, now);
    jumps.forEach((a, i) => (i === now ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
    return filmShot(s, pose);
  };
}

function lantern(el: HTMLElement): Draw {
  const clock = el.querySelector<HTMLElement>(".clock")!;
  const lower = el.querySelector<HTMLElement>(".hours-clock")!;
  const shifts = all(el, ".shifts li");
  return (f, _pos, p) => {
    const tall = f.w < f.h;
    const day = f.step(clamp((p - 0.04) / 0.86), 3);
    const minutes = 16 * 60 + Math.round(day * 360);
    const text = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
    if (clock.dataset.time !== text) clock.dataset.time = text;
    only(shifts, minutes < 18 * 60 ? 0 : 1);
    // 字换成浅色的时刻，按背后底色对两种字色的对比度相等来定。台面比天空先黑，横屏上钟那一块先换
    mark(el, "data-night", day > (tall ? 0.42 : 0.51));
    mark(lower, "data-night", day > (tall ? 0.42 : 0.455));
    return lanternShot({ w: f.w, h: f.h, dark: f.dark, time: f.time, aim: f.aim, day, fit: f.above(el, 0.58) });
  };
}

function lens(el: HTMLElement): Draw {
  const sources = all(el, ".sources li");
  const entries = wallEntries(el.closest("[lang]")?.getAttribute("lang") ?? "zh");
  const family = getComputedStyle(document.body).fontFamily;
  const lit = [0, 0, 0];
  const met = [false, false, false];
  let wall: LensWall | null = null;
  let built = "";
  let hold = 0;
  let turn = 0;
  let at: [number, number] | null = null;
  // 泰文、越南文字形在另外的字体分片里，到齐以后重排一次
  let fonts = 0;
  const text = entries.map((x) => x.text).join("");
  Promise.all([400, 600].map((weight) => document.fonts.load(`${weight} 18px ${family}`, text))).then(() => fonts++, () => {});
  return (f, pos, p) => {
    const tall = f.w < f.h;
    const key = `${f.w}x${f.h}x${fonts}`;
    if (!wall || built !== key) {
      const spots = tall ? [{ x: 0.4, y: 0.27 }, { x: 0.62, y: 0.325 }, { x: 0.45, y: 0.365 }] : [{ x: 0.8, y: 0.38 }, { x: 0.64, y: 0.56 }, { x: 0.88, y: 0.51 }];
      wall = buildWall(entries, f.w, f.h * 1.5, Math.min(devicePixelRatio, 2), family, spots);
      built = key;
    }
    const [zoom, pivot] = f.above(el, 0.46);
    const size = tall ? Math.min(f.w * 0.36, f.h * 0.18) * zoom : Math.min(f.h * 0.28, f.w * 0.17);
    // 从露头到离开，墙一直慢慢往上走；竖屏上文字占得高时，整面墙再往上让一段
    const shiftY = (wall.h - f.h) * clamp((pos + 1) / 3.4) + (1 - zoom) * f.h * (0.23 - (1 - pivot) / 2);
    const spot = wall.keys.map(([l, t, r, b]): [number, number] => [(l + r) / 2, (t + b) / 2 - shiftY]);
    const u = clamp(p) * 4;
    const legs = [0, 1.2, 2.4].map((start) => f.step(glide((u - start) / 0.65), 1));
    let target: [number, number] = tall ? [f.w * 0.9, f.h * 0.12] : [f.w * 0.94, f.h * 0.2];
    spot.forEach((s, i) => (target = [lerp(target[0], s[0], legs[i]), lerp(target[1], s[1], legs[i])]));
    // 指针进来就跟着指针，停手一会儿再回到自己的路线
    const top = pos < 0 ? -pos * f.h : 0;
    const guided = f.pointer.idle < 2.5 && f.pointer.y > top;
    hold = lerp(hold, guided ? 1 : 0, follow(f.dt, guided ? 6 : 2));
    const goal = [lerp(target[0], f.pointer.x, hold), lerp(target[1], f.pointer.y - top, hold)];
    const k = at && f.dt ? follow(f.dt, 9) : 1;
    const last = at ?? [goal[0], goal[1]];
    at = [lerp(last[0], goal[0], k), lerp(last[1], goal[1], k)];
    turn = lerp(turn, clamp((last[0] - at[0]) * 0.006, -0.22, 0.22), follow(f.dt, 6));
    spot.forEach((s, i) => {
      met[i] ||= Math.hypot(s[0] - at![0], s[1] - at![1]) < size * 0.7 && pos > -0.4;
      const seen = legs[i] > 0.7 || met[i];
      lit[i] = f.dt ? lerp(lit[i], seen ? 1 : 0, follow(f.dt, 6)) : seen ? 1 : 0;
      mark(sources[i], "data-on", seen);
    });
    mark(sources[3], "data-on", u > 3.3);
    return lensShot({ w: f.w, h: f.h, time: f.time, at, size, shiftY, found: [lit[0], lit[1], lit[2]], on: smooth(-0.75, -0.1, pos), turn, wall });
  };
}

function dawn(el: HTMLElement): Draw {
  const triggers = all(el, ".triggers li");
  return (f, _pos, p) => {
    triggers.forEach((li, i) => mark(li, "data-on", p > 0.03 + i * 0.09));
    return dawnShot({ w: f.w, h: f.h, dark: f.dark, time: f.time, aim: f.aim, dawn: f.step(clamp((p - 0.06) / 0.78), 2), fit: f.below(el, 0.53, 0.38) });
  };
}

function parcel(el: HTMLElement): Draw {
  const layers = all(el, ".layers li");
  return (f, _pos, p) => {
    const open = f.step(smooth(0.02, 0.3, p), 1);
    // 每层停一阵再翻到下一层
    const x = clamp((p - 0.3) / 0.62, 0, 0.9999) * LAYERS;
    const i = Math.floor(x);
    const focus = f.step(p < 0.3 ? smooth(0.16, 0.28, p) - 1 : i + (i < LAYERS - 1 ? glide((x - i - 0.65) / 0.35) : 0), 1);
    const s = { w: f.w, h: f.h, dark: f.dark, time: f.time, aim: f.aim, open, focus, fit: f.above(el, 0.69) };
    mark(el, "data-open", open > 0.75);
    only(layers, Math.round(focus));
    parcelAnchors(s).forEach((at, n) => pin(layers[n], at));
    return parcelShot(s);
  };
}

function rings(el: HTMLElement): Draw {
  const marks = all(el, ".marks li");
  let heat = 0;
  let from = [0, 0];
  let placed = "";
  return (f, pos, p) => {
    const top = pos < 0 ? -pos * f.h : 0;
    const touch: [number, number] = [((f.pointer.x - f.w / 2) * 2) / f.h, 1 - ((f.pointer.y - top) * 2) / f.h];
    // 指针划得越快，水纹越大
    if (f.dt) heat = clamp(heat * Math.exp(-f.dt * 1.4) + Math.hypot(touch[0] - from[0], touch[1] - from[1]) * 0.9);
    from = touch;
    const key = `${f.w}x${f.h}`;
    if (placed !== key) {
      ringAnchors(f.w, f.h).forEach((at, i) => pin(marks[i], at));
      placed = key;
    }
    // 竖屏不钉住，进场时就依次亮起
    const reach = f.w < f.h ? (pos + 0.5) / 0.6 : p;
    const shown = marks.map((_, i) => f.step(smooth(0.04 + i * 0.15, 0.14 + i * 0.15, reach), 1));
    shown.forEach((v, i) => mark(marks[i], "data-on", v > 0.5));
    return ringsShot({ w: f.w, h: f.h, dark: f.dark, time: f.time, touch, heat, grow: f.step(smooth(-0.75, 0.15, pos), 1), marks: shown });
  };
}

const finale = (el: HTMLElement): Draw => (f, pos, p) => finaleShot({ w: f.w, h: f.h, dark: f.dark, time: f.time, aim: f.aim, join: f.step(smooth(-0.7, 0.12, pos), 1), gone: p > 1 && !f.calm ? pos - pos / p : 0, fit: f.above(el, 0.5, 0.5) });

type Ground = "paper" | "night";
/** 每章怎么画，进场时上沿、离场时下沿各化进哪种底色：paper 随系统亮暗，night 一直是夜色 */
const SCENES: Record<string, { make: (el: HTMLElement) => Draw; head?: Ground; foot?: Ground }> = {
  film: { make: film },
  lantern: { make: lantern, head: "paper", foot: "night" },
  lens: { make: lens, head: "night", foot: "night" },
  dawn: { make: dawn, head: "night", foot: "paper" },
  parcel: { make: parcel, head: "paper" },
  rings: { make: rings, head: "paper", foot: "paper" },
  finale: { make: finale, head: "paper" },
};
const NIGHT = "#0E0A08";
const ground = (name: Ground, dark: boolean) => hex(name === "night" ? NIGHT : dark ? "#191410" : "#FFFCF8");

/** 按住档位滑轨横着拖，也能换档；横向没挪够 8 像素不算拖，点按和竖着滑页面都不受影响 */
function dragTiers(root: HTMLElement, signal: AbortSignal) {
  const track = root.querySelector<HTMLElement>(".tiers");
  const inputs = track ? (all(track, "input") as HTMLInputElement[]) : [];
  let from = 0;
  track?.addEventListener("pointerdown", (e) => (from = e.clientX), { signal });
  track?.addEventListener("pointermove", (e) => {
    if (!(e.buttons & 1) || Math.abs(e.clientX - from) < 8) return;
    const box = track.getBoundingClientRect();
    const hit = inputs[clamp(Math.floor(((e.clientX - box.left) / box.width) * inputs.length), 0, inputs.length - 1)];
    if (hit.checked) return;
    hit.checked = true;
    hit.dispatchEvent(new Event("change", { bubbles: true }));
  }, { signal });
}

/** 一章每帧最多画多少像素，约等于 1440×900 的 1.67 倍屏。画不过来的章再往下调，见 tune */
const MOST = 3.6e6;
/** 一帧超过这么多毫秒算慢，不到 48 帧 */
const SLOW = 21;
/** 攒够 24 帧，去掉最慢的 4 帧取平均，编译着色器这类一次性的卡顿不算数；没攒够时返回 0 */
const pace = (gaps: number[], ms: number) => {
  if (ms > 200 || gaps.push(ms) < 24) return 0;
  return gaps.splice(0).sort((a, b) => a - b).slice(0, 20).reduce((a, b) => a + b) / 20;
};
/** 画面的盒子上下各比一屏多出多少（样式里的 --over，写成了负外边距） */
const extra = (view: Element) => -parseFloat(getComputedStyle(view).marginTop);

/** 接管 root 里的全部画面，返回停止函数；浏览器画不了时返回 null */
export function play(root: HTMLElement, toggle: HTMLButtonElement): (() => void) | null {
  // 全页两块画布，相邻两章各用一块，走近哪章就挪进哪章。不能每章一块：手机浏览器同时只给几个 WebGL 上下文
  const even = Painter.create();
  const odd = Painter.create();
  if (!even || !odd) return null;
  const painters = [even, odd];
  const off = new AbortController();
  const { signal } = off;
  const listen = { signal, passive: true };
  const calmly = matchMedia("(prefers-reduced-motion: reduce)");
  const darkly = matchMedia("(prefers-color-scheme: dark)");
  const header = root.querySelector<HTMLElement>(".site-header");

  const scenes = all(root, "[data-scene]").map((el, i) => {
    const { make, head, foot } = SCENES[el.dataset.scene!];
    return {
      el, view: el.querySelector<HTMLElement>(".film-view, .act-view")!, painter: painters[i % 2], draw: make(el), head, foot, over: 0,
      most: MOST, gaps: [] as number[], tried: null as { ms: number; most: number; again: boolean } | null,
    };
  });
  painters.forEach((painter, i) => scenes[i].view.prepend(painter.canvas));
  const tracked = [...scenes.map((s) => s.el), ...all(root, "[data-act], .intro")];
  /** 每章在页面里的位置和高度，from、to 是文字上沿和下沿离画面顶边多远 */
  const boxes = new Map<HTMLElement, { top: number; span: number; from: number; to: number }>();

  let w = 1;
  let h = 1;
  let view = 1;
  let bar = 0;
  let y = scrollY;
  let time = 0;
  let before = 0;
  let raf = 0;
  let paused = false;
  let warmed = 0;
  let turn = 0;
  let sharing = false;
  const shared: number[] = [];
  let settled = false;
  const aim: [number, number] = [0, 0];
  const pointer = { x: 0, y: 0, moved: -1e9, seen: false };

  // 顶栏进出夜色，浏览器自己的栏（亮、暗两条 theme-color）跟着换
  const tints = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  const own = Array.from(tints, (x) => x.content);
  const dusk = (night: boolean) => {
    if (!header || header.hasAttribute("data-night") === night) return;
    header.toggleAttribute("data-night", night);
    tints.forEach((x, i) => (x.content = night ? NIGHT : own[i]));
  };
  const wake = () => {
    if (!raf && !signal.aborted) raf = requestAnimationFrame(tick);
  };
  const measure = () => {
    w = root.clientWidth;
    view = innerHeight;
    bar = header ? header.offsetHeight + parseFloat(getComputedStyle(header).top) : 0;
    for (const s of scenes) s.over = extra(s.view);
    const [{ view: first, over }] = scenes;
    // 窗口太矮，样式退回了平铺版：画面不钉住，画布也藏着，停下来等窗口变高
    h = getComputedStyle(first).position === "sticky" ? first.clientHeight - 2 * over : 0;
    if (!h) {
      toggle.hidden = true;
      dusk(false);
      for (const el of all(root, "[data-night]")) el.removeAttribute("data-night");
    }
    for (const el of tracked) {
      const box = el.getBoundingClientRect();
      const view = el.querySelector(":scope > .act-view") ?? el;
      const text = Array.from(view.children).filter((x) => !x.matches("canvas, .film-rail")).map((x) => x.getBoundingClientRect());
      const edge = view.getBoundingClientRect().top + extra(view);
      boxes.set(el, { top: box.top + scrollY, span: box.height, from: text[0].top - edge, to: text[text.length - 1].bottom - edge });
    }
    wake();
  };

  const density = (s: { most: number }) => Math.min(devicePixelRatio, 2, Math.sqrt(s.most / (w * h)));
  /*
   * 这一章画得太慢就降它的分辨率，最低 0.7 倍，别的章不陪着变糊。连降两次或降到底都没有变快，说明帧率是系统限的（省电模式），
   * 改回来，整页都不再试。只降一次不能下结论：帧时间按屏幕刷新一格一格地跳，手机发热时还会一边降一边变慢
   */
  const tune = (s: (typeof scenes)[number], gap: number) => {
    const ms = settled ? 0 : pace(s.gaps, gap);
    if (!ms) return;
    const { tried } = s;
    const stuck = !!tried && ms > tried.ms * 0.92;
    const lowest = density(s) < 0.71;
    s.tried = null;
    if (stuck && (tried.again || lowest)) {
      s.most = tried.most;
      settled = true;
    } else if (ms > SLOW && !lowest) {
      s.tried = stuck ? { ...tried, again: true } : { ms, most: s.most, again: false };
      s.most = w * h * Math.max(0.7, density(s) * Math.max(0.6, Math.sqrt(15 / ms))) ** 2;
    }
  };

  function tick(now: number) {
    raf = 0;
    if (!h) return;
    const gap = now - before;
    before = now;
    const calm = calmly.matches;
    const moving = !paused && !calm;
    const dt = Math.min(gap / 1000, 0.05);
    if (moving) time += dt;

    // 滚动位置轻轻跟一下，滚轮一格一格时画面也是连续的；跳转时直接到位
    const goal = scrollY;
    y = calm || Math.abs(goal - y) > view * 1.5 ? goal : lerp(y, goal, follow(dt, 14));
    if (Math.abs(goal - y) < 0.4) y = goal;
    const idle = (now - pointer.moved) / 1000;
    const want = pointer.seen && !calm ? [(pointer.x / w) * 2 - 1, 1 - (pointer.y / view) * 2] : [0, 0];
    aim[0] = lerp(aim[0], want[0], follow(dt, 4));
    aim[1] = lerp(aim[1], want[1], follow(dt, 4));

    const at = (el: HTMLElement) => (y - boxes.get(el)!.top) / view;
    /** 这一章离视口还有多少像素，负数是已经露出来 */
    const away = (el: HTMLElement) => {
      const { top, span } = boxes.get(el)!;
      return Math.max(top - y - view, y - top - span);
    };
    const frame: Frame = {
      w, h, dark: darkly.matches, time, dt: calm ? 0 : dt, aim: [aim[0], aim[1]], at, calm, busy: false,
      pointer: { x: pointer.x, y: pointer.y, idle: pointer.seen && !calm ? idle : 1e9 },
      step: (x, n) => (calm ? Math.round(x * n) / n : x),
      above: (el, tall, wide) => {
        const bottom = w < h ? tall : wide;
        return bottom ? [clamp((boxes.get(el)!.from - 12 - bar) / (h * bottom - bar), 0.4, 1), 1 - (2 * bar) / h] : WHOLE;
      },
      below: (el, tall, wide) => [clamp((h - boxes.get(el)!.to - 12) / (h * (1 - (w < h ? tall : wide))), 0.4, 1), -1],
    };
    // 每块画布归离视口最近的那一章。用同一块的两章之间隔着一章，换手时两头都在屏幕外
    const cast = painters.map((painter) => scenes.filter((x) => x.painter === painter).reduce((a, b) => (away(b.el) < away(a.el) ? b : a)));
    const live = cast.filter((s) => away(s.el) < 0);
    turn = 1 - turn;
    let painted = false;
    let missing = false;
    for (const s of cast) {
      const { painter } = s;
      const { canvas } = painter;
      const { top, span } = boxes.get(s.el)!;
      const pos = at(s.el);
      if (painter.lost || away(s.el) > view) continue;
      if (canvas.parentElement !== s.view) {
        canvas.removeAttribute("data-live");
        s.view.prepend(canvas);
      }
      // 刚挪过来就先画一张备着，露头时不会是空的
      if (away(s.el) >= s.over && canvas.hasAttribute("data-live")) continue;
      // 两章同屏又画不过来，就一帧画一章；画布跟着页面走，滚动还是满帧
      if (sharing && live.length > 1 && s === live[turn] && canvas.hasAttribute("data-live")) {
        painted = true;
        continue;
      }
      const shot = s.draw(frame, pos, (y - top) / Math.max(1, span - h));
      const scale = density(s);
      const over = Math.round(s.over * scale);
      const [cw, ch] = [Math.round(w * scale), Math.round(h * scale) + 2 * over];
      if (painter.ready(shot.frag)) {
        if (canvas.width !== cw || canvas.height !== ch) {
          canvas.width = cw;
          canvas.height = ch;
        }
        // 上下多画了一截，两章的分界就早一点从下面进来、晚一点从上面出去
        const lap = s.over / h;
        const left = (top + span - h - y) / h;
        const edge = (name: Ground | undefined, amount: number): Edge | undefined => name && [...ground(name, frame.dark), amount];
        painter.paint(shot, edge(s.head, smooth(lap, lap - 0.25, pos)), edge(s.foot, smooth(lap + 0.22, lap, left)), over);
        mark(canvas, "data-live", true);
        painted = true;
      } else missing = true;
    }
    if (header) {
      const under = scenes.findLast((s) => boxes.get(s.el)!.top <= y + 36);
      const box = under && boxes.get(under.el)!;
      // 天亮那章的下沿已经化进白天的底色，顶栏提前一点换回来
      const end = box ? box.top + box.span - (under.foot === "paper" ? h * 0.2 : 0) : 0;
      const night = !!under && end > y + 36 && (under.el.classList.contains("site-night") || under.el.hasAttribute("data-night"));
      dusk(night);
    }
    if (painted) toggle.hidden = calm;
    mark(toggle, "data-away", !painted);
    // 第一帧出来以后，空闲时把后面几章的着色器先编好
    if (painted && !warmed) {
      warmed = now;
      scenes.forEach((s, i) => setTimeout(() => !signal.aborted && s.painter.ready(s.draw({ ...frame, dt: 0 }, at(s.el), -1).frag), 400 + i * 160));
    }
    const following = y !== goal || frame.busy || (pointer.seen && idle < 4);
    // 开头两秒后面几章的着色器还在编，帧时间不作数
    if (painted && (moving || following) && now > warmed + 2000) {
      if (live.length > 1 && !sharing) sharing = pace(shared, gap) > SLOW;
      else for (const s of live) tune(s, gap);
    }
    if (missing || following || (painted && moving)) wake();
  }

  addEventListener("scroll", wake, listen);
  addEventListener("resize", measure, listen);
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    Object.assign(pointer, { x: e.clientX, y: e.clientY, moved: performance.now(), seen: true });
    wake();
  }, listen);
  document.documentElement.addEventListener("pointerleave", () => (pointer.seen = false), listen);
  root.addEventListener("change", wake, listen);
  document.addEventListener("visibilitychange", wake, listen);
  calmly.addEventListener("change", () => {
    toggle.hidden = calmly.matches;
    wake();
  }, listen);
  darkly.addEventListener("change", wake, listen);
  for (const { canvas } of painters) canvas.addEventListener("webglcontextrestored", wake, listen);
  toggle.addEventListener("click", () => {
    paused = !paused;
    mark(toggle, "data-paused", paused);
    toggle.setAttribute("aria-label", toggle.dataset[paused ? "play" : "pause"]!);
    wake();
  }, listen);
  dragTiers(root, signal);
  const sizes = new ResizeObserver(measure);
  sizes.observe(root);
  measure();

  return () => {
    off.abort();
    for (const { canvas } of painters) canvas.remove();
    sizes.disconnect();
    cancelAnimationFrame(raf);
  };
}
