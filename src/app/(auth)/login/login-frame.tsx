"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { createContext, useEffect, useLayoutEffect, useRef, useState } from "react";

const paired = (segment: string | null) => segment === "login" || segment === "signup";

/**
 * 登录和注册之间的底部入口（auth-parts.tsx 的 AuthFooter）在换页开始时调用：这一次换页由 LoginFrame 把视口带回新表单开头。
 * 那两个链接带 scroll={false}，Next 不再一帧滚到页首。浏览器前进后退不经过这里，位置由浏览器恢复。
 */
export const AuthReturnToTop = createContext<() => void>(() => {});

/**
 * 视口跟着高度过渡从 seen 记的位置回到页首：用过渡自己的进度，同一条曲线、同时落定。
 * 交还滚动的三种情况：用户动手（滚轮、触摸、按键）；位置比上一帧写下的更靠下（拖滚动条等）；下一次换页取消了这次过渡。
 */
function follow(resize: Animation, seen: { current: number }) {
  const top = seen.current;
  const hands = new AbortController();
  for (const type of ["wheel", "touchstart", "keydown"]) window.addEventListener(type, () => hands.abort(), { passive: true, signal: hands.signal });
  let last = top;
  const step = () => {
    // 过渡不留终态：走完后读不到进度，按 1 算；被取消时进度是 null
    const progress = resize.playState === "finished" ? 1 : resize.effect?.getComputedTiming().progress;
    if (hands.signal.aborted || progress == null || window.scrollY > last + 2) return hands.abort();
    seen.current = last = top * (1 - progress);
    window.scrollTo({ top: last, behavior: "instant" });
    if (progress < 1) requestAnimationFrame(step);
    else hands.abort();
  };
  // 量新表单高度时页面按新内容排过一次版，变矮的话位置已被浏览器夹小：高度过渡已经把文档撑回原来的高度，先放回出发位置再走
  window.scrollTo({ top, behavior: "instant" });
  requestAnimationFrame(step);
}

/**
 * 卡片里换页时的衔接，时序和入场样式在 login-stage.css。直接打开的那一页不做入场；之后每换到另一个认证页（含浏览器前进后退）：
 * 登录和注册互换走 .auth-rise，这一层的高度从画面上当时的值过渡到新表单的高度；换到其余认证页走 .auth-swap，高度不过渡。
 * 卡片居中，高度一变，卡片和标志跟着上下移动。旧表单随换页卸载，这里不留它的副本，也不截它的画面。
 */
export function LoginFrame({ children }: { children: React.ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const [view, setView] = useState<{ segment: string | null; enter?: "auth-rise" | "auth-swap" }>({ segment });
  if (view.segment !== segment) {
    setView({ segment, enter: paired(view.segment) && paired(segment) ? "auth-rise" : "auth-swap" });
  }
  const box = useRef<HTMLDivElement>(null);
  const painted = useRef(0);
  const resize = useRef<Animation | null>(null);
  const seen = useRef(0);
  const toTop = useRef(false);

  // 记下画面上最近一帧的高度；高度过渡走到一半时记到的是中间值，这时反向切换就从中间值接着走。
  // 这里只记数、不写样式也不触发渲染：过渡在改高度，量到的变化不能反过来再起一次过渡
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) painted.current = entry.contentRect.height;
    });
    observer.observe(el);
    // 页面滚到了哪里也记着：换页时新内容一排版，浏览器就可能把位置夹小，那时再读已经不是出发位置
    const onScroll = () => {
      seen.current = window.scrollY;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  // 新一页的内容已经在页面里、还没画出来：从上一帧的高度过渡到它的实际高度
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const from = painted.current;
    const lift = toTop.current;
    toTop.current = false;
    resize.current?.cancel();
    resize.current = null;
    if (view.enter !== "auth-rise") return;
    const to = el.getBoundingClientRect().height;
    const css = getComputedStyle(el);
    // 不带单位的毫秒数，原样交给动画
    const duration = parseFloat(css.getPropertyValue("--auth-shift-ms"));
    // 直接是目标高度的四种情况：减少动态效果（样式里没有时长）、旧高度还没量到、新内容还没渲染出来、两页一样高
    if (!duration || !from || !to || Math.abs(to - from) < 1) {
      if (lift) window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    // 过渡期间上下裁到当时的高度，左右不裁（输入框的焦点环伸出左右两边）。
    // 用 clip-path 不用 overflow：它随动画结束一起撤掉，也不会让这一层变成聚焦时能被滚动的容器
    const clip = "inset(0 -100vmax)";
    resize.current = el.animate(
      { height: [`${from}px`, `${to}px`], clipPath: [clip, clip] },
      { duration, easing: css.getPropertyValue("--auth-shift-easing").trim() },
    );
    if (lift && seen.current > 0) follow(resize.current, seen);
  }, [view]);

  return (
    <div ref={box} className="auth-frame">
      <AuthReturnToTop
        value={() => {
          toTop.current = true;
        }}
      >
        <div key={segment} className={view.enter}>
          {children}
        </div>
      </AuthReturnToTop>
    </div>
  );
}
