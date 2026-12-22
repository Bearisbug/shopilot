"use client";

/* eslint-disable @next/next/no-img-element -- 占位图是内联 SVG，不走图片优化 */
import { useLayoutEffect, useRef, useState } from "react";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";
import { PLATFORM_LABEL, type Conversation, type Message } from "./mock";

const MAX_LENGTH = 2000;

/** 工具条里的竖线分隔 */
function Divider({ className }: { className?: string }) {
  return <Separator orientation="vertical" className={cn("data-[orientation=vertical]:h-3.5 data-[orientation=vertical]:self-center", className)} />;
}

function IconAction({ icon, label, className, ...props }: { icon: MsName; label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} className={className} {...props}>
          <Ms name={icon} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** 气泡里的双语：上面是平台上的外文，虚线下面是中文（买家消息是译文，客服消息是原文） */
function TextBubble({ m }: { m: Extract<Message, { kind: "text" }> }) {
  const buyer = m.from === "buyer";
  return (
    <div className={cn("flex flex-col gap-2", buyer ? "items-start" : "items-end")}>
      <div className={cn("rounded-2xl border bg-card px-3 py-3", buyer ? "w-full" : "max-w-[70%]")}>
        <p lang={m.lang} className="t-body text-muted-foreground">
          {m.text}
        </p>
        <div aria-hidden="true" className="my-2.5 border-t-2 border-dotted border-foreground/20" />
        <p className="flex gap-2 text-sm">
          <Ms name={buyer ? "emoji_language" : "language"} className="mt-0.5 size-4" />
          <span>
            <Badge className="mr-1.5 h-4.5 rounded-full bg-foreground px-1.5 align-[1px] font-normal text-background">{buyer ? "译 · Shopilot" : "原文"}</Badge>
            {m.zh}
          </span>
        </p>
      </div>
      <time className="t-micro text-muted-foreground tabular-nums">{m.time}</time>
    </div>
  );
}

function MessageItem({ m }: { m: Message }) {
  switch (m.kind) {
    case "product":
      return (
        <div className="flex w-fit max-w-full items-center gap-3 rounded-2xl border bg-card p-2 pr-4">
          <img src={m.image} alt="" className="size-14 rounded-lg object-cover" />
          <div className="min-w-0">
            <p className="t-body truncate text-muted-foreground">{m.title}</p>
            <p className="text-sm font-medium tabular-nums">{m.price}</p>
          </div>
        </div>
      );
    case "text":
      return <TextBubble m={m} />;
    case "video":
      return (
        <div className={cn("flex flex-col gap-2", m.from === "buyer" ? "items-start" : "items-end")}>
          <button type="button" aria-label={`播放视频，时长 ${m.duration}`} className="state-layer focus-ring relative aspect-9/16 w-25 overflow-hidden rounded-xl bg-foreground text-white">
            <img src={m.poster} alt="" className="size-full object-cover" />
            <span className="t-micro absolute right-1.5 bottom-1.5 rounded-sm bg-black/50 px-1 tabular-nums">{m.duration}</span>
          </button>
          <time className="t-micro text-muted-foreground tabular-nums">{m.time}</time>
        </div>
      );
    case "system":
      return (
        <p className="t-micro my-2 text-center">
          {m.text} · {m.time}
          <br />
          <span className="text-muted-foreground">原文 </span>
          <span lang="en">{m.original}</span>
        </p>
      );
  }
}

export function ConversationPane({ conv, languages, attachments }: { conv: Conversation; languages: { value: string; label: string }[]; attachments: string[] }) {
  const [draft, setDraft] = useState("");
  const [lang, setLang] = useState(languages[0].value);
  const langLabel = languages.find((l) => l.value === lang)?.label;
  const scroller = useRef<HTMLDivElement>(null);
  // 和聊天软件一样，打开时停在最新一条
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  return (
    <section aria-label={`与 ${conv.buyer} 的会话`} className="flex min-h-0 min-w-0 flex-col border-r">
      <header className="flex h-17 shrink-0 items-center gap-3 border-b px-4">
        <Avatar className="size-9 rounded-lg after:rounded-lg">
          <AvatarImage src={conv.avatar} alt="" className="rounded-lg" />
        </Avatar>
        <div className="min-w-0 flex-1">
          <h1 className="t-body flex items-baseline gap-1.5">
            <span className="max-w-full shrink-0 truncate font-medium">{conv.buyer}</span>
            <span className="min-w-0 truncate text-muted-foreground">
              {PLATFORM_LABEL[conv.platform]} · {conv.market}
            </span>
          </h1>
          <p className="mt-0.5 truncate text-xs">
            {PLATFORM_LABEL[conv.platform]} · {conv.shop} · {conv.state} · {conv.aiNote}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {(
            [
              ["check_circle", "标记已解决"],
              ["assignment", "建工单"],
              ["smart_toy", "交给 AI 接待"],
            ] as const
          ).map(([icon, label]) => (
            <IconAction key={icon} icon={icon} label={label} className="size-9 rounded-full border border-foreground [&_svg]:size-4" />
          ))}
          <Divider className="mx-1" />
          <Button className="h-9 rounded-lg px-3.5">
            <Ms name="room_service" className="size-4.5" />
            认领
          </Button>
        </div>
      </header>

      <div className="shrink-0 px-4 py-2">
        <p role="status" className="flex h-6 items-center gap-4 rounded-md border border-(--ui-notice-border) bg-(--ui-notice) px-2 text-xs">
          <span>买家已等 {conv.waited}</span>
          <span>接待时限 {conv.limit}</span>
        </p>
      </div>

      <div ref={scroller} className="scroll-y min-h-0 flex-1">
        {/* 气泡区跟着栏宽走，两侧留白 16–56px：栏宽 400 以下取 16，720 以上取 56，中间按比例 */}
        <ol aria-label="消息" className="flex flex-col gap-4 px-[clamp(16px,calc(12.5%_-_34px),56px)] pt-2 pb-6">
          {conv.messages.map((m) => (
            <li key={m.id}>
              <MessageItem m={m} />
            </li>
          ))}
        </ol>
      </div>

      <div className="shrink-0 border-t">
        <div role="toolbar" aria-label="回复工具" className="flex h-10 items-center gap-1 px-3">
          <div data-hscroll="intended" className="scroll-nav flex min-w-0 flex-1 items-center gap-1 self-stretch overflow-x-auto">
            <Select value={lang} onValueChange={setLang}>
              <SelectTrigger size="sm" aria-label="发送前翻译" className="t-body gap-1.5 border-0 bg-transparent px-2 shadow-none [&>svg:last-child]:hidden">
                <Ms name="emoji_language" />
                <span>
                  实时译成<SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                {languages.map((l) => (
                  <SelectItem key={l.value} value={l.value}>
                    {l.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Divider />
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label={`待发送附件 ${attachments.length} 个`} className="focus-ring relative mx-1 size-8 shrink-0 rounded-md">
                  {attachments.map((src, i) => (
                    <img key={src} src={src} alt="" style={{ translate: `${i * 3}px ${-i * 3}px` }} className="absolute inset-0 size-7 rounded-md object-cover ring-1 ring-card" />
                  ))}
                </button>
              </TooltipTrigger>
              <TooltipContent>待发送附件 {attachments.length} 个</TooltipContent>
            </Tooltip>
            <IconAction icon="image_arrow_up" label="添加图片或视频" />
            <Divider />
            <IconAction icon="delivery_truck_speed" label="发卡片：订单、物流、退货退款" />
            <Divider />
            <IconAction icon="confirmation_number" label="发优惠券" />
            <Divider />
            <IconAction icon="bolt_boost" label="快捷回复（也可在输入框输入 / 唤起）" />
          </div>
          <span className="t-body shrink-0 pl-2 text-muted-foreground tabular-nums" aria-live="polite">
            {draft.length.toLocaleString("en-US")} / {MAX_LENGTH.toLocaleString("en-US")}
          </span>
          <IconAction icon="send" label="发送" disabled={!draft.trim()} />
        </div>
        <div className="px-2 pb-2">
          <Textarea
            aria-label="回复内容"
            value={draft}
            maxLength={MAX_LENGTH}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`回复 ${conv.buyer}，可写中文，发送前译成${langLabel}`}
            className="t-body max-h-60 min-h-33 resize-none rounded-2xl border-0 bg-muted px-4 py-3 shadow-none"
          />
        </div>
      </div>
    </section>
  );
}
