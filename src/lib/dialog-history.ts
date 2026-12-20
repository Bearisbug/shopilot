import type { MouseEvent } from "react";

// 弹层、抽屉的打开状态写在地址里（INT-020）。同一页上打开时压进历史的那一条带标记：
// history.state.dialogFrom 记着打开前的地址，所以它的上一条就是关掉之后该在的地址，关闭时后退一步，不留重复历史。
// Next 接管了原生 pushState：地址同步到 useSearchParams，自定义 state 随这一条保留，后退再前进仍在。
// router.push / router.replace 写入的条目不带标记，直达链接和别处改过地址的条目照旧替换地址。
const KEY = "dialogFrom";

/** 归一成「路径?参数」再比较：不看 hash，参数的编码写法不同也算同一个地址 */
const norm = (url: string) => {
  const u = new URL(url, window.location.href);
  const qs = u.searchParams.toString();
  return qs ? `${u.pathname}?${qs}` : u.pathname;
};

/** 修饰键、中键交给浏览器（新标签页、新窗口） */
const plainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

// 后退是异步的：popstate 之前地址还没变，这期间再次关闭不能再退一步
let leaving = false;

/** 同页打开弹层、抽屉：压一条带标记的历史，浏览器后退只关它、前进重开 */
export function pushDialog(url: string) {
  window.history.pushState({ [KEY]: norm(window.location.href) }, "", url);
}

/**
 * 原地换掉当前这条历史的地址（筛选、页签等同页参数），不向服务器要页面：走原生 history，Next 把新地址同步给 useSearchParams。
 * 当前条目的来源标记带到新地址，之后关弹层仍是后退一步。不能把整份 history.state 传回去：
 * 里面有 Next 自己的标记，带着它 Next 当成内部调用，不同步地址
 */
export function replaceInPlace(url: string) {
  const from = window.history.state?.[KEY];
  window.history.replaceState(from == null ? null : { [KEY]: from }, "", url);
}

/**
 * 一次 push 是不是在本页打开弹层、抽屉：cur 是当前参数，next 是要去的参数。只新增了参数、原有参数一个没动才算；
 * 改掉或去掉原有参数的是换到另一个对象，views 里的参数（页签）变了是换视图，这两种照常 push
 */
export function opensDialog(cur: URLSearchParams, next: URLSearchParams, views: string[] = []) {
  return next.toString() !== cur.toString() && [...cur.keys(), ...views].every((k) => next.get(k) === cur.get(k));
}

// 浏览器有 Navigation API 时能问出前面还有没有条目。带标记却没有上一条（最早的历史被浏览器裁掉）时，
// 后退不会发生，也等不到 popstate
const cannotGoBack = () => (window as { navigation?: { canGoBack?: boolean } }).navigation?.canGoBack === false;

/**
 * 关闭弹层、抽屉，url 是关掉之后该在的地址。只有当前条目的标记等于它、前面也确实有条目才后退一步，其余情况用 replace 换地址。
 * 同一次关闭会被调用多次（Esc 连按、StrictMode 下 effect 重跑、成功回调与 onOpenChange 同时触发）：
 * 后退途中和地址已经到位时什么都不做。
 */
export function closeDialog(url: string, replace: (url: string) => void) {
  const to = norm(url);
  if (leaving || norm(window.location.href) === to) return;
  if (window.history.state?.[KEY] !== to || cannotGoBack()) {
    replace(url);
    return;
  }
  leaving = true;
  window.addEventListener(
    "popstate",
    () => {
      leaving = false;
    },
    { once: true },
  );
  window.history.back();
}

/** 打开弹层的 <a>：普通点按压带标记的历史；修饰键、中键照常交给浏览器 */
export function openDialogClick(e: MouseEvent<HTMLAnchorElement>) {
  if (e.defaultPrevented || !plainClick(e)) return;
  e.preventDefault();
  pushDialog(e.currentTarget.href);
}

/**
 * 弹层里通往别的页面的链接。当前条目带标记时用目标页替换它，从目标页后退一步回到打开前的页面；
 * 目标就是打开前的页面时只关弹层。不带标记（直达链接）时先关再由链接自己跳转。
 * 带标记时不能先 closeDialog 再让 Link 跳转：后退是异步的，会和 Link 的 push 抢先后。
 */
export function leaveDialogClick(e: MouseEvent<HTMLAnchorElement>, close: () => void, replace: (href: string) => void) {
  const from = window.history.state?.[KEY];
  if (!plainClick(e) || from == null) {
    close();
    return;
  }
  e.preventDefault();
  const href = e.currentTarget.getAttribute("href") ?? e.currentTarget.href;
  if (norm(href) === from) close();
  else replace(href);
}
