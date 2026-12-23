/* 设计系统页和测试站的明暗：默认跟随系统，可以手动指定，记在这台浏览器里。
   算出来的结果写在 <html data-theme>，theme.css 的暗色值、brand/tokens.css 和 Clean 组件都认它；离开这些页面就撤掉，不影响工作区 */
import { useLayoutEffect, useSyncExternalStore } from "react";

export type ThemeMode = "system" | "light" | "dark";

const KEY = "shopilot-theme";
const DARK = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();

/** 首屏绘制前先把明暗写上，避免闪一下另一套颜色；判断方式和下面的 sync 相同 */
export const THEME_SCRIPT = `try{var m=localStorage.getItem("${KEY}")}catch(e){}document.documentElement.dataset.theme=m==="light"||m==="dark"?m:matchMedia("${DARK}").matches?"dark":"light"`;

function getMode(): ThemeMode {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function sync() {
  const mode = getMode();
  document.documentElement.dataset.theme = mode === "system" ? (window.matchMedia(DARK).matches ? "dark" : "light") : mode;
  listeners.forEach((l) => l());
}

export function setThemeMode(mode: ThemeMode) {
  if (mode === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, mode);
  sync();
}

/** 页面外框调用一次：跟着系统和其他标签页变 */
export function useFollowTheme() {
  useLayoutEffect(() => {
    const system = window.matchMedia(DARK);
    const onStorage = (e: StorageEvent) => e.key === KEY && sync();
    sync();
    system.addEventListener("change", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      system.removeEventListener("change", sync);
      window.removeEventListener("storage", onStorage);
      delete document.documentElement.dataset.theme;
    };
  }, []);
}

export const subscribeTheme = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const isDark = () => document.documentElement.dataset.theme === "dark";

export const useThemeMode = () => useSyncExternalStore(subscribeTheme, getMode, () => "system" as const);
/** 现在是不是暗色：给 canvas 这类读不到 CSS 的地方用 */
export const useDark = () => useSyncExternalStore(subscribeTheme, isDark, () => false);
