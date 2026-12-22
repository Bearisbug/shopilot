"use client"

import * as React from "react"

// 最近一次输入来自键盘还是指针。捕获阶段就记下，早于触发器自己的处理函数
let keyboard = false

if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => void (keyboard = true), true)
  document.addEventListener("pointerdown", () => void (keyboard = false), true)
}

/**
 * 菜单、气泡在挂载的那一刻取一次：这次是不是指针打开的。指针打开的淡入，键盘打开的直接出现。
 * 要放在随每次打开挂载的组件里用（Radix Portal 的子组件），常驻的组件只会取到第一次的值。
 */
function useOpenedByPointer() {
  return React.useState(() => !keyboard)[0]
}

/** 最近一次输入是不是键盘。脚本把焦点从菜单还给按钮时，:focus-visible 总是命中，要用这个区分 */
const lastInputWasKeyboard = () => keyboard

export { lastInputWasKeyboard, useOpenedByPointer }
