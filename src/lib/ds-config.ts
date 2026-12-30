/* 设计系统的全局配置：动效弹簧、默认头像、加载页文案。
   改这台浏览器里的值在 /design-system#config；定稿后写进 DS_DEFAULTS（改弹簧时 theme.css 的 --ds-spring 一起改，测试会核对），对所有人生效 */
import { BOOT_COOKIE, BOOT_LINES, parseLines } from "./boot-lines";
import { readAvatarUrl, setAvatarSource } from "./default-avatar";
import { MOTION } from "./motion";
import { stepSpring } from "./spring";

export const DS_DEFAULTS = {
  /** 弹簧速度：越大越快 */
  speed: 14,
  /** 弹簧阻尼：越小回弹越多，1 以下 */
  damping: 0.75,
  /** 默认头像的画风，DiceBear 地址 */
  avatar: "https://api.dicebear.com/11.x/glass/svg",
  /** 加载页上轮着出的话 */
  bootLines: BOOT_LINES,
};
export type DsConfig = typeof DS_DEFAULTS;

/** 弹簧从 0 走到 1 的样子：停稳要多久，每一刻走到哪。CSS 用 linear()，Motion 用函数，同一条曲线 */
export function springCurve({ speed, damping }: Pick<DsConfig, "speed" | "damping">) {
  const at = (seconds: number) => {
    const s = { x: 0, v: 0 };
    stepSpring(s, 1, { omega: speed, zeta: damping }, seconds);
    return s.x;
  };
  // 余下的摆幅小于 0.4% 就算停稳
  const ms = Math.round((Math.log(250) / (speed * damping)) * 1000);
  const ease = (p: number) => (p >= 1 ? 1 : at((p * ms) / 1000));
  const css = `linear(${Array.from({ length: 33 }, (_, i) => +ease(i / 32).toFixed(3)).join(", ")})`;
  return { ms, ease, css };
}

const KEY = "shopilot-ds-2";
const listeners = new Set<() => void>();
let current: DsConfig = DS_DEFAULTS;

export const getDsConfig = () => current;
/** 给 stepSpring 用的参数 */
export const getSpring = () => ({ omega: current.speed, zeta: current.damping });

export function subscribeDsConfig(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** 设计系统范围内（.ds、.ds-layer）的进场和移动用全局弹簧，其余页面用传进来的那一档 */
export function dsTiming(el: Element, fallback: (typeof MOTION)[keyof typeof MOTION]) {
  if (!el.closest(".ds, .ds-layer")) return fallback;
  const { ms, ease } = springCurve(current);
  return { duration: ms / 1000, ease };
}

function apply(saved: Partial<DsConfig>) {
  const next = { ...DS_DEFAULTS };
  if (Number.isFinite(saved.speed)) next.speed = Math.min(Math.max(saved.speed!, 5), 30);
  if (Number.isFinite(saved.damping)) next.damping = Math.min(Math.max(saved.damping!, 0.3), 0.95);
  if (typeof saved.avatar === "string") next.avatar = saved.avatar;
  next.bootLines = parseLines(saved.bootLines);
  current = next;

  const own = JSON.stringify(next.bootLines) !== JSON.stringify(BOOT_LINES);
  document.cookie = `${BOOT_COOKIE}=${own ? encodeURIComponent(JSON.stringify(next.bootLines)) : ""}; path=/ui-test; max-age=${own ? 31536000 : 0}; samesite=lax`;

  const { ms, css } = springCurve(next);
  document.documentElement.style.setProperty("--ds-spring", css);
  document.documentElement.style.setProperty("--ds-spring-time", `${ms}ms`);

  if (next.avatar === DS_DEFAULTS.avatar) setAvatarSource(null);
  else
    readAvatarUrl(next.avatar).then(
      (source) => current.avatar === next.avatar && setAvatarSource(source),
      () => current.avatar === next.avatar && setAvatarSource(null),
    );
  listeners.forEach((l) => l());
}

/** 改这台浏览器里的配置并记住；传 null 恢复代码里的默认 */
export function tuneDs(patch: Partial<DsConfig> | null) {
  apply(patch ? { ...current, ...patch } : {});
  if (patch) localStorage.setItem(KEY, JSON.stringify(current));
  else localStorage.removeItem(KEY);
}

/** 读回这台浏览器的配置，并跟着其他标签页变；只在设计系统页和测试站调用 */
export function followDsConfig() {
  const read = (raw: string | null) => {
    try {
      apply(JSON.parse(raw ?? "{}") ?? {});
    } catch {
      apply({});
    }
  };
  const onStorage = (e: StorageEvent) => e.key === KEY && read(e.newValue);
  read(localStorage.getItem(KEY));
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
