"use client";

import { animate, domAnimation, LazyMotion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from "motion/react";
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
/** 往后一张是 1，往前一张是 -1；决定转盘往哪边转 */
type Turn = 1 | -1;

/** 看图和视频：画面直接浮在模态窗口的模糊背景上，不带面板，完整显示不裁切。左右箭头或方向键换上下张，像旋转木马一样横着转过去，到头接着从另一头来；底部一排缩略图。点画面以外的地方、右上角的叉、Esc 都能关。视频转到正中就播，转走就停，用浏览器自带的播放条。index 是 null 时关着 */
export function ImageViewer({ index, module, ...props }: Omit<Props, "index"> & { index: number | null; module: ModuleName }) {
  const [turn, setTurn] = useState<Turn>(1);
  const count = props.images.length;
  const step = (by: Turn) => {
    if (index === null || count < 2) return;
    setTurn(by);
    props.onIndexChange((index + by + count) % count);
  };
  const jump = (to: number) => {
    if (index === null || to === index) return;
    setTurn(to > index ? 1 : -1);
    props.onIndexChange(to);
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
          step(e.key === "ArrowRight" ? 1 : -1);
        }}
      >
        {index !== null && <Viewer {...props} index={index} turn={turn} step={step} jump={jump} />}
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

/** 转盘：每换一次，新的一张接在前进方向的下一格，整个转盘转一格；点很远的缩略图也只转一格。连着点时从当前位置接着转，停稳后只留正在看的这张 */
function Carousel({ title, images, index, turn, onClose }: Omit<Props, "onIndexChange"> & { turn: Turn }) {
  const [slots, setSlots] = useState([{ at: 0, index }]);
  const current = slots[slots.length - 1];
  if (current.index !== index) setSlots([...slots.filter((s) => s.at !== current.at + turn), { at: current.at + turn, index }]);
  const position = useMotionValue(0);
  const still = useReducedMotion();
  // 从画面上按下、拖到外面才松手（拖进度条时常有），不算点空白
  const held = useRef(false);
  useLayoutEffect(() => {
    if (position.get() === current.at) return;
    // 走的距离大，比全局弹簧慢三成才看得清
    const omega = getSpring().omega * 0.7;
    const run = animate(position, current.at, {
      ...(still ? { duration: 0 } : { type: "spring", stiffness: omega ** 2, damping: 2 * omega, restDelta: 0.001 }),
      onComplete: () => setSlots((all) => all.slice(-1)),
    });
    return () => run.stop();
  }, [position, current.at, still]);

  return (
    <LazyMotion features={domAnimation}>
      <div onPointerDown={(e) => void (held.current = onPicture(e))} onClick={(e) => !held.current && !onPicture(e) && onClose()} className="absolute inset-0 overflow-clip perspective-[100rem]">
        {slots.map((s) => (
          <Slot key={s.at} at={s.at} position={position} active={s === current}>
            <Picture item={images[s.index]} active={s === current} alt={s === current ? `${title}，第 ${s.index + 1} 张` : ""} />
          </Slot>
        ))}
      </div>
    </LazyMotion>
  );
}

function Picture({ item, active, alt }: { item: ViewerItem; active: boolean; alt: string }) {
  return typeof item === "string" ? <Media contain src={item} alt={alt} /> : <Video {...item} active={active} alt={alt} />;
}

/** 视频：读到尺寸前先显示封面，之后视频框按比例撑到图片区最大，播放条正好和画面一样宽 */
function Video({ poster, video, active, alt }: { poster: string; video: string; active: boolean; alt: string }) {
  const el = useRef<HTMLVideoElement>(null);
  const [ratio, setRatio] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // 浏览器不让自动播时停在开头，用播放条点一下就行
    if (active) el.current?.play().catch(() => {});
    else el.current?.pause();
  }, [active]);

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

function Viewer({ index, turn, step, jump, ...props }: Omit<Props, "onIndexChange"> & { turn: Turn; step: (by: Turn) => void; jump: (to: number) => void }) {
  const { title, images } = props;
  const strip = useRef<HTMLDivElement>(null);
  const count = images.length;
  // 缩略图多时，当前这张滚到中间
  useLayoutEffect(() => {
    const el = strip.current;
    const thumb = el?.children[index] as HTMLElement | undefined;
    if (el && thumb) el.scrollLeft = thumb.offsetLeft - (el.clientWidth - thumb.offsetWidth) / 2;
  }, [index]);

  return (
    <>
      <ModalLabel title={title} description={`第 ${index + 1} 张，共 ${count} 张`} />
      <Carousel {...props} index={index} turn={turn} />
      {count > 1 && (
        <>
          <Arrow label="上一张" onClick={() => step(-1)} className="left-1 md:left-[calc(11.6vw-1.1875rem)]" />
          <Arrow label="下一张" next onClick={() => step(1)} className="right-1 md:right-[calc(11.6vw-1.1875rem)]" />
          <div className="absolute bottom-2.75 left-1/2 max-w-[calc(100%-8rem)] -translate-x-1/2">
            {/* 四周多留 4 给焦点环，不会被滚动区裁掉 */}
            <div ref={strip} role="group" aria-label="缩略图" data-hscroll="intended" className="scroll-nav relative flex gap-1.5 overflow-x-auto p-1">
              {images.map((item, i) => (
                <button key={i} type="button" aria-label={`看第 ${i + 1} 张`} aria-current={i === index ? "true" : undefined} onClick={() => jump(i)} className="focus-ring relative size-12 shrink-0 cursor-pointer rounded-lg">
                  <Media src={typeof item === "string" ? item : item.poster} className="rounded-lg" />
                  {typeof item !== "string" && (
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="absolute inset-0 m-auto size-5 rounded-full bg-black/50 fill-white">
                      <path d="M9.5 7.5v9l7-4.5z" />
                    </svg>
                  )}
                </button>
              ))}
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
