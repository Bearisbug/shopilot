"use client";

import { animate, domAnimation, LazyMotion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getSpring } from "@/lib/ds-config";
import { cn } from "@/lib/utils";
import { Media } from "./media";
import { Modal, ModalContent, ModalLabel } from "./modal";
import type { ModuleName } from "./nav-bar";

/** 图片写地址；视频给封面和能播的地址 */
export type ViewerItem = string | { poster: string; video: string };
type Props = { title: string; images: readonly ViewerItem[]; /** 正在看第几张，从 0 数 */ index: number; onIndexChange: (index: number) => void; onClose: () => void };

/** 看图和视频：画面直接浮在模态窗口的模糊背景上，不带面板，完整显示不裁切。左右箭头或方向键换上下张，像旋转木马一样横着转过去，到头接着从另一头来；底部一排缩略图，框住正在看的那张，点隔得远的会逐张转过去。点画面以外的地方、右上角的叉、Esc 都能关。视频转到正中就播，转走就停，用浏览器自带的播放条。index 是 null 时关着 */
export function ImageViewer({ index, module, ...props }: Omit<Props, "index"> & { index: number | null; module: ModuleName }) {
  // 这次往后转几张，往前是负数
  const [by, setBy] = useState(0);
  const count = props.images.length;
  const turn = (n: number) => {
    if (index === null || count < 2 || !n) return;
    setBy(n);
    props.onIndexChange((index + n + count) % count);
  };
  return (
    <Modal open={index !== null} onOpenChange={(open) => !open && props.onClose()}>
      <ModalContent
        bare
        module={module}
        onKeyDown={(e) => {
          // 点过视频后，左右键归播放条，用来快进快退
          if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.target instanceof HTMLVideoElement) return;
          e.preventDefault();
          turn(e.key === "ArrowRight" ? 1 : -1);
        }}
      >
        {index !== null && <Viewer {...props} index={index} by={by} turn={turn} />}
      </ModalContent>
    </Modal>
  );
}

/** 点在画面上：视频框和画面一样大；img 铺满图片区，按比例缩放后两边的留白不算 */
function onPicture(e: React.MouseEvent) {
  if (e.target instanceof HTMLVideoElement) return true;
  if (!(e.target instanceof HTMLImageElement)) return false;
  const { naturalWidth: w, naturalHeight: h } = e.target;
  const box = e.target.getBoundingClientRect();
  const scale = Math.min(box.width / w, box.height / h);
  return Math.abs(e.clientX - box.x - box.width / 2) <= (w * scale) / 2 && Math.abs(e.clientY - box.y - box.height / 2) <= (h * scale) / 2;
}

/** 转盘上相邻两张隔 60 度，半径是屏宽的六成 */
const ANGLE = 60;
const RADIUS = "60vw";

/** 转盘：所有图片按顺序排在一圈格子上，转几张就依次经过几格。连着点时从当前位置接着转，停稳后只留正在看的这张 */
function Carousel({ title, images, index, by, onClose }: Omit<Props, "onIndexChange"> & { by: number }) {
  const count = images.length;
  const [first] = useState(index);
  /** 第几格上是第几张 */
  const imageAt = (at: number) => (((first + at) % count) + count) % count;
  // at 是要停在的格子，from 到 to 是转动时要画出来的
  const [track, setTrack] = useState({ at: 0, from: 0, to: 0 });
  if (imageAt(track.at) !== index) {
    const at = track.at + (imageAt(track.at + by) === index ? by : index - imageAt(track.at));
    setTrack({ at, from: Math.min(track.from, at), to: Math.max(track.to, at) });
  }
  const position = useMotionValue(0);
  // 正中是哪一格，视频转到正中才播
  const [center, setCenter] = useState(0);
  useMotionValueEvent(position, "change", (p) => setCenter(Math.round(p)));
  const still = useReducedMotion();
  // 从画面上按下、拖到外面才松手（拖进度条时常有），不算点空白
  const held = useRef(false);
  useLayoutEffect(() => {
    const far = Math.abs(track.at - position.get());
    if (!far) return;
    // 转一张用弹簧，走的距离大，比全局慢三成才看得清；转好几张用固定时长，每多一张加 0.15 秒，中间每张都看得到，结尾也不拖
    const omega = getSpring().omega * 0.7;
    const motion = far > 1.5 ? ({ duration: 0.4 + 0.15 * far, ease: [0.35, 0.2, 0.25, 1] } as const) : ({ type: "spring", stiffness: omega ** 2, damping: 2 * omega, restDelta: 0.001 } as const);
    const run = animate(position, track.at, {
      ...(still ? { duration: 0 } : motion),
      onComplete: () => setTrack((t) => ({ at: t.at, from: t.at, to: t.at })),
    });
    return () => run.stop();
  }, [position, track.at, still]);

  return (
    <LazyMotion features={domAnimation}>
      <div onPointerDown={(e) => void (held.current = onPicture(e))} onClick={(e) => !held.current && !onPicture(e) && onClose()} className="absolute inset-0 overflow-clip perspective-[100rem]">
        {Array.from({ length: track.to - track.from + 1 }, (_, i) => track.from + i).map((at) => (
          <Slot key={at} at={at} position={position} active={at === track.at}>
            <Picture item={images[imageAt(at)]} active={at === track.at} playing={at === track.at && at === center} alt={at === track.at ? `${title}，第 ${index + 1} 张` : ""} />
          </Slot>
        ))}
      </div>
    </LazyMotion>
  );
}

/** 视频只是路过时显示封面，不加载 */
function Picture({ item, active, playing, alt }: { item: ViewerItem; active: boolean; playing: boolean; alt: string }) {
  const [reached, setReached] = useState(active);
  if (active && !reached) setReached(true);
  if (typeof item === "string") return <Media contain src={item} alt={alt} />;
  return reached ? <Video {...item} playing={playing} alt={alt} /> : <Media contain src={item.poster} alt={alt} />;
}

/** 视频：读到尺寸前先显示封面，之后视频框按比例撑到图片区最大，播放条正好和画面一样宽 */
function Video({ poster, video, playing, alt }: { poster: string; video: string; playing: boolean; alt: string }) {
  const el = useRef<HTMLVideoElement>(null);
  const [ratio, setRatio] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // 浏览器不让自动播时停在开头，用播放条点一下就行
    if (playing) el.current?.play().catch(() => {});
    else el.current?.pause();
  }, [playing]);

  return (
    <div className="@container-size relative grid size-full place-items-center">
      {!ratio && <Media contain src={poster} alt={alt} className="absolute inset-0" />}
      <video
        ref={el}
        src={video}
        controls
        playsInline
        aria-label={alt}
        onLoadedMetadata={(e) => setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
        onError={() => setFailed(true)}
        style={{ aspectRatio: ratio || undefined, width: ratio ? `min(100cqw, 100cqh * ${ratio})` : 0 }}
        className="relative focus-visible:outline-none"
      />
      {failed && (
        <p role="alert" className="absolute rounded-full bg-black/60 px-3 py-1 text-white">
          视频加载不出来
        </p>
      )}
    </div>
  );
}

/** 图片区：上下各留 132，屏幕矮就按比例收；宽屏左右让出箭头，窄屏箭头挪到缩略图两边 */
function Slot({ at, position, active, children }: { at: number; position: MotionValue<number>; active: boolean; children: React.ReactNode }) {
  const away = useTransform(position, (p) => Math.max(-1.5, Math.min(1.5, at - p)));
  const transform = useTransform(away, (d) => (d ? `translateZ(calc(-1 * ${RADIUS})) rotateY(${d * ANGLE}deg) translateZ(${RADIUS})` : "none"));
  const opacity = useTransform(away, [-1, -0.3, 0.3, 1], [0, 1, 1, 0]);
  return (
    <m.div aria-hidden={!active} style={{ transform, opacity }} className={cn("absolute inset-0 px-4 py-[clamp(5rem,13.5dvh,8.25rem)] md:px-[calc(11.6vw+2.625rem)]", !active && "pointer-events-none")}>
      {children}
    </m.div>
  );
}

function Viewer({ index, by, turn, ...props }: Omit<Props, "onIndexChange"> & { by: number; turn: (n: number) => void }) {
  const { title, images } = props;
  const strip = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const still = useReducedMotion();
  const count = images.length;
  // 缩略图多时，当前这张滚到中间
  useLayoutEffect(() => {
    const el = strip.current;
    const thumb = el?.children[index] as HTMLElement | undefined;
    if (el && thumb) el.scrollTo({ left: thumb.offsetLeft - (el.clientWidth - thumb.offsetWidth) / 2, behavior: opened.current && !still ? "smooth" : "instant" });
    opened.current = true;
  }, [index, still]);

  return (
    <>
      <ModalLabel title={title} description={`第 ${index + 1} 张，共 ${count} 张`} />
      <Carousel key={count} {...props} index={index} by={by} />
      {count > 1 && (
        <>
          <Arrow label="上一张" onClick={() => turn(-1)} className="left-1 md:left-[calc(11.6vw-1.1875rem)]" />
          <Arrow label="下一张" next onClick={() => turn(1)} className="right-1 md:right-[calc(11.6vw-1.1875rem)]" />
          <div className="absolute bottom-1.75 left-1/2 max-w-[calc(100%-8rem)] -translate-x-1/2">
            {/* 四周多留 8：选中框和焦点环占 4，再空 4，不会被滚动区裁掉 */}
            <div ref={strip} role="group" aria-label="缩略图" data-hscroll="intended" className="scroll-nav relative flex gap-1.5 overflow-x-auto p-2">
              {images.map((item, i) => (
                <button key={i} type="button" aria-label={`看第 ${i + 1} 张`} aria-current={i === index ? "true" : undefined} onClick={() => turn(i - index)} className={cn("focus-ring relative size-12 shrink-0 cursor-pointer rounded-lg transition-opacity duration-(--motion-duration-move)", i !== index && "opacity-50 hover:opacity-100")}>
                  <Media src={typeof item === "string" ? item : item.poster} className="rounded-lg" />
                  {typeof item !== "string" && (
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="absolute inset-0 m-auto size-5 rounded-full bg-black/50 fill-white">
                      <path d="M9.5 7.5v9l7-4.5z" />
                    </svg>
                  )}
                </button>
              ))}
              {/* 框住正在看的那张：离图 2，粗 2，换的时候滑过去；不能用全局弹簧，回弹会冲出滚动区被裁掉 */}
              <span aria-hidden="true" data-control style={{ transform: `translateX(${index * 3.375}rem)` }} className="pointer-events-none absolute top-1 left-1 size-14 rounded-xl border-2 border-foreground transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" />
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** 箭头和右上角的叉同一种细线：画面 18×36，点按范围 56 */
function Arrow({ label, next, onClick, className }: { label: string; next?: boolean; onClick: () => void; className: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={cn("focus-ring state-layer absolute bottom-2 grid size-14 cursor-pointer place-items-center rounded-full md:top-1/2 md:bottom-auto md:-translate-y-1/2", className)}>
      <svg viewBox="0 0 18 36" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true" className={cn("h-9 w-4.5 overflow-visible max-md:h-6 max-md:w-3", next && "rotate-180")}>
        <path d="M18 0 0 18 18 36" />
      </svg>
    </button>
  );
}
