/* 入口：打开某个窗口或会话的那个按钮、那一行、那张图，元素上写 data-anchor。
   从链接直接打开时页面还停在开头，要滚到入口，关掉窗口就能看到它 */

/** 离上下边这么近也算没看到：看板顶上有一条 44 高的固定筛选栏 */
const INSET = 48;
/** 页面可能还没画出来，最多等这么多帧 */
const FRAMES = 90;

function scrollerOf(el: HTMLElement) {
  for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
}

/** 把入口滚到中间；本来就看得见就不动 */
export function reveal(id: string, frames = FRAMES) {
  const el = [...document.querySelectorAll<HTMLElement>(`[data-anchor="${CSS.escape(id)}"]`)].find((e) => e.offsetWidth);
  if (!el) return void (frames && requestAnimationFrame(() => reveal(id, frames - 1)));
  const box = scrollerOf(el);
  if (!box) return;
  const [a, b] = [el.getBoundingClientRect(), box.getBoundingClientRect()];
  if (a.top >= b.top + INSET && a.bottom <= b.bottom - INSET) return;
  box.scrollTop += (a.top + a.bottom - b.top - b.bottom) / 2;
}
