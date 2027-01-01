"use client";

import { animate, AnimatePresence, cancelFrame, domAnimation, frame, LazyMotion, useMotionValue, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { Fragment, useCallback, useLayoutEffect, useRef, useState } from "react";
import { ActionButton, ButtonGroup, FilledTextarea, GhostSelectTrigger, IconButton, TextLink } from "@/components/ds/controls";
import { Bubble, DayLabel, Duration, FROST, ImageGrid, MessageGroup, Notice, PersonAvatar, Pill, ProductCard, VDivider } from "@/components/ds/display";
import { Ms } from "@/components/ds/icons";
import { ImageStack } from "@/components/ds/image-stack";
import { ImageViewer } from "@/components/ds/image-viewer";
import { useLanding } from "@/components/ds/magic-move";
import { Media } from "@/components/ds/media";
import { Menu, MenuContent, MenuItem, MenuTrigger, SelectMenu, SelectMenuItem } from "@/components/ds/menu";
import { Select, SelectValue } from "@/components/ui/select";
import { getSpring } from "@/lib/ds-config";
import { MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { CLIPS } from "./clips";
import { type Conv, COUPONS, QUICK_REPLIES } from "./demo-data";
import { ACCOUNT, type Message, PLATFORM_LABEL, TICKET_TYPES } from "./mock";
import { Bone, sceneView } from "./scenes";
import { claim, createTicket, draftOf, giveToAi, LIMIT, openPhoto, resolve, retry, type Scene, send, setDraft, unclaim, useDemo, waitText } from "./store";

const MAX_LENGTH = 2000;

type Side = "buyer" | "agent";
type Sided = Extract<Message, { kind: "text" | "image" | "card" | "video" | "product" }>;
/** 图片和视频：连着发的收进一个宫格，点开在同一个窗口里翻 */
type Shot = Extract<Message, { kind: "image" | "video" }>;
type Group = { id: string; from: Side; by?: string; items: Sided[] };
type Section = { id: string; day?: string; blocks: (Group | Extract<Message, { kind: "system" }>)[] };

/** 同一个人前后两条相差不超过几分钟，算一组，只在最后显示一次时间 */
const MERGE_MINUTES = 5;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** 买家从商品页进来时带的商品卡没有时间，跟后面那条走 */
const timeOf = (m: Sided) => (m.kind === "product" ? undefined : m.time);
const byOf = (m: Sided) => ("by" in m ? m.by : undefined);

/** 先按日期分节，节里再把同一个人连着发的合成一组 */
function sectionsOf(messages: Message[]) {
  const sections: Section[] = [{ id: "start", blocks: [] }];
  for (const m of messages) {
    if (m.kind === "day") {
      sections.push({ id: m.id, day: m.text, blocks: [] });
      continue;
    }
    const { blocks } = sections[sections.length - 1];
    if (m.kind === "system") {
      blocks.push(m);
      continue;
    }
    const from = m.kind === "product" ? "buyer" : m.from;
    const last = blocks.at(-1);
    if (last && "items" in last && last.from === from && last.by === byOf(m)) {
      const [a, b] = [timeOf(last.items[last.items.length - 1]), timeOf(m)];
      if (!a || !b || Math.abs(minutes(b) - minutes(a)) <= MERGE_MINUTES) {
        last.items.push(m);
        continue;
      }
    }
    blocks.push({ id: m.id, from, by: byOf(m), items: [m] });
  }
  return sections.filter((s) => s.blocks.length);
}

/** 组里连着的图片和视频收成一段，画成宫格；别的消息一条一段 */
function runsOf(items: Sided[]) {
  const runs: (Shot[] | Exclude<Sided, Shot>)[] = [];
  for (const m of items) {
    const last = runs.at(-1);
    if (m.kind !== "image" && m.kind !== "video") runs.push(m);
    else if (Array.isArray(last)) last.push(m);
    else runs.push([m]);
  }
  return runs;
}
/** 一段图片、视频只出一行状态：有失败的先说失败，再是发送中 */
const statusOf = (shots: Shot[]) => shots.find((m) => m.send === "failed") ?? shots.find((m) => m.send === "sending") ?? shots[shots.length - 1];

/** 消息下面一行：谁发的、时间；没发出去的可以重试。状态写在时间左边：这一行靠右，写在右边的话状态一消失时间就会往右蹦。组里不是最后一条的，只在发送中、发送失败时出现 */
function Meta({ conv, m, last }: { conv: string; m: Sided; last: boolean }) {
  const status = "send" in m ? m.send : undefined;
  const by = byOf(m);
  if (m.kind === "product" || !(last || status)) return null;
  return (
    <p className="t-micro flex items-center gap-1 text-muted-foreground tabular-nums">
      {by && by !== ACCOUNT.name && <span>{by} ·</span>}
      {status === "sending" && <span role="status">发送中 ·</span>}
      {status === "failed" && (
        <>
          <span role="alert" className="font-medium text-(--ui-danger-text)">
            发送失败
          </span>
          <TextLink size="s" className="-my-1 mx-1 text-xs" onClick={() => retry(conv, m.id)}>
            重试
          </TextLink>
          <span aria-hidden="true">·</span>
        </>
      )}
      <time>{m.time}</time>
    </p>
  );
}

const ROBOTS = ["AI", "平台机器人"];

/** 买家圆角方形，和会话头部一样；我方圆形，机器人用图标 */
function SenderAvatar({ group, conv }: { group: Group; conv: Conv }) {
  if (group.from === "buyer") return <PersonAvatar name={conv.buyer} />;
  const by = group.by ?? ACCOUNT.name;
  if (!ROBOTS.includes(by)) return <PersonAvatar round name={by} />;
  return (
    <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-(--ui-solid) text-background">
      <Ms name="smart_toy" className="size-5" />
    </span>
  );
}

/** 气泡里的双语：上面是平台上的外文，虚线下面是中文（买家消息是译文，客服消息是原文） */
function TextBubble({ m }: { m: Extract<Message, { kind: "text" }> }) {
  const buyer = m.from === "buyer";
  return (
    <Bubble from={m.from} failed={m.send === "failed"} className="max-w-[min(100%,37.5rem)] wrap-anywhere">
      <p lang={m.lang} className={cn("t-body", m.zh && m.send !== "failed" && "text-muted-foreground")}>
        {m.text}
      </p>
      {m.zh && (
        <>
          <div aria-hidden="true" className="my-2.5 border-t-2 border-dotted border-(--ui-solid)/20" />
          <p className="flex gap-2 text-sm">
            <Ms name={buyer ? "emoji_language" : "language"} className="mt-0.5 size-4 text-(--ui-solid)" />
            <span>
              <Pill className="mr-1.5 align-[1px]">{buyer ? "译 · Shopilot" : "原文"}</Pill>
              {m.zh}
            </span>
          </p>
        </>
      )}
    </Bubble>
  );
}

/** 发出去的卡片：从右栏商品发的，商品图飞过来落在这里 */
function SentCard({ m }: { m: Extract<Message, { kind: "card" }> }) {
  return <ProductCard ref={useLanding<HTMLDivElement>(m.id)} image={m.image} title={m.title} price={m.note} />;
}

function MessageBody({ m }: { m: Exclude<Sided, Shot> }) {
  switch (m.kind) {
    case "product":
      return <ProductCard image={m.image} title={m.title} price={m.price} />;
    case "card":
      return <SentCard m={m} />;
    case "text":
      return <TextBubble m={m} />;
  }
}

/** 单独一个视频按竖版封面显示；其余进宫格 */
function Shots({ shots, onOpen }: { shots: Shot[]; onOpen: (id: string) => void }) {
  const [first] = shots;
  if (shots.length === 1 && first.kind === "video") {
    return (
      <button type="button" data-anchor={first.id} aria-label={`播放视频，时长 ${first.duration}`} onClick={() => onOpen(first.id)} className="state-layer focus-ring relative aspect-9/16 w-25 cursor-pointer overflow-hidden rounded-xl bg-(--ui-dock)">
        <Media src={first.poster} />
        <Duration>{first.duration}</Duration>
      </button>
    );
  }
  return <ImageGrid images={shots.map((m) => (m.kind === "video" ? { id: m.id, src: m.poster, duration: m.duration } : m))} alt={first.from === "buyer" ? "买家发来的图片" : "客服发出的图片"} onOpen={onOpen} />;
}

function SystemNote({ m }: { m: Extract<Message, { kind: "system" }> }) {
  return (
    <p className="t-micro my-2 text-center">
      {m.text} · {m.time}
      <br />
      <span className="text-muted-foreground">原文 </span>
      <span lang="en">{m.original}</span>
    </p>
  );
}

const STATE_TEXT = { queue: "待认领", mine: "我处理中", ai: "AI 接待中", done: "已结束" };
const stateText = (c: Conv) => (c.state === "team" ? (c.owner ? `${c.owner} 处理中` : "平台后台已有人回复") : STATE_TEXT[c.state]);

/** 不能在这里回复的原因；能回复时没有 */
function blockedReason(c: Conv) {
  if (c.state === "done") return "会话已结束。买家再发消息时会开新的一段。";
  if (c.state === "ai") return "AI 正在接待，点上方「接手」后可以自己回复。";
  if (c.state === "team") return c.owner ? `${c.owner} 正在处理，只有处理人能发送。` : "平台后台有人回复过这个会话，点上方「接手」后在这里继续回复。";
  return c.blocked;
}

const LOADING = (
  <div className="flex flex-col gap-4 p-4">
    <div className="flex items-center gap-3">
      <Bone className="size-9 rounded-lg" />
      <div className="grid gap-1.5">
        <Bone className="h-3.5 w-32" />
        <Bone className="h-3 w-56" />
      </div>
    </div>
    <Bone className="mt-6 h-28 max-w-150 rounded-lg" />
    <Bone className="ml-auto h-24 w-full max-w-150 rounded-lg" />
    <Bone className="h-20 max-w-150 rounded-lg" />
  </div>
);

type PaneProps = { languages: { value: string; label: string }[]; uploads: string[] };

export function ConversationPane({ conv, scene, ...rest }: { conv: Conv | null; scene: Scene } & PaneProps) {
  const view = sceneView(conv || scene !== "normal" ? scene : "empty", { icon: "call_to_action", empty: "没有打开的会话", text: "从左边选一个会话开始回复。", loading: LOADING });
  if (view || !conv) return <section aria-label="会话" className="min-h-0 min-w-0 border-r">{view}</section>;
  return <Conversation key={conv.id} conv={conv} {...rest} />;
}

/** 列表顶边离会话栏顶边多远。不能拿窗口当参照：页面入场时整栏在上浮 */
const topOf = (list: Element) => list.getBoundingClientRect().top - list.closest("section")!.getBoundingClientRect().top;

const atEnd = (el: Element) => el.scrollHeight - el.clientHeight - el.scrollTop < 2;

/** 和聊天软件一样，打开时和来了新消息都停在最新一条。已有的消息从眼前的位置滑到新位置：不管是来了新消息，还是上面的提示条出现、消失，都不突跳。
 *  滑动靠滚，滚不了的那一点才用位移：用位移滑，吸顶的日期和头像会先跳开再滑回来 */
function useFollow(id: string, count: number) {
  const scroller = useRef<HTMLDivElement>(null);
  /** 浮在消息下端的输入区：不能放进滚动区，触控板拉到底时会跟着一起弹 */
  const dock = useRef<HTMLDivElement>(null);
  /** 离该停的位置还有多远 */
  const shift = useMotionValue(0);
  /** 上一次停稳时：消息列表顶边的位置、滚到哪、是不是在最底下 */
  const last = useRef({ id: "", count: 0, top: 0, scroll: 0, end: true });

  /** 输入区多高，消息下面就垫多高；一直占位的滚动条不被它盖住 */
  const fit = useCallback(() => {
    const el = scroller.current!;
    const box = dock.current!;
    el.style.setProperty("--dock", `${box.offsetHeight}px`);
    box.style.right = `${el.offsetWidth - el.clientWidth}px`;
  }, []);

  const paint = useCallback((y: number) => {
    const el = scroller.current!;
    const list = el.firstElementChild as HTMLElement;
    list.style.transform = "";
    // 提示条收起、展开时消息区的高度一直在变，停在最底下的要每帧重新算底在哪
    const rest = last.current.end ? el.scrollHeight - el.clientHeight : last.current.scroll;
    const rolled = Math.min(Math.max(y, 0), rest);
    el.scrollTop = rest - rolled;
    if (y !== rolled) list.style.transform = `translateY(${y - rolled}px)`;
  }, []);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const list = el.firstElementChild!;
    const measure = () => {
      if (!shift.get()) Object.assign(last.current, { top: topOf(list), scroll: el.scrollTop, end: atEnd(el) });
    };
    // 正在滑的时候人自己滚了，就停在眼前，不跟人抢
    const yieldTo = () => {
      if (!shift.get()) return;
      Object.assign(last.current, { scroll: el.scrollTop, end: false });
      shift.jump(0);
      measure();
    };
    // 等这一帧都写完再算：提示条展开、收起时 Motion 会临时改它的高度来量，中途读到的不作数
    const draw = () => {
      paint(shift.get());
      last.current.top = topOf(list) - shift.get();
      measure();
    };
    const off = shift.on("change", () => frame.postRender(draw));
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("wheel", yieldTo, { passive: true });
    el.addEventListener("touchmove", yieldTo, { passive: true });
    // 字体载入、窗口变高矮时位置也会变，这时不会重新渲染
    const resized = new ResizeObserver(() => {
      fit();
      if (last.current.end && !shift.get()) el.scrollTop = el.scrollHeight;
      measure();
    });
    // 输入区打字会变高，一样要停在最底下
    [el, list, dock.current!].forEach((e) => resized.observe(e));
    return () => {
      off();
      cancelFrame(draw);
      shift.stop();
      resized.disconnect();
      el.removeEventListener("scroll", measure);
      el.removeEventListener("wheel", yieldTo);
      el.removeEventListener("touchmove", yieldTo);
    };
  }, [shift, paint, fit]);

  // 每次渲染后都量：提示条出现、消失时消息条数不一定变
  useLayoutEffect(() => {
    const el = scroller.current!;
    const list = el.firstElementChild as HTMLElement;
    const was = last.current;
    const opened = was.id !== id;
    const y = shift.get();
    fit();
    list.style.transform = "";
    const toEnd = opened || count > was.count || was.end;
    if (toEnd) el.scrollTop = el.scrollHeight;
    else if (y) el.scrollTop = was.scroll;
    const top = topOf(list);
    last.current = { id, count, top, scroll: el.scrollTop, end: atEnd(el) };
    if (opened || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return shift.jump(0);
    if (Math.abs(was.top - top) < 1) return paint(y);
    const velocity = shift.getVelocity();
    const { omega } = getSpring();
    shift.jump(Math.min(y + was.top - top, el.clientHeight));
    paint(shift.get());
    // 临界阻尼：滑到位就停，不冲过头
    animate(shift, 0, { type: "spring", stiffness: omega ** 2, damping: 2 * omega, velocity, restDelta: 0.4, restSpeed: 5 });
  });
  return { scroller, dock };
}

/** 提示条加上下留白的高度 */
const PIN = 40;
/** 买家等了多久。浮在消息上面，四周没有底，消息从它后面滚过去；滚动照样落到消息区 */
function WaitNotice({ waited }: { waited: number | null }) {
  const still = useReducedMotion();
  return (
    <LazyMotion features={domAnimation} strict>
      <AnimatePresence initial={false}>
        {waited !== null && (
          <m.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={still ? { duration: 0 } : MOTION.move} className="pointer-events-none absolute inset-x-4 top-2 z-20">
            <Notice role="status" className="*:truncate">
              <span>买家已等 {waitText(waited)}</span>
              <span>接待时限 {LIMIT} 分钟（商户设置）</span>
            </Notice>
          </m.div>
        )}
      </AnimatePresence>
    </LazyMotion>
  );
}

/** 工具条里放图片摞的位置：有图片时让出 60，没有时收成 0，右边的按钮跟着滑过去，不跳。临界阻尼，不冲过头 */
function ImageSlot({ filled, children }: { filled: boolean; children: React.ReactNode }) {
  const still = useReducedMotion();
  const { omega } = getSpring();
  return (
    <LazyMotion features={domAnimation} strict>
      <m.div initial={false} animate={{ width: filled ? 60 : 0 }} transition={still ? { duration: 0 } : { type: "spring", stiffness: omega ** 2, damping: 2 * omega }} className="-ml-1 flex items-center">
        {children}
      </m.div>
    </LazyMotion>
  );
}

function Conversation({ conv, languages, uploads }: { conv: Conv } & PaneProps) {
  const demo = useDemo();
  const { text: draft, images } = draftOf(demo, conv.id);
  const [lang, setLang] = useState(languages.some((l) => l.value === conv.lang) ? conv.lang : languages[0].value);
  const langLabel = languages.find((l) => l.value === lang)?.label;
  const { scroller, dock } = useFollow(conv.id, conv.messages.length);
  const blocked = blockedReason(conv);
  const order = conv.profile.order;
  const shots = conv.messages.filter((m) => m.kind === "image" || m.kind === "video");
  const shot = shots.findIndex((m) => m.id === demo.photo);

  const submit = () => {
    send(conv.id, [...images.map((src) => ({ kind: "image" as const, src })), ...(draft.trim() ? [{ kind: "text" as const, zh: draft.trim(), lang }] : [])]);
    setDraft(conv.id, { text: "", images: [] });
  };
  const sendCard = (title: string, note: string, image: string) => send(conv.id, [{ kind: "card", title, note, image }]);

  return (
    <section aria-label={`与 ${conv.buyer} 的会话`} className="flex min-h-0 min-w-0 flex-col overflow-clip border-r">
      <header className="flex h-17 shrink-0 items-center gap-3 border-b px-4">
        <PersonAvatar name={conv.buyer} size="md" />
        <div className="min-w-0 flex-1">
          <h1 className="t-body flex items-baseline gap-1.5">
            <span className="max-w-full shrink-0 truncate font-medium">{conv.buyer}</span>
            <span className="min-w-0 truncate text-muted-foreground">
              {PLATFORM_LABEL[conv.platform]} · {conv.market}
            </span>
          </h1>
          <p className="mt-0.5 truncate text-xs">
            {PLATFORM_LABEL[conv.platform]} · {conv.shop} · {[stateText(conv), conv.state === "queue" && conv.reason].filter(Boolean).join(" · ")}
          </p>
        </div>
        <ButtonGroup size="m" className="shrink-0">
          {conv.state !== "done" && (
            <>
              <IconButton variant="outline" icon="check_circle" label="标记已解决" onClick={() => resolve(conv.id)} />
              <Menu>
                <MenuTrigger asChild>
                  <IconButton variant="outline" icon="assignment" label="建工单" />
                </MenuTrigger>
                <MenuContent>
                  {TICKET_TYPES.map((type) => (
                    <MenuItem key={type} onSelect={() => createTicket(conv.id, type)}>
                      {type}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
              {conv.state !== "ai" && <IconButton variant="outline" icon="smart_toy" label="交给 AI 接待" onClick={() => giveToAi(conv.id)} />}
              <VDivider />
              {conv.state === "mine" ? (
                <ActionButton tone="outline" onClick={() => unclaim(conv.id)}>
                  取消认领
                </ActionButton>
              ) : (
                <ActionButton icon="room_service" onClick={() => claim(conv.id)}>
                  {conv.state === "queue" ? "认领" : "接手"}
                </ActionButton>
              )}
            </>
          )}
        </ButtonGroup>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <WaitNotice waited={conv.waited} />
        {/* 商品卡从右边飞进来时会伸出右缘，不能出横向滚动条。上留白按整像素变：滚动高度只取整数，小数会让消息来回晃 1px */}
        <div ref={scroller} style={{ "--pin": `${conv.waited === null ? 0 : PIN}px` } as React.CSSProperties} className="scroll-y min-h-0 flex-1 overflow-x-hidden">
          <div role="log" aria-label="消息" className="flex flex-col gap-4 px-4 pt-[calc(0.5rem+var(--pin))] pb-[calc(1.5rem+var(--dock,0px))] transition-[padding-top] duration-(--motion-duration-move) ease-[steps(40)] motion-reduce:transition-none">
            {sectionsOf(conv.messages).map((s) => (
              <section key={s.id} aria-label={s.day} className="flex flex-col gap-4">
                {s.day && <DayLabel>{s.day}</DayLabel>}
                {s.blocks.map((b) =>
                  "items" in b ? (
                    <MessageGroup key={b.id} from={b.from} avatar={<SenderAvatar group={b} conv={conv} />}>
                      {runsOf(b.items).map((run, i, runs) => {
                        const m = Array.isArray(run) ? statusOf(run) : run;
                        return (
                          <Fragment key={Array.isArray(run) ? run[0].id : run.id}>
                            {Array.isArray(run) ? <Shots shots={run} onOpen={openPhoto} /> : <MessageBody m={run} />}
                            <Meta conv={conv.id} m={m} last={i === runs.length - 1} />
                          </Fragment>
                        );
                      })}
                    </MessageGroup>
                  ) : (
                    <SystemNote key={b.id} m={b} />
                  ),
                )}
              </section>
            ))}
          </div>
        </div>

        {/* 浮在消息上面，消息从它后面滚过去 */}
        <div ref={dock} className={cn(FROST, "absolute inset-x-0 bottom-0 z-20 border-t")}>
          {blocked ? (
            <div className="p-4">
              <Notice>{blocked}</Notice>
            </div>
          ) : (
            <>
              <ButtonGroup size="m" tight role="toolbar" aria-label="回复工具" className="h-11 px-2">
                <div className="flex shrink-0 items-center gap-1">
                  <Select value={lang} onValueChange={setLang}>
                    <GhostSelectTrigger aria-label="发送前翻译">
                      <Ms name="emoji_language" />
                      <span>
                        实时译成<SelectValue />
                      </span>
                    </GhostSelectTrigger>
                    <SelectMenu>
                      {languages.map((l) => (
                        <SelectMenuItem key={l.value} value={l.value}>
                          {l.label}
                        </SelectMenuItem>
                      ))}
                    </SelectMenu>
                  </Select>
                  <VDivider />
                  {/* 图片摞高出工具条，所以放在横向滚动区外面；最下面一张离输入框 7 */}
                  <ImageSlot filled={images.length > 0}>
                    <ImageStack images={images} onRemove={(src) => setDraft(conv.id, { images: images.filter((x) => x !== src) })} className="-mt-17 ml-2" />
                  </ImageSlot>
                </div>
                <div data-hscroll="intended" className="scroll-nav flex min-w-0 flex-1 items-center gap-1 self-stretch overflow-x-auto">
                  <IconButton icon="image_arrow_up" label="添加图片或视频" onClick={() => setDraft(conv.id, { images: uploads })} />
                  <VDivider />
                  <Menu>
                    <MenuTrigger asChild>
                      <IconButton icon="delivery_truck_speed" label="发卡片：订单、物流、退货退款" disabled={!order} />
                    </MenuTrigger>
                    <MenuContent side="top">
                      {order &&
                        [
                          ["订单", `${order.total} · ${order.status}`],
                          ["物流", `${order.carrier} · ${order.tracking}`],
                          ["退货退款", `${order.total} · 等待买家寄回`],
                        ].map(([name, note]) => (
                          <MenuItem key={name} onSelect={() => sendCard(`${name} ${order.number}`, note, order.item.image)}>
                            {name}卡
                          </MenuItem>
                        ))}
                    </MenuContent>
                  </Menu>
                  <VDivider />
                  <Menu>
                    <MenuTrigger asChild>
                      <IconButton icon="confirmation_number" label="发优惠券" />
                    </MenuTrigger>
                    <MenuContent side="top">
                      {COUPONS.map((name) => (
                        <MenuItem key={name} onSelect={() => sendCard(`优惠券 ${name}`, "7 天内有效", uploads[7])}>
                          {name}
                        </MenuItem>
                      ))}
                    </MenuContent>
                  </Menu>
                  <VDivider />
                  <Menu>
                    <MenuTrigger asChild>
                      <IconButton icon="bolt_boost" label="快捷回复（也可在输入框输入 / 唤起）" />
                    </MenuTrigger>
                    <MenuContent side="top">
                      {QUICK_REPLIES.map((q) => (
                        <MenuItem key={q.title} onSelect={() => setDraft(conv.id, { text: q.zh })}>
                          {q.title}
                        </MenuItem>
                      ))}
                    </MenuContent>
                  </Menu>
                </div>
                <span className="t-body shrink-0 pl-2 text-muted-foreground tabular-nums" aria-live="polite">
                  {draft.length.toLocaleString("en-US")} / {MAX_LENGTH.toLocaleString("en-US")}
                </span>
                <IconButton icon="send" label="发送" disabled={!draft.trim() && !images.length} onClick={submit} />
              </ButtonGroup>
              <div className="px-2 pb-2">
                <FilledTextarea
                  aria-label="回复内容"
                  value={draft}
                  maxLength={MAX_LENGTH}
                  onChange={(e) => setDraft(conv.id, { text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || !(draft.trim() || images.length)) return;
                    e.preventDefault();
                    submit();
                  }}
                  placeholder={`回复 ${conv.buyer}，可写中文，发送前译成${langLabel}`}
                  className="max-h-60 min-h-33 bg-muted/70"
                />
              </div>
            </>
          )}
        </div>
      </div>

      <ImageViewer title="会话里的图片和视频" module="wb" images={shots.map((m) => (m.kind === "video" ? { poster: m.poster, video: m.src ?? CLIPS.s21 } : m.src))} index={shot < 0 ? null : shot} onIndexChange={(i) => openPhoto(shots[i].id)} onClose={() => openPhoto(null)} />
    </section>
  );
}
