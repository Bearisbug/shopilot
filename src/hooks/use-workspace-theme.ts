"use client";

import { useLayoutEffect } from "react";

/**
 * 工作区挂载期间，把「当前是暗色」写成 <html> 上的 dark 类，卸载时撤掉。
 *
 * affectUI Clean 的组件只在祖先带 .dark 或 data-theme="dark" 时换成暗色取值。本项目跟随系统时 <html> 上不写 data-theme，
 * 明暗由 brand/tokens.css 的媒体查询切换，组件内部就停在浅色：中性徽章成了深底黑字，头像仍是浅色底。
 * 判据与 tokens.css 相同：手动的 data-theme 优先，没有时跟随系统。挂到 body 的浮层同在 <html> 之下，一并跟随。
 *
 * 标记不能改写成 data-theme：它在 <html> 上表示手动指定，写了就分不清是不是跟随系统；写在别的元素上，
 * tokens.css 的 [data-theme="dark"] 会在那个元素上重设一遍基础层暗色，盖掉 :root 上工作区后台层的取值。
 */
export function useWorkspaceTheme() {
  // layout effect：站内跳进工作区、画册里切换外观时，标记在这一帧绘制前到位
  useLayoutEffect(() => {
    const root = document.documentElement;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const manual = root.dataset.theme;
      root.classList.toggle("dark", manual === "dark" || (manual !== "light" && system.matches));
    };
    sync();
    system.addEventListener("change", sync);
    // 只看 <html> 的 data-theme 这一个属性，不观察子树
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      system.removeEventListener("change", sync);
      observer.disconnect();
      root.classList.remove("dark");
    };
  }, []);
}
