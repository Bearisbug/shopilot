"use client";

// 打开会话、详情还没到时的占位：会话头用列表里这一行的数据（买家、店铺、状态），时间线与输入框画骨架。
// 结构与 ConversationPane、BuyerColumn 的外框同宽同位，换成真实内容时不跳动（INT-021）
import { ChevronLeftIcon } from "lucide-react";
import Link from "next/link";
import type { ConversationListItem } from "@/contracts/conversations";
import { PersonAvatar } from "@/components/common/person-avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-me";
import { cn } from "@/lib/utils";
import { HANDOFF_LABEL, PANE_MEASURE, PlatformTag, setPendingOpen, STATE_LABEL, Tag, type Tone, useWbParams, WaitNote } from "./wb-shared";

const bar = "animate-none bg-muted motion-safe:animate-pulse";
// 一买家、一本方交替，宽度错开，像一段对话
const BUBBLES = ["self-start w-3/5 h-12", "self-end w-1/2 h-10", "self-start w-2/5 h-8", "self-end w-3/5 h-14", "self-start w-1/2 h-10"];

/** 列表这一行能给出的处理状态，文字与颜色同真实会话头的状态签（草稿是否待审要等详情） */
function stateOf(item: ConversationListItem, myId: string | undefined): { tone: Tone; text: string } {
  if (item.handlingState === "bot") return { tone: "cyan", text: STATE_LABEL.bot };
  if (item.handlingState === "awaiting_human") return { tone: "amber", text: `${STATE_LABEL.awaiting_human}${item.handoffReason ? ` · ${HANDOFF_LABEL[item.handoffReason] ?? item.handoffReason}` : ""}` };
  if (item.handlingState === "human" && item.claimedBy?.id === myId) return { tone: "blue", text: "我处理中" };
  return { tone: "neutral", text: STATE_LABEL[item.handlingState] };
}

export function ConversationPlaceholder({ item, withBuyer = false }: { item?: ConversationListItem | null; withBuyer?: boolean }) {
  const { hrefFor } = useWbParams();
  const me = useMe();
  const listHref = hrefFor();
  const state = item ? stateOf(item, me.data?.active.membershipId) : null;
  return (
    <>
      <section aria-busy="true" aria-label={item ? `正在打开与 ${item.buyerName} 的会话` : "正在打开会话"} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <div className="@container/head shrink-0">
          {/* 与真实会话头同样的三档（阈值见 conversation-pane 的 Header）：窄于 34rem 时收起头像、收紧间距，窄于 28rem 时按钮骨架缩成「更多」加认领的宽度。
              手机单栏（md 以下）同样不放头像，按钮骨架到 36rem 才放宽 */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-2 py-1.5 md:min-h-13 md:px-4 @max-[34rem]/head:gap-x-1">
            <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3 max-md:gap-1 @max-[34rem]/head:basis-32 @max-[34rem]/head:gap-1">
              <Button asChild variant="ghost" size="icon-sm" className="-ml-1 size-11 md:hidden">
                {/* 窄屏点下会话后立刻返回：地址还停在列表上，要手动撤掉占位 */}
                <Link href={listHref} aria-label="返回会话列表" onClick={() => setPendingOpen(null)}>
                  <ChevronLeftIcon />
                </Link>
              </Button>
              {item ? <PersonAvatar name={item.buyerName} src={item.buyerAvatarUrl} className="size-9 max-md:hidden @max-[34rem]/head:hidden" /> : <Skeleton className={cn(bar, "size-9 shrink-0 rounded-full max-md:hidden @max-[34rem]/head:hidden")} />}
              {/* 买家名一行、店铺一行：右栏没并排时平台写在店铺前，并排时平台签跟在买家名后（同真实会话头） */}
              <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center @min-[60rem]/wb:min-h-0">
                {item ? (
                  <>
                    <p className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate leading-5 font-semibold">{item.buyerName}</span>
                      <PlatformTag platform={item.shop.platform} market={item.shop.market} className="hidden border-0 bg-muted @min-[60rem]/wb:inline-flex" />
                    </p>
                    <p className="flex min-w-0 items-center gap-1.5 text-xs leading-5 text-muted-foreground @min-[60rem]/wb:leading-4">
                      <PlatformTag platform={item.shop.platform} market={item.shop.market} className="border-0 px-0 @min-[60rem]/wb:hidden" />
                      <span className="min-w-0 truncate">{item.shop.name}</span>
                    </p>
                  </>
                ) : (
                  <div aria-hidden>
                    <Skeleton className={cn(bar, "h-5 w-32")} />
                    <Skeleton className={cn(bar, "mt-1 h-4 w-48 max-w-full")} />
                  </div>
                )}
              </div>
            </div>
            <Skeleton aria-hidden className={cn(bar, "ml-auto h-8 w-60 max-w-full rounded-md @max-md/head:w-28 max-md:@max-[36rem]/head:w-28")} />
          </div>
          {/* 状态行：处理状态与等待时长用列表这一行的数据，字和颜色同真实会话头；接待时限、买家最后发言要等详情，先画骨架。
              骨架按将要出现的那句话定宽、定行高（字不可见，只占位，和真实那句同为不设高度的一行字）：窄屏上它和真实会话头在同一处换行，
              另起一行时两边行高相同，详情到了会话头高度不变（TC-CONV-096、TC-CONV-108） */}
          <div className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1 bg-background px-4 py-2 text-xs">
            {item && state ? (
              <>
                <Tag tone={state.tone}>
                  <span className="truncate">{state.text}</span>
                </Tag>
                {item.waitingSinceSec !== null && <WaitNote sec={item.waitingSinceSec} overdue={item.overdue} />}
              </>
            ) : (
              <Skeleton aria-hidden className={cn(bar, "h-5 w-16")} />
            )}
            <span aria-hidden className="relative whitespace-nowrap text-transparent tabular-nums select-none">
              {item && item.waitingSinceSec === null ? "买家最后发言 00-00 00:00" : "接待时限 00 分钟"}
              <Skeleton className={cn(bar, "absolute inset-x-0 inset-y-0.5")} />
            </span>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden" aria-hidden>
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-5">
            {BUBBLES.map((c) => (
              <Skeleton key={c} className={cn(bar, "max-w-full rounded-xl", c)} />
            ))}
          </div>
        </div>
        {/* 输入区按真实结构搭：一个白色圆角盒子，上面文字区（窄屏一行半、宽屏三行），下面一行工具条（翻译、图标、发送） */}
        <div className={cn(PANE_MEASURE, "@container/composer mt-1 mb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 rounded-xl border border-(--aui-border-strong) bg-card shadow-field md:mb-4")} aria-hidden>
          <div className="my-2.5 flex h-11 items-start px-3 @sm/composer:h-16">
            <Skeleton className={cn(bar, "mt-1 h-4 w-1/2")} />
          </div>
          <div className="flex items-center gap-2 border-t px-3 py-1.5 max-md:py-0.5">
            <span className="flex h-8 items-center gap-2 max-md:h-11">
              <Skeleton className={cn(bar, "h-5 w-20")} />
              <Skeleton className={cn(bar, "h-5 w-16")} />
            </span>
            <Skeleton className={cn(bar, "ml-auto size-8 rounded-md max-md:size-9")} />
          </div>
        </div>
      </section>
      {withBuyer && (
        <aside aria-hidden className="hidden min-h-0 w-[clamp(17rem,30vw,30rem)] shrink-0 flex-col border-l border-border bg-card @min-[60rem]/wb:flex">
          {/* 顶上一条与真实右栏同高、同内边距的页签条：三枚等分，各画一条字 */}
          <div className="flex h-13 shrink-0 items-center gap-1 border-b px-3">
            {["w-16", "w-8", "w-14"].map((w) => (
              <div key={w} className="flex flex-1 justify-center">
                <Skeleton className={cn(bar, "h-4", w)} />
              </div>
            ))}
          </div>
          {/* 内容区同真实右栏（buyer-panel 的 TabsContent 与 BuyerTab）：浅灰底、12px 内边距、面板间距 12px。
              overflow 用 hidden 不用 clip：只有滚动容器才留滚动条的位置，骨架面板才和真实面板同宽（真实内容区是 .scroll-y，滚动条按 thin 留位）。
              白色面板依次对应买家、本段阶段、工单、订单（标题和开票入口在面板里）；面板的圆角、投影、内边距同 products-tab 的 PANEL_CARD，各条的行高同真实内容 */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden bg-background p-3 [scrollbar-gutter:stable_both-edges] [scrollbar-width:thin]">
            <div className="flex items-start gap-3 rounded-(--semantic-radius-lg) bg-card p-4 shadow-field forced-colors:outline">
              <Skeleton className={cn(bar, "size-10 shrink-0 rounded-full")} />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-0.5">
                <Skeleton className={cn(bar, "h-5 w-28")} />
                <Skeleton className={cn(bar, "h-4 w-44 max-w-full")} />
              </div>
            </div>
            <div className="rounded-(--semantic-radius-lg) bg-card p-4 shadow-field forced-colors:outline">
              <Skeleton className={cn(bar, "my-0.5 h-4 w-16")} />
              <Skeleton className={cn(bar, "mt-3 h-8 w-full pointer-coarse:h-12")} />
              <Skeleton className={cn(bar, "mt-2.5 mb-0.5 h-4 w-3/5")} />
            </div>
            <div className="rounded-(--semantic-radius-lg) bg-card p-4 shadow-field forced-colors:outline">
              <Skeleton className={cn(bar, "my-0.5 h-4 w-10")} />
              <Skeleton className={cn(bar, "mt-2.5 mb-0.5 h-4 w-2/5")} />
            </div>
            <div className="rounded-(--semantic-radius-lg) bg-card p-4 shadow-field forced-colors:outline">
              <div className="flex h-8 items-center justify-between gap-2">
                <Skeleton className={cn(bar, "h-4 w-10")} />
                <Skeleton className={cn(bar, "h-8 w-44")} />
              </div>
              <div className="mt-4 flex flex-col gap-3">
                {Array.from({ length: 3 }, (_, i) => (
                  <Skeleton key={i} className={cn(bar, "h-12 w-full")} />
                ))}
              </div>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
