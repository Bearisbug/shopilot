/* 液态玻璃的全局默认值：没有单独传参数的地方都用这一份。
   在设计系统页调好后，把「复制参数」的结果贴进 GLASS_DEFAULTS，就成为所有人的默认。 */

export const GLASS_DEFAULTS = {
  /** 弧面宽度，镜片高度的倍数：越大越厚 */
  bevel: 0.83,
  /** 边缘把画面往里拉多远，镜片高度的倍数 */
  refract: 0.91,
  /** 中间放大多少 */
  magnify: 0.12,
  /** 边缘色散，占折射量的比例 */
  dispersion: 0.042,
  /** 磨砂：下层画面糊多少，高斯模糊的标准差，镜片高度的倍数，0 为全透 */
  frost: 0.02,
  /** 边缘高光 */
  rim: 0.29,
  /** 投影 */
  shadow: 0.15,
  /** 切换途中宽度增加的比例 */
  growWidth: 0.12,
  /** 切换途中高度增加的比例 */
  growHeight: 0.35,
  /** 滑动快慢 */
  speed: 14,
  /** 阻尼：越小回弹越多，1 以下 */
  damping: 0.75,
};
export type GlassOptions = typeof GLASS_DEFAULTS;

const KEY = "shopilot-glass";
const listeners = new Set<() => void>();
let current: GlassOptions = GLASS_DEFAULTS;

export const getGlass = () => current;

export function subscribeGlass(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function apply(patch: Partial<GlassOptions>) {
  const valid = Object.entries(patch).filter(([k, v]) => k in GLASS_DEFAULTS && Number.isFinite(v));
  current = valid.length ? { ...GLASS_DEFAULTS, ...Object.fromEntries(valid) } : GLASS_DEFAULTS;
  listeners.forEach((l) => l());
}

/** 改这台浏览器里的默认值，并记住；传 null 恢复代码里的默认 */
export function tuneGlass(patch: Partial<GlassOptions> | null) {
  apply(patch ? { ...current, ...patch } : {});
  if (patch) localStorage.setItem(KEY, JSON.stringify(current));
  else localStorage.removeItem(KEY);
}

/** 读回这台浏览器调过的值，并跟着其他标签页的滑杆变；只在设计系统页和测试站调用 */
export function followGlassTuning() {
  const read = (raw: string | null) => {
    try {
      apply(JSON.parse(raw ?? "{}"));
    } catch {
      apply({});
    }
  };
  const onStorage = (e: StorageEvent) => e.key === KEY && read(e.newValue);
  read(localStorage.getItem(KEY));
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
