"use client";

import { useLayoutEffect, useRef } from "react";

type Options = {
  open: boolean;
  /** 第几轮打开，每次打开加一，遮罩和面板随之重新挂载 */
  round: number;
  /** 调用方的 onCloseAutoFocus：preventDefault 表示焦点由它安排 */
  onCloseAutoFocus?: (event: Event) => void;
};

/**
 * 弹窗、抽屉、确认框关闭后把键盘焦点还给打开它的元素（A11Y-013）。返回值接到 Radix Content 的 onCloseAutoFocus。
 *
 * 受控使用、没有 Trigger 的 Radix 弹层不知道该把焦点还给谁，这里在打开的那次提交里记下当时的焦点。
 * 归还发生在内容卸载之后（Radix 的时机），并且只在焦点没有着落时才动：
 * 用户已经把焦点移到别处，或者浮层退场没结束又重开了，上一次关闭的回收都不执行。
 */
export function useReturnFocus({ open, round, onCloseAutoFocus }: Options) {
  const opener = useRef<{ round: number; path: HTMLElement[] }>({ round: -1, path: [] });

  // 放在 layout effect：这次提交里菜单还没卸载、Radix 也还没把焦点移进内容。
  // 每轮只记一次，StrictMode 重跑 effect 时焦点已经在内容里了
  useLayoutEffect(() => {
    const record = opener.current;
    if (!open || record.round === round) return;
    // 上一轮退场没结束就重开时，焦点原本在刚被换掉的旧内容里，这一刻读到的是空：沿用上一轮记下的打开者
    const path = focusPath();
    opener.current = { round, path: path.length ? path : record.path };
  }, [open, round]);

  return (event: Event) => {
    const record = opener.current;
    if (record.round !== round) {
      // 退场没结束就重开了：焦点已经归新一轮，上一轮的回收连同调用方的安排一起作废
      event.preventDefault();
      return;
    }
    // 用完即弃，不留着已经从页面消失的节点
    const path = record.path;
    record.path = [];

    onCloseAutoFocus?.(event);
    if (event.defaultPrevented) return;

    const active = document.activeElement;
    if (active && active !== document.body) {
      // 焦点已有着落：拦下 Radix 的默认回收，不从用户手里抢焦点
      event.preventDefault();
      return;
    }
    const target = path.find((el) => el.isConnected);
    if (target) {
      event.preventDefault();
      target.focus();
    }
    // 没有可还的元素时不拦：带 Trigger 的用法由 Radix 还给 Trigger
  };
}

/** 当前焦点；它在菜单里时再往外记到菜单的触发项（菜单项会随菜单一起消失，焦点要落回触发它的按钮） */
function focusPath() {
  const path: HTMLElement[] = [];
  let el = document.activeElement;
  while (el instanceof HTMLElement && el !== document.body && !path.includes(el)) {
    path.push(el);
    const triggerId = el.closest('[role="menu"]')?.getAttribute("aria-labelledby");
    el = triggerId ? document.getElementById(triggerId) : null;
  }
  return path;
}
