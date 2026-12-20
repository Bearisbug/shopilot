"use client";

import { ArrowDownIcon, BotMessageSquareIcon, CopyIcon, ExternalLinkIcon, GlobeIcon, GraduationCapIcon, ImageIcon, LanguagesIcon, PackageIcon, PlayIcon, ShoppingBagIcon, SmileIcon, TicketPercentIcon, TriangleAlertIcon, TruckIcon, Undo2Icon, VideoIcon } from "lucide-react";
import Image from "next/image";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { BuyerOrder, DraftItem, FaqRecord, FaqRecordItem, MessageItem, ProductCardInfo } from "@/contracts/conversations";
import { STATUS_GROUP_LABEL, type StatusGroup } from "@/contracts/orders";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderItems, Thumb, useClamped } from "@/components/orders/order-items";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { inTz, money, PLATFORM_LABEL } from "@/lib/format";
import { platformNoticeText } from "@/lib/platform-notice";
import { platformStatusText } from "@/lib/ticket-text";
import { dayLabel, linkParts, sameRun } from "@/lib/timeline";
import { cn } from "@/lib/utils";
import { MediaViewer, type ViewerItem } from "./media-viewer";
import { needsTranslation } from "./use-history-translations";
import "./timeline.css";
import { AiTag, Citations, DraftCardLine, latestEvent } from "./wb-shared";

const STATUS_TEXT = { sending: "发送中", sent: "已发送", failed: "发送失败" } as const;
/** 卡片类消息不套聊天气泡：卡片自身就是带边框的块，按发送方左右对齐 */
const CARD_TYPES = new Set<MessageItem["type"]>(["order_card", "product_card", "return_card", "logistics_card", "coupon_card"]);

type Ctx = {
  ordersById: Map<string, BuyerOrder>;
  products: Record<string, ProductCardInfo>;
  platform: "shopee" | "tiktok";
  tz: string;
  /** 点开某条图片或视频消息：在灯箱里从这一项开始看本会话已加载的全部图片与视频 */
  openMedia: (messageId: string, trigger: HTMLElement) => void;
  /** 加载失败（链接过期）的图片、视频、贴纸消息：显示过期提示，不进灯箱 */
  failed: ReadonlySet<string>;
  markFailed: (messageId: string) => void;
  /** 订单、物流、退货退款卡的链接：在平台卖家后台打开这张订单；拼不出链接时为 null */
  orderLink: (orderNo: string) => CardLink | null;
};
type CardLink = { href: string; label: string };
const NEAR_BOTTOM = 80;
/** 离底部超过这么多屏，回到最新消息时直接跳，不平滑滚动 */
const JUMP_SCREENS = 3;
/** 跳到某条消息后描边停留的时长 */
const FLASH_MS = 1600;
/** 计入「回到最新消息」按钮数字的发送方：买家、AI、平台后台（本方同事发的不算） */
const COUNTED = new Set<MessageItem["senderRole"]>(["buyer", "ai", "platform_human", "platform_bot"]);

/**
 * 会话时间线：首屏与本人发送后贴底；用户往上翻时新消息只记在「回到最新消息」按钮的数字上，不抢滚动位置（INT-008）。
 * 贴底时内容变高（图片加载、输入框变高）仍保持贴底；加载更早的消息后保持原来的阅读位置；离顶部不到一屏时自动加载上一页。
 */
export function Timeline({
  conversationId,
  messages,
  onTranslate,
  shadowDrafts,
  ordersById,
  products,
  platform,
  tz,
  hasMore,
  loadingMore,
  loadError,
  onLoadMore,
  onRetry,
  retryingId,
  orderUrl,
  select,
  submitted,
  highlight,
  focus,
}: {
  /** 媒体下载接口按会话与消息取文件 */
  conversationId: string;
  messages: MessageItem[];
  onTranslate?: (ids: string[]) => void;
  shadowDrafts: DraftItem[] | null;
  ordersById: Map<string, BuyerOrder>;
  /** 商品卡片涉及的商品信息，键为平台商品 ID */
  products: Record<string, ProductCardInfo>;
  platform: "shopee" | "tiktok";
  tz: string;
  hasMore: boolean;
  loadingMore: boolean;
  /** 上一次加载更早的消息失败：顶部给重试，不再自动加载 */
  loadError: boolean;
  onLoadMore: () => void;
  onRetry: (messageId: string) => void;
  retryingId: string | null;
  /** 按平台订单号生成卖家后台的订单链接 */
  orderUrl: (orderNo: string) => string | null;
  /** 提交学习的选择模式：每条消息左侧出复选框；选满后没选的不能再选 */
  select?: { picked: ReadonlySet<string>; toggle: (messageId: string) => void; full: boolean };
  /** 已提交过学习的消息 → 最近一次提交的进度或结论：消息下方标「已提交学习 · 待审核」这样一行 */
  submitted?: ReadonlyMap<string, string>;
  /** 会话内搜索的关键词：正文、译文、原文里命中的字标底色 */
  highlight?: string;
  /** 跳到这条消息：滚到对话区中部并描边闪一下；seq 变了就再跳一次 */
  focus?: { id: string; seq: number } | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const lastId = messages[messages.length - 1]?.id;
  const firstId = messages[0]?.id;
  const lastOwn = messages[messages.length - 1]?.direction === "out" && messages[messages.length - 1]?.senderRole === "agent";
  const [atBottom, setAtBottom] = useState(true);
  const [seenLastId, setSeenLastId] = useState(lastId);
  // 用户没有主动往上翻（ResizeObserver 回调里读，用 ref 免得拿到旧值）
  const stick = useRef(true);
  // 点「查看更早的消息」时记下离底部的距离，更早的消息插到上面后按它还原
  const fromBottom = useRef<number | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const jumpOp = useRef(0);

  // 仅在消息停留在视口时合批补译。搜索跳转和快速滚动扫过的消息不提交。
  const candidates = onTranslate ? messages.filter(needsTranslation).map((m) => m.id).join(",") : "";
  useEffect(() => {
    const root = ref.current;
    if (!root || !onTranslate || !candidates) return;
    const ids = new Set(candidates.split(","));
    const visible = new Set<string>();
    let timer: number | undefined;
    let disposed = false;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!disposed && !document.hidden && visible.size) {
        timer = window.setTimeout(() => {
          if (!document.hidden) onTranslate([...visible]);
        }, 500);
      }
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.mid!;
        if (e.isIntersecting && e.intersectionRatio >= 0.001) visible.add(id);
        else visible.delete(id);
      }
      schedule();
    }, { root, threshold: 0.001 });
    for (const el of root.querySelectorAll<HTMLElement>("[data-mid]")) {
      if (ids.has(el.dataset.mid!)) io.observe(el);
    }
    root.addEventListener("scroll", schedule, { passive: true });
    document.addEventListener("visibilitychange", schedule);
    return () => {
      disposed = true;
      io.disconnect();
      window.clearTimeout(timer);
      root.removeEventListener("scroll", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [candidates, onTranslate]);

  // 新的最后一条：贴底时跟到底；是本人刚发的也跟到底。只在最后一条换了的那次跟：
  // 最后一条是本人发的之后用户往上翻，atBottom 变化不能再把阅读位置拉回底部
  const followedId = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || followedId.current === lastId) return;
    followedId.current = lastId;
    if (atBottom || lastOwn) el.scrollTop = el.scrollHeight;
  }, [lastId, atBottom, lastOwn]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || fromBottom.current === null) return;
    el.scrollTop = el.scrollHeight - fromBottom.current;
    fromBottom.current = null;
  }, [firstId]);

  useEffect(() => {
    const el = ref.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    stick.current = bottom;
    if (bottom !== atBottom) setAtBottom(bottom);
    if (bottom && seenLastId !== lastId) setSeenLastId(lastId);
  };
  const seenAt = messages.findIndex((m) => m.id === seenLastId);
  const unseen = atBottom ? 0 : messages.slice(seenAt + 1).filter((m) => COUNTED.has(m.senderRole)).length;
  // 未读分隔线画在第一条计入数字的新消息上方，回到底部后随数字一起消失
  const unreadAt = unseen > 0 ? messages.findIndex((m, i) => i > seenAt && COUNTED.has(m.senderRole)) : -1;
  const toLatest = () => {
    const el = ref.current;
    if (!el) return;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_SCREENS * el.clientHeight;
    const smooth = !far && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };
  const loadMore = () => {
    const el = ref.current;
    if (el) fromBottom.current = el.scrollHeight - el.scrollTop;
    onLoadMore();
  };

  // 离顶部不到一屏时自动加载上一页；加载完仍在这个范围（历史不满一屏）就接着加载。失败后只靠「重试」
  const autoLoad = hasMore && !loadingMore && !loadError;
  useEffect(() => {
    const root = ref.current;
    const target = moreRef.current;
    if (!autoLoad || !root || !target) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), { root, rootMargin: "100% 0px 0px 0px" });
    io.observe(target);
    return () => io.disconnect();
    // loadMore 每次渲染都是新函数，只在能否自动加载、最早一条变了时重挂
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad, firstId]);

  // 跳到某条消息：等平滑滚动停下再描边；连跳时只描最后一次的目标（RESP-058）
  useEffect(() => {
    if (!focus) return;
    const el = contentRef.current?.querySelector<HTMLElement>(`[data-mid="${focus.id}"]`);
    if (!el) return;
    const op = ++jumpOp.current;
    stick.current = false;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const scrolled: unknown = el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    void Promise.resolve(scrolled).then(() => op === jumpOp.current && setFlash(focus.id));
  }, [focus]);
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [flash]);

  // 搜索命中标色用 CSS 自定义高亮，不往消息里包元素（INT-114）；浏览器不支持时不标
  const messageCount = messages.length;
  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof CSS === "undefined" || !("highlights" in CSS)) return;
    CSS.highlights.clear();
    const needle = highlight?.trim().toLowerCase();
    if (!needle) return;
    const ranges: Range[] = [];
    for (const box of content.querySelectorAll("[data-search-text]")) {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const lower = text.toLowerCase();
        // 大小写转换改变长度的文字（少数语言）对不上下标，跳过
        if (lower.length !== text.length) continue;
        for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
          const r = new Range();
          r.setStart(node, at);
          r.setEnd(node, at + needle.length);
          ranges.push(r);
        }
      }
    }
    if (ranges.length) CSS.highlights.set("wb-search", new Highlight(...ranges));
    return () => CSS.highlights.clear();
  }, [highlight, messageCount, firstId, lastId]);

  const shadowByTrigger = new Map<string, DraftItem[]>();
  for (const d of shadowDrafts ?? []) {
    if (!d.triggerMessageId) continue;
    shadowByTrigger.set(d.triggerMessageId, [...(shadowByTrigger.get(d.triggerMessageId) ?? []), d]);
  }

  const now = new Date();
  const days = messages.map((m) => inTz(m.sentAt, tz, "yyyy-MM-dd"));
  // 连续消息成组：问答记录卡、带影子回复或学习标记的消息把组断开
  const solo = (m: MessageItem) => faqRecord(m) !== null;
  const breaksAfter = (m: MessageItem) => solo(m) || shadowByTrigger.has(m.id) || Boolean(submitted?.has(m.id));
  const joined = messages.map((m, i) => i > 0 && days[i] === days[i - 1] && !breaksAfter(messages[i - 1]) && !solo(m) && sameRun(messages[i - 1], m, tz));
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const markFailed = (messageId: string) => setFailed((s) => (s.has(messageId) ? s : new Set(s).add(messageId)));
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; index: number; trigger: HTMLElement; open: boolean } | null>(null);
  // 点开时按时间顺序取本会话已加载、没有加载失败的图片与视频
  const openMedia = (messageId: string, trigger: HTMLElement) => {
    const items = messages.flatMap((m): ViewerItem[] => {
      const p = m.payload;
      const url = typeof p.url === "string" ? p.url : null;
      if (!url || failed.has(m.id) || (m.type !== "image" && m.type !== "video")) return [];
      const who = m.direction === "in" ? "买家" : m.senderRole === "ai" ? "AI" : (m.senderName ?? "我方");
      const base = { id: m.id, src: url, caption: `${who} · ${inTz(m.sentAt, tz, "MM-dd HH:mm")}`, downloadUrl: `/api/v1/conversations/${conversationId}/messages/${m.id}/media` };
      if (m.type === "image") return [{ ...base, kind: "image" }];
      return [{ ...base, kind: "video", poster: typeof p.cover === "string" ? p.cover : undefined, width: Number(p.width) || undefined, height: Number(p.height) || undefined }];
    });
    const index = items.findIndex((i) => i.id === messageId);
    if (index >= 0) setViewer({ items, index, trigger, open: true });
  };
  const orderLink = (orderNo: string) => {
    const href = orderUrl(orderNo);
    return href ? { href, label: `在 ${PLATFORM_LABEL[platform]} 卖家中心打开订单 ${orderNo}` } : null;
  };
  const ctx: Ctx = { ordersById, products, platform, tz, openMedia, failed, markFailed, orderLink };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* 滚动位置由上面的逻辑自己还原，关掉浏览器的滚动锚定免得两边一起调；长串在气泡里折行，overflow-x 只是兜底 */}
      <div ref={ref} onScroll={onScroll} className="scroll-y min-h-0 flex-1 overflow-x-hidden [overflow-anchor:none]">
        <div ref={contentRef} className="@container/tl" aria-live="polite" aria-relevant="additions">
          {/* 消息列左右各留 16px，宽屏上限 64rem 并居中，与草稿卡、输入框同一左右边（PANE_MEASURE） */}
          <div className="mx-auto flex w-full max-w-5xl flex-col px-4 py-5">
            {hasMore && (
              <div ref={moreRef} className="flex flex-col items-center gap-1.5">
                {loadError && !loadingMore ? (
                  <>
                    <p className="text-xs text-muted-foreground">更早的消息没加载出来</p>
                    <Button variant="outline" size="xs" onClick={loadMore}>
                      重试
                    </Button>
                  </>
                ) : (
                  <Button variant="ghost" size="xs" disabled={loadingMore} onClick={loadMore}>
                    {loadingMore ? "加载中…" : "查看更早的消息"}
                  </Button>
                )}
              </div>
            )}
            {messages.map((m, i) => {
              const sep = i === 0 || days[i] !== days[i - 1];
              const groupEnd = i === messages.length - 1 || !joined[i + 1];
              const row = <MessageRow m={m} ctx={ctx} onRetry={onRetry} retrying={retryingId === m.id} groupEnd={groupEnd} />;
              return (
                // 组内相邻两条间距 2px，组与组之间 12px
                <div key={m.id} className={cn("flex flex-col gap-3", joined[i] && i !== unreadAt ? "mt-0.5" : "mt-3 first:mt-0")}>
                  {sep && (
                    <p className="my-1 flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
                      <span aria-hidden className="h-(--semantic-layout-hairline) flex-1 bg-foreground/8" />
                      {dayLabel(m.sentAt, tz, now)}
                      <span aria-hidden className="h-(--semantic-layout-hairline) flex-1 bg-foreground/8" />
                    </p>
                  )}
                  {i === unreadAt && <UnreadDivider count={unseen} />}
                  <div data-mid={m.id} className={cn("rounded-xl", flash === m.id && "outline-2 outline-offset-4 outline-(--semantic-color-text-link)")}>
                    {select ? (
                      <div className="flex items-start gap-2">
                        <Checkbox
                          // 与消息首行文字的中线对齐：气泡和卡片首行中线在 23px 上下，居中的系统提示在 10px
                          className={m.senderRole === "system" && !solo(m) ? "mt-0.5" : "mt-3.5"}
                          checked={select.picked.has(m.id)}
                          disabled={!select.picked.has(m.id) && select.full}
                          onCheckedChange={() => select.toggle(m.id)}
                          aria-label={`选择消息：${m.direction === "in" ? "买家" : m.senderRole === "ai" ? "AI" : m.senderRole === "system" ? "系统" : (m.senderName ?? "我方")} ${inTz(m.sentAt, tz, "HH:mm")}${m.text ? `「${[...m.text].slice(0, 20).join("")}」` : ""}`}
                        />
                        <div className="flex min-w-0 flex-1 flex-col">
                          {row}
                          {submitted?.has(m.id) && <LearnedMark m={m} progress={submitted.get(m.id)!} />}
                        </div>
                      </div>
                    ) : (
                      <div className="flex min-w-0 flex-col">
                        {row}
                        {submitted?.has(m.id) && <LearnedMark m={m} progress={submitted.get(m.id)!} />}
                      </div>
                    )}
                  </div>
                  {(shadowByTrigger.get(m.id) ?? []).map((d) => (
                    <ShadowDraft key={d.id} d={d} tz={tz} />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {!atBottom && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="outline"
              className="absolute right-4 bottom-3 rounded-full bg-card shadow-float animate-in fade-in zoom-in-90 motion-reduce:zoom-in-100"
              aria-label={unseen ? `回到最新消息，有 ${unseen} 条新消息` : "回到最新消息"}
              onClick={toLatest}
            >
              <ArrowDownIcon />
              {unseen > 0 && (
                <span aria-hidden className="absolute -top-1.5 -right-1.5 min-w-5 rounded-(--semantic-radius-pill) bg-primary px-1 text-xs leading-5 text-primary-foreground tabular-nums">
                  {unseen > 99 ? "99+" : unseen}
                </span>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>回到最新消息</TooltipContent>
        </Tooltip>
      )}
      {viewer && (
        <MediaViewer
          open={viewer.open}
          items={viewer.items}
          index={viewer.index}
          trigger={viewer.trigger}
          onClose={() => setViewer((v) => v && { ...v, open: false })}
          onExited={() => setViewer(null)}
          onVideoError={markFailed}
        />
      )}
    </div>
  );
}

/** 往上翻时新到的消息从这里开始：两侧细线、中间写条数；数字已由「回到最新消息」按钮播报，读屏不重复 */
function UnreadDivider({ count }: { count: number }) {
  return (
    <div aria-hidden className="my-1 flex items-center gap-3 text-xs font-medium text-(--console-text-blue) tabular-nums">
      <span className="h-px flex-1 bg-(--semantic-color-dashboard-blue-strong)" />
      {count > 99 ? "99+" : count} 条新消息
      <span className="h-px flex-1 bg-(--semantic-color-dashboard-blue-strong)" />
    </div>
  );
}

/** 被提交过学习的消息：跟在消息下方、与消息同侧，后接学习任务的进度或结论 */
function LearnedMark({ m, progress }: { m: MessageItem; progress: string }) {
  return (
    <span className={cn("mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground", m.senderRole === "system" ? "self-center" : m.direction === "out" ? "self-end" : "self-start")}>
      <GraduationCapIcon className="size-3.5" aria-hidden />
      已提交学习 · {progress}
    </span>
  );
}

/** groupEnd：是连续消息组里的最后一条；只有它写发送人与时间，发送中、发送失败的消息自己也写 */
function MessageRow({ m, ctx, onRetry, retrying, groupEnd }: { m: MessageItem; ctx: Ctx; onRetry: (id: string) => void; retrying: boolean; groupEnd: boolean }) {
  const time = inTz(m.sentAt, ctx.tz, "HH:mm");
  const faq = faqRecord(m);
  if (faq) {
    return (
      <div className="flex max-w-full min-w-0 flex-col items-start @md/tl:max-w-[85%]">
        <FaqRecordCard record={faq} tz={ctx.tz} />
        <span className="mt-1 px-1 text-xs text-muted-foreground tabular-nums">{time}</span>
      </div>
    );
  }
  if (m.senderRole === "system") {
    // 平台英文系统提示按对照表显示中文，点开看平台原文；表外的照原文显示
    const zh = platformNoticeText(m.text);
    if (zh) {
      return (
        // 两行同用辅助文字色（对底色 4.5:1 以上），轻重靠字重分：中文说明加粗，时间与平台原文用常规字重
        <div className="flex flex-col items-center gap-0.5 self-center px-6 text-center text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          <p className="font-medium">
            {zh} · <span className="font-normal tabular-nums">{time}</span>
          </p>
          <p lang="en">
            <span className="mr-1 font-medium">原文</span>
            {m.text}
          </p>
        </div>
      );
    }
    return (
      <p className="self-center px-6 text-center text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
        {m.text || "平台通知"} · <span className="tabular-nums">{time}</span>
      </p>
    );
  }
  const ours = m.direction === "out";
  // 卡片与图片、视频、贴纸不套聊天气泡；带文字的图片（Shopee image_with_text）把文字作为普通文字消息放在图片下方
  const bare = CARD_TYPES.has(m.type) || m.type === "image" || m.type === "video" || (m.type === "sticker" && typeof m.payload.url === "string");
  const caption = m.type === "image" && m.text ? m.text : null;
  return (
    // 卡片消息在窄对话栏里占满宽度，栏宽超过 28rem 再和普通消息一样留出 15%；文字气泡再宽也不超过 42rem，一行不至于太长
    <div className={cn("flex min-w-0 flex-col", CARD_TYPES.has(m.type) ? "max-w-full @md/tl:max-w-[85%]" : "max-w-[min(85%,42rem)]", ours ? "items-end self-end" : "items-start")}>
      {bare ? (
        <Content m={m} ctx={ctx} />
      ) : (
        <Bubble m={m} joinedBelow={!groupEnd && !caption}>
          <Content m={m} ctx={ctx} />
        </Bubble>
      )}
      {caption && (
        <Bubble m={m} className="mt-0.5" joinedBelow={!groupEnd}>
          <span data-search-text className="whitespace-pre-wrap">
            <Linked text={caption} />
          </span>
        </Bubble>
      )}
      {(groupEnd || (ours && m.sendStatus !== null && m.sendStatus !== "sent")) && (
        // 发送人加粗、时间和状态用常规字重；名字太长时在这一行里折行，时间和状态不被挤出去
        <span className={cn("mt-1 flex max-w-full flex-wrap items-center gap-x-1.5 px-1 text-xs text-muted-foreground", ours && "justify-end")}>
          {m.senderRole === "ai" && <AiTag />}
          {ours && m.senderName && m.senderRole !== "ai" && <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{m.senderName}</span>}
          <span className="shrink-0 tabular-nums">{time}</span>
          {ours && m.sendStatus && (
            <span className={cn("shrink-0 whitespace-nowrap", m.sendStatus === "failed" && "font-medium text-destructive")}>
              · {STATUS_TEXT[m.sendStatus]}
            </span>
          )}
        </span>
      )}
      {m.sendStatus === "failed" && (
        <span className="mt-1 flex max-w-full items-start gap-1.5 text-xs text-destructive">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{m.sendError ?? "平台没有返回成功"}</span>
          <Button variant="outline" size="xs" disabled={retrying} onClick={() => onRetry(m.id)}>
            {retrying ? "重试中…" : "重试"}
          </Button>
        </span>
      )}
    </div>
  );
}

/**
 * 聊天气泡：对方在左，面板底色加细描边；我方在右，浅蓝底配同色细边。发送方一侧的上角收小，下面还接着同组消息时（joinedBelow）这一侧的下角也收小。
 * 双语消息正文在上，细线下面是中文。原文用主色，译文和来源小签退一档：买家消息的正文是原文、中文是译文（标来源）；
 * 我方消息带「原文」时，正文是发出去的译文，中文是发送前写的原文
 */
function Bubble({ m, className, joinedBelow, children }: { m: MessageItem; className?: string; joinedBelow?: boolean; children: React.ReactNode }) {
  const ours = m.direction === "out";
  return (
    <div
      className={cn(
        "max-w-full min-w-0 rounded-xl border px-3.5 py-2.5 text-sm leading-6 text-foreground [overflow-wrap:anywhere]",
        ours ? "rounded-tr-sm border-(--semantic-color-dashboard-blue-strong) bg-(--semantic-color-dashboard-blue-soft)" : "rounded-tl-sm border-foreground/8 bg-card shadow-field",
        joinedBelow && (ours ? "rounded-br-sm" : "rounded-bl-sm"),
        className,
      )}
    >
      {m.originalText ? <div className="text-muted-foreground">{children}</div> : children}
      {m.translation && (
        <ZhLine icon={LanguagesIcon} label={`译 · ${m.translationSource === "platform" ? "Shopee" : "Shopilot"}`} weak>
          {m.translation}
        </ZhLine>
      )}
      {m.originalText && (
        <ZhLine icon={GlobeIcon} label="原文">
          {m.originalText}
        </ZhLine>
      )}
    </div>
  );
}

/** 双语气泡细线下的中文：来源小签浮在首行右端，正文和上面的句子左缘对齐；weak 时整行退一档 */
function ZhLine({ icon, label, weak, children }: { icon: React.ComponentType<{ className?: string }>; label: string; weak?: boolean; children: string }) {
  return (
    <p lang="zh-CN" className={cn("mt-2 flow-root border-t border-foreground/8 pt-2 leading-6 whitespace-pre-wrap", weak && "text-muted-foreground")}>
      <SourceTag icon={icon} className="float-end ms-3 h-6">
        {label}
      </SourceTag>
      <span data-search-text>{children}</span>
    </p>
  );
}

/** 译文、原文的来源小签：不铺底的小字，图标只作装饰；读屏和文档顺序里它仍在正文前面 */
function SourceTag({ icon: Icon, className, children }: { icon: React.ComponentType<{ className?: string }>; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground", className)}>
      <Icon className="size-3 shrink-0 text-(--semantic-color-text-secondary)" aria-hidden="true" />
      {children}
    </span>
  );
}

/** 文字里的 http(s) 网址可点，新标签打开 */
function Linked({ text }: { text: string }) {
  return linkParts(text).map((p, i) => (
    <Fragment key={i}>
      {p.href ? (
        <a href={p.href} target="_blank" rel="noopener noreferrer" className="focus-ring rounded-sm text-(--semantic-color-text-link) underline decoration-1 underline-offset-2">
          {p.text}
        </a>
      ) : (
        p.text
      )}
    </Fragment>
  ));
}

// 卡片宽度随对话栏自适应：首选 30rem，放不下时占满消息列（消息列宽度见 MessageRow）
const CARD_CLASS = "flex w-120 max-w-full items-center gap-3 rounded-xl border border-foreground/8 bg-card px-3.5 py-3 text-left shadow-field";
// 卡面保持面板底色，只有标题前的图标块带浅彩底和同色图标：订单青绿、物流蓝、退货退款橙、优惠券琥珀
const CARD_TONE = {
  order: "bg-(--semantic-color-dashboard-teal-soft) text-(--semantic-color-dashboard-teal-text)",
  logistics: "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)",
  refund: "bg-(--semantic-color-dashboard-orange-soft) text-(--semantic-color-dashboard-orange-text)",
  coupon: "bg-(--semantic-color-dashboard-amber-soft) text-(--semantic-color-dashboard-amber-text)",
  plain: "bg-muted text-muted-foreground",
} as const;
type CardTone = keyof typeof CARD_TONE;

/** 卡片标题前的图标块。md = 32px（单行卡），sm = 24px（带明细的卡的标题行） */
function CardIcon({ icon: Icon, tone, size = "sm" }: { icon: React.ComponentType<{ className?: string }>; tone: CardTone; size?: "sm" | "md" }) {
  return (
    <span className={cn("grid shrink-0 place-items-center", size === "md" ? "size-8 rounded-md" : "size-6 rounded-sm", CARD_TONE[tone])}>
      <Icon className={size === "md" ? "size-4" : "size-3.5"} />
    </span>
  );
}

/** 卡片消息：标题一行，下面每个非空的 sub 各占一行；带 link 时整张卡片在新标签页打开链接 */
function CardBox({ icon, tone = "plain", title, sub = [], link = null }: { icon: React.ComponentType<{ className?: string }>; tone?: CardTone; title: string; sub?: Array<string | null | undefined>; link?: CardLink | null }) {
  const body = (
    <>
      <CardIcon icon={icon} tone={tone} size="md" />
      <span className="min-w-0 flex-1 text-xs leading-5 [overflow-wrap:anywhere]">
        <span className="block text-sm leading-5 font-medium tabular-nums">{title}</span>
        {sub.filter(Boolean).map((line, i) => (
          <span key={i} className="block text-muted-foreground">
            {line}
          </span>
        ))}
      </span>
      {link && <ExternalLinkIcon className="size-4 shrink-0 text-(--semantic-color-text-secondary)" aria-hidden="true" />}
    </>
  );
  if (!link) return <div className={CARD_CLASS}>{body}</div>;
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer" aria-label={link.label} className={cn(CARD_CLASS, "state-layer focus-ring")}>
      {body}
    </a>
  );
}

function priceText(p: ProductCardInfo | undefined): string | null {
  if (!p?.priceMin) return null;
  const fmt = (v: string) => (p.currency ? money(v, p.currency) : v);
  return p.priceMax && p.priceMax !== p.priceMin ? `${fmt(p.priceMin)} – ${fmt(p.priceMax)}` : fmt(p.priceMin);
}

/** 商品卡片：缩略图、标题（最多两行）、现价；整张卡片在新标签页打开平台商品页。获取中显示同尺寸骨架；取不到时用图标占位、标题写商品 ID */
function ProductCard({ productId, info, fallbackName, platform }: { productId: string; info: ProductCardInfo | undefined; fallbackName?: string; platform: "shopee" | "tiktok" }) {
  if (info?.state === "loading") return <ProductCardSkeleton productId={productId} />;
  return <ProductCardBody productId={productId} info={info} fallbackName={fallbackName} platform={platform} />;
}

function ProductCardSkeleton({ productId }: { productId: string }) {
  const block = "bg-muted motion-reduce:animate-none";
  return (
    <div className={CARD_CLASS} role="status" aria-label={`商品 ${productId} 信息获取中`}>
      <Skeleton className={cn("size-14 shrink-0", block)} />
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className={cn("h-4 w-4/5", block)} />
        <Skeleton className={cn("h-3 w-1/3", block)} />
      </span>
    </div>
  );
}

function ProductCardBody({ productId, info, fallbackName, platform }: { productId: string; info: ProductCardInfo | undefined; fallbackName?: string; platform: "shopee" | "tiktok" }) {
  const title = info?.name || fallbackName || `商品 ${productId}`;
  const price = priceText(info);
  const { ref: titleRef, clamped } = useClamped<HTMLSpanElement>(title);
  const [tipOpen, setTipOpen] = useState(false);
  const body = (
    <>
      <Thumb key={info?.imageUrl ?? ""} src={info?.imageUrl} icon={ShoppingBagIcon} />
      <span className="min-w-0 flex-1">
        <span ref={titleRef} className="line-clamp-2 text-sm leading-snug font-medium [overflow-wrap:anywhere]">
          {title}
        </span>
        <span className={cn("mt-1 block truncate text-xs tabular-nums", price ? "font-medium text-foreground" : "text-muted-foreground")}>{price ?? "商品卡片"}</span>
      </span>
      {info?.url && <ExternalLinkIcon className="size-4 shrink-0 text-(--semantic-color-text-secondary)" aria-hidden="true" />}
    </>
  );
  if (!info?.url) return <div className={CARD_CLASS}>{body}</div>;
  // 标题被截到两行时，悬停或键盘聚焦卡片弹出全名；读屏从 aria-label 读到全名
  return (
    <Tooltip open={clamped && tipOpen} onOpenChange={setTipOpen}>
      <TooltipTrigger asChild>
        <a href={info.url} target="_blank" rel="noopener noreferrer" aria-label={`在 ${PLATFORM_LABEL[platform]} 打开商品：${title}${price ? `，${price}` : ""}`} className={cn(CARD_CLASS, "state-layer focus-ring")}>
          {body}
        </a>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 [overflow-wrap:anywhere]">{title}</TooltipContent>
    </Tooltip>
  );
}

/** 订单、物流、退货退款卡：标题一行，订单商品明细，底部补充信息；整张卡片在新标签页打开卖家后台的订单页。订单镜像里没有这单时退回只有标题的卡片 */
const STACK_CLASS = "flex w-120 max-w-full flex-col gap-2.5 rounded-xl border border-foreground/8 bg-card px-3.5 py-3 text-left shadow-field";
// 标题比明细高一档：14px 加粗，前面是图标块
const STACK_HEAD = "flex items-center gap-2 text-sm leading-5 font-medium tabular-nums";

/**
 * 卡片里有「还有 N 件」按钮与可聚焦的商品名，整张卡片不能套成一个链接：键盘与读屏经标题行的链接打开，
 * 卡片其余位置的点击转给这个链接；点到卡片里的按钮由按钮自己处理，拖选文字不算点击。
 */
function StackCard({ icon, tone, title, link, children }: { icon: React.ComponentType<{ className?: string }>; tone: CardTone; title: string; link: CardLink | null; children: React.ReactNode }) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const head = (
    <>
      <CardIcon icon={icon} tone={tone} />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{title}</span>
      {link && <ExternalLinkIcon className="size-4 shrink-0 text-(--semantic-color-text-secondary)" aria-hidden="true" />}
    </>
  );
  if (!link)
    return (
      <div className={STACK_CLASS}>
        <p className={STACK_HEAD}>{head}</p>
        {children}
      </div>
    );
  return (
    <div
      className={cn(STACK_CLASS, "state-layer cursor-pointer")}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a, button") || window.getSelection()?.toString()) return;
        linkRef.current?.click();
      }}
    >
      <a ref={linkRef} href={link.href} target="_blank" rel="noopener noreferrer" aria-label={link.label} className={cn(STACK_HEAD, "focus-ring rounded-sm")}>
        {head}
      </a>
      {children}
    </div>
  );
}

/** 底部补充信息：每个非空行一行，与商品明细之间用细线隔开 */
function CardFoot({ lines, title }: { lines: Array<string | null | undefined>; title?: string }) {
  const shown = lines.filter(Boolean);
  if (!shown.length) return null;
  return (
    <span title={title} className="border-t border-foreground/8 pt-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
      {shown.map((line, i) => (
        <span key={i} className="block tabular-nums">
          {line}
        </span>
      ))}
    </span>
  );
}

function OrderCard({ orderId, order, link, platform }: { orderId: string; order: BuyerOrder | undefined; link: CardLink | null; platform: Ctx["platform"] }) {
  if (!order) return <CardBox icon={PackageIcon} tone="order" title={`订单 ${orderId}`} link={link} />;
  const group = STATUS_GROUP_LABEL[order.statusGroup as StatusGroup];
  const status = platformStatusText(platform, order.status);
  const label = group && status && status !== group ? `${group} · ${status}` : group ?? status;
  return (
    <StackCard icon={PackageIcon} tone="order" title={`订单 ${orderId}`} link={link}>
      <OrderItems items={order.items} currency={order.currency} />
      {/* 状态在左、合计在右；放不下时合计整段换到下一行，金额不截断。合计是这张卡要读的数，比状态高一档 */}
      <span title={order.status} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t border-foreground/8 pt-2 text-xs leading-5 [overflow-wrap:anywhere]">
        <span className="min-w-0 text-muted-foreground">当前：{label}</span>
        <span className="text-sm leading-5 font-semibold whitespace-nowrap tabular-nums">合计 {money(order.total, order.currency)}</span>
      </span>
    </StackCard>
  );
}

/** 物流卡底部：承运商与运单号一行，按时间取最新的一条轨迹一行 */
function trackingLines(o: BuyerOrder | undefined, tz: string): string[] {
  const t = o?.tracking;
  if (!t) return [];
  const latest = latestEvent(t.events);
  return [[t.carrier, t.trackingNo ? `运单号 ${t.trackingNo}` : null].filter(Boolean).join(" · "), latest ? `${latest.text} · ${inTz(latest.at, tz, "MM-dd HH:mm")}` : "还没有物流轨迹"];
}

function LogisticsCard({ orderId, order, tz, link }: { orderId: string; order: BuyerOrder | undefined; tz: string; link: CardLink | null }) {
  const title = `物流 · 订单 ${orderId}`;
  if (!order) return <CardBox icon={TruckIcon} tone="logistics" title={title} link={link} />;
  return (
    <StackCard icon={TruckIcon} tone="logistics" title={title} link={link}>
      <OrderItems items={order.items} currency={order.currency} />
      <CardFoot lines={trackingLines(order, tz)} />
    </StackCard>
  );
}

/** 退货退款卡：退货单带 sku 时把对应那件标出来 */
function ReturnCard({ orderId, order, skuId, link }: { orderId: string; order: BuyerOrder | undefined; skuId: string | null; link: CardLink | null }) {
  const title = `退货退款 · 订单 ${orderId}`;
  if (!order) return <CardBox icon={Undo2Icon} tone="refund" title={title} link={link} />;
  return (
    <StackCard icon={Undo2Icon} tone="refund" title={title} link={link}>
      <OrderItems items={order.items} currency={order.currency} highlightSkuId={skuId} />
    </StackCard>
  );
}

/** 常见问题记录（Shopee bundle_message）；不是这类消息返回 null。本功能上线前入库的没有 bundle 字段，按拉取中处理 */
function faqRecord(m: MessageItem): FaqRecord | null {
  if (m.senderRole !== "system" || m.payload.platformType !== "bundle_message") return null;
  const b = m.payload.bundle as FaqRecord | undefined;
  return b && Array.isArray(b.ids) ? b : { ids: [], status: "pending" };
}

/** 收起时显示最后几条 */
const FAQ_PREVIEW = 2;
const FAQ_ROLE = { buyer: "买家", bot: "AI 助手" } as const;

function faqItemText(x: FaqRecordItem): string {
  if (x.kind === "product_rcmd") return `推荐了 ${x.count ?? 0} 个商品`;
  if (x.kind === "image") return "[图片]";
  return x.text ?? "[其他消息]";
}

/**
 * 常见问题记录：买家转人工前和 Shopee 商店 AI 助手的对话。收起时显示最后 2 条，展开看全部；
 * 译文标注来源，补译前保留平台译文。拉取中显示骨架；取不到时提示到卖家中心查看。
 */
function FaqRecordCard({ record, tz }: { record: FaqRecord; tz: string }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const items = record.status === "ok" ? (record.items ?? []) : [];
  const count = items.length || record.ids.length;
  const shown = open ? items : items.slice(-FAQ_PREVIEW);
  return (
    <div className={STACK_CLASS}>
      <p className={STACK_HEAD}>
        <CardIcon icon={BotMessageSquareIcon} tone="plain" />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          常见问题记录<span className="text-xs font-normal text-muted-foreground"> · Shopee 商店 AI 助手</span>
        </span>
        {count > 0 && <span className="shrink-0 text-xs font-normal text-muted-foreground">{count} 条</span>}
      </p>
      {record.status === "pending" ? (
        <div role="status" aria-label="正在从 Shopee 拉取常见问题记录" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-3/4 bg-muted motion-reduce:animate-none" />
          <Skeleton className="h-4 w-1/2 bg-muted motion-reduce:animate-none" />
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">没有取到记录内容，请到 Shopee 卖家中心查看</p>
      ) : (
        <>
          <ol id={listId} className="flex flex-col divide-y divide-foreground/8">
            {shown.map((x) => (
              <li key={x.id} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
                <span className="text-xs text-muted-foreground">
                  <span className="font-medium">{FAQ_ROLE[x.role]}</span> · <span className="tabular-nums">{inTz(x.sentAt, tz, "HH:mm")}</span>
                </span>
                <span className={cn("text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]", x.kind !== "text" && "text-muted-foreground")}>{faqItemText(x)}</span>
                {x.translation && (
                  <span className="flow-root text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                    <SourceTag icon={LanguagesIcon} className="float-end ms-3 h-5">
                      译 · {x.translationSource === "shopilot" ? "Shopilot" : "Shopee"}
                    </SourceTag>
                    {x.translation}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {/* -ml-2 抵消 ghost 按钮的左内边距（px-2），按钮文字与上面消息文字左缘对齐 */}
          {items.length > FAQ_PREVIEW && (
            <Button variant="ghost" size="xs" className="-ml-2 self-start" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
              {open ? "收起" : `展开全部 ${items.length} 条`}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

// 缩略图最大 240 × 256（max-w-60、max-h-64）；贴纸最大 120 × 120
const THUMB_W = 240;
const THUMB_H = 256;
const STICKER_MAX = 120;
const EXPIRED_HINT = "加载不出来，链接可能已过期，请到平台后台查看";

/** 按 payload 的宽高等比缩进上限：先占好位置，媒体加载完不再撑高时间线 */
function fitBox(width: number, height: number, maxW: number, maxH: number): React.CSSProperties {
  const scale = Math.min(1, maxW / width, maxH / height);
  return { width: Math.round(width * scale), aspectRatio: `${width} / ${height}` };
}

/** 图片缩略图：点开在灯箱里看原图；加载失败（链接过期）时换成过期提示 */
function ChatImage({ id, url, width, height, ctx }: { id: string; url: string; width: number; height: number; ctx: Ctx }) {
  if (ctx.failed.has(id)) return <CardBox icon={ImageIcon} title="图片" sub={[`图片${EXPIRED_HINT}`]} />;
  return (
    <button type="button" aria-label="查看大图" aria-haspopup="dialog" onClick={(e) => ctx.openMedia(id, e.currentTarget)} className="focus-ring block max-w-full cursor-zoom-in rounded-xl">
      <Image
        src={url}
        alt="聊天图片"
        width={width}
        height={height}
        unoptimized
        onError={() => ctx.markFailed(id)}
        className="h-auto max-w-full rounded-xl border border-foreground/8 object-cover"
        style={fitBox(width, height, THUMB_W, THUMB_H)}
      />
    </button>
  );
}

function durationText(sec: number): string {
  const t = Math.round(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

/**
 * 视频缩略图：封面 + 播放键 + 时长，点开在灯箱里播放（窄栏里就地播放的播放器太小）。
 * 没有封面或封面加载失败时取第 0.1 秒那一帧当封面；视频本身加载失败（链接过期，TikTok 带签名）时换成过期提示。
 * payload 带宽高就按它等比占位；早先入库的视频没有尺寸，先按手机竖屏 9:16 摆，封面或视频读出尺寸后按真实比例调整一次
 */
function ChatVideo({ id, url, cover, width, height, duration, ctx }: { id: string; url: string; cover: string | null; width: number | null; height: number | null; duration: number | null; ctx: Ctx }) {
  const [coverFailed, setCoverFailed] = useState(false);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const box = width && height ? { w: width, h: height } : (natural ?? { w: 270, h: 480 });
  const measured = (w: number, h: number) => {
    if (!(width && height) && w && h) setNatural((n) => n ?? { w, h });
  };
  if (ctx.failed.has(id)) return <CardBox icon={VideoIcon} title="视频" sub={[`视频${EXPIRED_HINT}`]} />;
  return (
    <button
      type="button"
      aria-label={duration ? `播放视频，时长 ${Math.round(duration)} 秒` : "播放视频"}
      aria-haspopup="dialog"
      onClick={(e) => ctx.openMedia(id, e.currentTarget)}
      className="focus-ring relative block max-w-full overflow-hidden rounded-xl border border-foreground/8 bg-(--semantic-color-surface-inverse)"
      style={fitBox(box.w, box.h, THUMB_W, THUMB_H)}
    >
      {cover && !coverFailed ? (
        <Image src={cover} alt="" fill unoptimized sizes={`${THUMB_W}px`} onLoad={(e) => measured(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} onError={() => setCoverFailed(true)} className="object-contain" />
      ) : (
        <video
          src={`${url}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          aria-hidden="true"
          onLoadedMetadata={(e) => measured(e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
          onError={() => ctx.markFailed(id)}
          className="size-full object-contain"
        />
      )}
      <span className="absolute inset-0 grid place-items-center">
        <span className="grid size-10 place-items-center rounded-full bg-(--semantic-color-surface-inverse)/70 text-(--semantic-color-text-on-inverse)">
          {/* 光学修正：三角形重心偏左，右移 1px 才显得居中 */}
          <PlayIcon className="size-5 translate-x-px fill-current" aria-hidden="true" />
        </span>
      </span>
      {duration ? (
        <span className="absolute right-1.5 bottom-1.5 rounded-sm bg-(--semantic-color-surface-inverse)/70 px-1.5 text-xs leading-5 text-(--semantic-color-text-on-inverse) tabular-nums">
          {durationText(duration)}
        </span>
      ) : null}
    </button>
  );
}

/** 贴纸：按原图小尺寸显示，不进灯箱、点击无动作；加载失败时换成过期提示 */
function ChatSticker({ id, url, width, height, ctx }: { id: string; url: string; width: number; height: number; ctx: Ctx }) {
  if (ctx.failed.has(id)) return <CardBox icon={SmileIcon} title="表情" sub={[`表情${EXPIRED_HINT}`]} />;
  return <Image src={url} alt="表情" width={width} height={height} unoptimized onError={() => ctx.markFailed(id)} className="block h-auto max-w-full" style={fitBox(width, height, STICKER_MAX, STICKER_MAX)} />;
}

function Content({ m, ctx }: { m: MessageItem; ctx: Ctx }) {
  const { ordersById, tz } = ctx;
  const p = m.payload;
  const orderId = typeof p.orderId === "string" ? p.orderId : "";
  switch (m.type) {
    case "text":
      return (
        <span data-search-text className="whitespace-pre-wrap">
          <Linked text={m.text ?? ""} />
        </span>
      );
    case "image": {
      const url = typeof p.url === "string" ? p.url : null;
      const w = Number(p.width) || 240;
      const h = Number(p.height) || 240;
      return url ? (
        <ChatImage id={m.id} url={url} width={w} height={h} ctx={ctx} />
      ) : (
        <CardBox icon={ImageIcon} title="图片" />
      );
    }
    case "order_card":
      return <OrderCard platform={ctx.platform} orderId={orderId} order={ordersById.get(orderId)} link={ctx.orderLink(orderId)} />;
    case "logistics_card":
      return <LogisticsCard orderId={orderId} order={ordersById.get(orderId)} tz={tz} link={ctx.orderLink(orderId)} />;
    case "return_card":
      return <ReturnCard orderId={orderId} order={ordersById.get(orderId)} skuId={typeof p.skuId === "string" ? p.skuId : null} link={ctx.orderLink(orderId)} />;
    case "coupon_card":
      return <CardBox icon={TicketPercentIcon} tone="coupon" title="优惠券" sub={[typeof p.couponTitle === "string" ? p.couponTitle : String(p.couponId ?? "")]} />;
    case "product_card": {
      const productId = String(p.productId ?? "");
      return <ProductCard productId={productId} info={ctx.products[productId]} fallbackName={typeof p.productName === "string" ? p.productName : undefined} platform={ctx.platform} />;
    }
    case "sticker": {
      // 早先入库的贴纸没有地址，只能显示文字
      const url = typeof p.url === "string" ? p.url : null;
      return url ? <ChatSticker id={m.id} url={url} width={Number(p.width) || STICKER_MAX} height={Number(p.height) || STICKER_MAX} ctx={ctx} /> : <span className="text-muted-foreground">[表情]</span>;
    }
    case "video": {
      const url = typeof p.url === "string" ? p.url : null;
      return url ? (
        <ChatVideo id={m.id} url={url} ctx={ctx} cover={typeof p.cover === "string" ? p.cover : null} width={Number(p.width) || null} height={Number(p.height) || null} duration={Number(p.duration) || null} />
      ) : (
        <CardBox icon={VideoIcon} title="视频" sub={["请到平台后台查看"]} />
      );
    }
    default:
      return <span className="text-muted-foreground">{m.text ?? "[这类消息请到平台后台查看]"}</span>;
  }
}

/** 影子回复：只给管理员、组长，折叠只读（REQ-AI-001）；不是商户语言时原文下方带译文，「复制」复制原文（REQ-AI-007） */
function ShadowDraft({ d, tz }: { d: DraftItem; tz: string }) {
  return (
    // 虚线框表示没发出去；框里的「复制」不再加边框，-ms-2 抵消按钮的左内边距，文字和正文左缘对齐
    <details className="max-w-[min(85%,42rem)] self-end rounded-xl rounded-tr-sm border border-dashed border-(--semantic-color-dashboard-cyan-solid)/60 bg-(--semantic-color-dashboard-cyan-tint) px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]">
      <summary className="focus-ring cursor-pointer rounded-sm text-xs leading-5 text-muted-foreground">
        <AiTag className="mr-1.5 align-middle" />
        AI 影子回复（未发送）·{" "}
        <span className="whitespace-nowrap">
          置信度 <span className="tabular-nums">{d.confidence.toFixed(2)}</span>
        </span>{" "}
        · <span className="tabular-nums">{inTz(d.createdAt, tz, "HH:mm")}</span>
      </summary>
      <p className="mt-2 leading-6 whitespace-pre-wrap">{d.text}</p>
      {d.translation && (
        <p className="mt-2 flow-root border-t border-foreground/8 pt-2 text-xs leading-5 whitespace-pre-wrap text-muted-foreground">
          <SourceTag icon={LanguagesIcon} className="float-end ms-3 h-5">
            译 · Shopilot
          </SourceTag>
          {d.translation}
        </p>
      )}
      <Citations items={d.citations} className="mt-2" />
      <DraftCardLine card={d.card} className="mt-1" />
      <Button
        size="xs"
        variant="ghost"
        className="mt-1.5 -ms-2"
        onClick={() =>
          navigator.clipboard
            .writeText(d.text)
            .then(() => toast.success("已复制"))
            .catch(() => toast.error("复制没有成功，请手动选中文字复制"))
        }
      >
        <CopyIcon />
        {d.translation ? "复制原文" : "复制"}
      </Button>
    </details>
  );
}
