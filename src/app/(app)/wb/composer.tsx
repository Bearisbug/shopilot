"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardPlusIcon, ImageIcon, InfoIcon, LayoutGridIcon, LoaderCircleIcon, SendIcon, TicketPercentIcon, XIcon, ZapIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { ConversationDetail, DraftItem, MessageItem, SendBody } from "@/contracts/conversations";
import type { QuickReply, QuickReplyLang } from "@/contracts/reception";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMe } from "@/hooks/use-me";
import { api, ApiError, errorText, newKey } from "@/lib/api";
import { acceptFiles, mediaRule, runPlan, sendPlan, VIDEO_RULES } from "@/lib/attachments";
import { quickReplyInsert } from "@/lib/quick-reply";
import { cn } from "@/lib/utils";
import { AttachmentStrip, useAttachments, type Attachment } from "./composer-attachments";
import { SlashRepliesContent, useSlashReplies } from "./slash-replies";
import { usePretranslate, type Pretranslation } from "./use-pretranslate";
import { CardsDialog, CouponsDialog, RepliesDialog } from "./wb-dialogs";
import { AiTag, Citations, DraftCardLine, LANG_LABEL, STAGE_LABEL, useBuyer, useReplyText, useSend, useWbParams } from "./wb-shared";

const LANGS = ["ms", "en", "th", "vi", "id", "tl", "zh"] as const;
/** 视频在后台传到平台（Shopee 还要等平台处理，DESIGN §15：≤120 秒），发出才发下一条，保证平台上的顺序 */
const VIDEO_WAIT_MS = 150_000;
const VIDEO_POLL_MS = 2_500;
/** 点发送时预翻译还没返回，最多等这么久（与服务端同步翻译的超时相同，DESIGN §15 预翻译） */
const PRETRANSLATE_WAIT_MS = 10_000;
/** 买家语言未知时按店铺站点预选翻译目标；新加坡、菲律宾买家多用英语 */
const MARKET_LANG: Record<string, (typeof LANGS)[number]> = { MY: "ms", TH: "th", VN: "vi", ID: "id", PH: "en", SG: "en" };

/** 默认翻译目标：买家语言已知就用它（中文不翻译），否则按店铺站点 */
function defaultTranslate(c: ConversationDetail["conversation"]): string {
  const lang = c.buyerLanguage;
  if (lang?.startsWith("zh")) return "none";
  if (lang && LANGS.includes(lang as (typeof LANGS)[number])) return lang;
  return MARKET_LANG[c.shop.market.toUpperCase()] ?? "none";
}

// 手动改过的翻译目标按会话存进 sessionStorage：切走再回来、刷新都保留；改回默认即删除
const translateKey = (id: string) => `wb-translate:${id}`;
const translateListeners = new Set<() => void>();
const subscribeTranslate = (cb: () => void) => {
  translateListeners.add(cb);
  return () => {
    translateListeners.delete(cb);
  };
};
const readSession = (key: string) => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

function useTranslateTo(id: string, fallback: string): [string, (lang: string) => void] {
  const saved = useSyncExternalStore(subscribeTranslate, () => readSession(translateKey(id)), () => null);
  const value = saved && (saved === "none" || LANGS.includes(saved as (typeof LANGS)[number])) ? saved : fallback;
  const set = (lang: string) => {
    try {
      if (lang === fallback) sessionStorage.removeItem(translateKey(id));
      else sessionStorage.setItem(translateKey(id), lang);
    } catch {
      // 存储不可用（无痕、配额满）：只是不记住手动选择
    }
    translateListeners.forEach((l) => l());
  };
  return [value, set];
}

// 输入框里插入了快捷回复的某个语言版本：这条草稿发送时不翻译。按会话存，切走再回来仍在；发出或清空后删除
const draftLangKey = (id: string) => `wb-draft-lang:${id}`;

function useDraftLang(id: string): [QuickReplyLang | null, (lang: QuickReplyLang | null) => void] {
  const saved = useSyncExternalStore(subscribeTranslate, () => readSession(draftLangKey(id)), () => null);
  const value = saved && LANGS.includes(saved as (typeof LANGS)[number]) ? (saved as QuickReplyLang) : null;
  const set = (lang: QuickReplyLang | null) => {
    if (lang === value) return;
    try {
      if (lang) sessionStorage.setItem(draftLangKey(id), lang);
      else sessionStorage.removeItem(draftLangKey(id));
    } catch {
      // 存储不可用：本条照常翻译
    }
    translateListeners.forEach((l) => l());
  };
  return [value, set];
}

/** 待审草稿：原样发送 / 改后发送 / 忽略（11.2）；未认领时「发送」即认领并发送 */
export function DraftCard({ detail, draft, onEdit }: { detail: ConversationDetail; draft: DraftItem; onEdit: (d: DraftItem) => void }) {
  const qc = useQueryClient();
  const send = useSend(detail);
  const ignore = useMutation({
    mutationFn: () => api.post(`/api/v1/conversations/${detail.conversation.id}/drafts/${draft.id}/ignore`, {}),
    onSuccess: () => {
      toast.success("已忽略草稿", { description: detail.conversation.handlingState === "bot" ? "会话转为待认领。" : undefined });
      qc.invalidateQueries({ queryKey: ["conversation", detail.conversation.id] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const { set } = useWbParams();
  const claimed = detail.conversation.handlingState === "human";
  const can = detail.permissions.canSend && detail.conversation.canReply;
  return (
    <div role="group" aria-label="AI 草稿" className="mx-4 mb-2 flex min-h-0 flex-col rounded-xl border border-border bg-(--semantic-color-surface-warm) px-3.5 py-3">
      <p className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <AiTag />
        <span className="font-medium text-foreground">草稿</span>
        <span aria-hidden>·</span>
        <span>{STAGE_LABEL[detail.segment?.stage ?? "unknown"]}</span>
        <span aria-hidden>·</span>
        <span>
          置信度 <span className="tabular-nums">{draft.confidence.toFixed(2)}</span>
        </span>
      </p>
      {/* 长草稿在卡内滚动，最多约六行；屏幕矮时卡片先缩（至少两行），把高度让给时间线和输入区 */}
      <div className="scroll-y mt-2 max-h-36 min-h-10">
        <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.text}</p>
        <Citations items={draft.citations} className="mt-2" />
        <DraftCardLine card={draft.card} className="mt-1" />
      </div>
      <div className="mt-2.5 flex shrink-0 flex-wrap items-center gap-2 max-md:gap-1 max-md:[&>button]:min-h-11 max-md:[&>button]:px-2">
        <Button size="sm" disabled={!can || send.isPending} onClick={() => send.mutate({ type: "text", text: draft.text, draftId: draft.id, disposition: "sent" })}>
          {send.isPending ? <LoaderCircleIcon className="animate-spin" /> : <SendIcon />}
          {claimed ? "发送草稿" : "认领并发送"}
        </Button>
        <Button size="sm" variant="outline" disabled={!can} onClick={() => onEdit(draft)} className="bg-card">
          改后发送
        </Button>
        {/* 卡上的分支要求建工单：打开建工单弹层，类型「内部确认」、关联本会话、说明预填（REQ-KB-012） */}
        {draft.card?.action === "ticket" && (
          <Button size="sm" variant="outline" onClick={() => set({ dialog: "card-ticket" }, "push")} className="bg-card">
            <ClipboardPlusIcon />
            按卡建工单
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={ignore.isPending} onClick={() => ignore.mutate()} className="ml-auto">
          忽略
        </Button>
      </div>
    </div>
  );
}

/** 正在改的草稿；before 是进入编辑前输入框里的字，「不改了」时放回去 */
export type EditingDraft = { id: string; before: string } | null;

/** dropTargetRef：对话栏收到拖入的文件时交给这里，和粘贴、点按钮选的文件走同一套检查 */
export function Composer({
  detail,
  dropTargetRef,
  editing,
  onDoneEditing,
  onCancelEditing,
}: {
  detail: ConversationDetail;
  dropTargetRef?: React.RefObject<((files: File[]) => void) | null>;
  editing: EditingDraft;
  onDoneEditing: () => void;
  onCancelEditing: () => void;
}) {
  const c = detail.conversation;
  const [text, setText] = useReplyText(c.id);
  const [translateTo, setTranslateTo] = useTranslateTo(c.id, defaultTranslate(c));
  const [draftLang, setDraftLang] = useDraftLang(c.id);
  // 本条实际的发送前翻译：插入了某个语言版本的快捷回复就不翻译
  const sendLang = draftLang ? "none" : translateTo;
  const pre = usePretranslate(text, sendLang);
  const fileRef = useRef<HTMLInputElement>(null);
  // 同一段文字重发沿用同一个 clientRequestId：结果未知（504）后再点发送，服务端按它去重，不会发两遍
  const attempt = useRef<{ text: string; key: string } | null>(null);
  const send = useSend(detail);
  const { set } = useWbParams();
  const buyer = useBuyer(c.id);
  const me = useMe();
  const canManageReplies = Boolean(me.data?.active.permissions.includes("reception.manage"));
  const resolveReply = (r: QuickReply, hasText: boolean) => quickReplyInsert(r, { target: translateTo, draftLang, hasText });
  const slash = useSlashReplies({ text, stage: detail.segment?.stage, resolve: resolveReply, onPicked: setDraftLang });
  const rule = mediaRule(c.shop.platform);
  const atts = useAttachments(c.id);
  const [sending, setSending] = useState(false);

  const max = detail.capabilities.maxTextLength;
  const length = Array.from(text).length;
  const over = length - max;
  const tiktok = c.shop.platform === "tiktok";
  const hasText = text.trim().length > 0;
  // 附件都上传完、没有上传失败的才能发：跳过某个附件会打乱发送顺序
  const attsReady = atts.list.every((a) => a.state === "ready" || a.state === "send_failed");
  const canSubmit = (hasText || atts.list.length > 0) && over <= 0 && !sending && attsReady;

  const clearText = () => {
    attempt.current = null;
    setText("");
    setDraftLang(null);
    onDoneEditing();
  };

  /** 发文字：译文、草稿、重发去重沿用原规则；失败抛出，让后面的附件停下 */
  async function sendText() {
    const body = text.trim();
    const clientRequestId = attempt.current?.text === body ? attempt.current.key : newKey();
    attempt.current = { text: body, key: clientRequestId };
    // 停顿时已经翻好的译文随消息带上，服务端不再同步翻译；预翻译已发出还没返回时等它，最多 10 秒；
    // 没翻好（刚改字、失败、等满 10 秒）由服务端照旧翻译
    const translatedText = sendLang === "none" ? undefined : (pre.get(body, sendLang) ?? (await pre.wait(body, sendLang, PRETRANSLATE_WAIT_MS)));
    try {
      await send.mutateAsync({
        type: "text",
        text: body,
        clientRequestId,
        translateTo: sendLang === "none" ? undefined : (sendLang as SendBody["translateTo"]),
        ...(translatedText ? { translatedText } : {}),
        ...(editing ? { draftId: editing.id, disposition: "edited_sent" as const } : {}),
      });
    } catch (e) {
      // 平台没发出但消息已存成失败气泡（带 messageId）：在气泡上重试，输入框清空，免得同一句再发一遍
      if (e instanceof ApiError && e.problem.extra?.messageId) clearText();
      throw e;
    }
    clearText();
  }

  /** 发一个附件：进了时间线就移出附件条；视频在后台发出，等它发出或失败再返回 */
  async function sendAttachment(a: Attachment) {
    atts.set(a.key, { state: "sending", error: null });
    let res: { message: MessageItem };
    try {
      res = await send.mutateAsync({ type: a.kind, fileId: a.fileId!, clientRequestId: a.requestKey });
    } catch (e) {
      // 已存成失败气泡的在气泡上重试，这里移除；没进时间线的（被拒、网络）留在附件条上，再点发送从它接着发
      if (e instanceof ApiError && e.problem.extra?.messageId) atts.remove(a.key);
      else atts.set(a.key, { state: "send_failed", error: errorText(e) });
      throw e;
    }
    atts.remove(a.key);
    if (a.kind === "video" && res.message.sendStatus === "sending") await waitVideo(res.message.id);
  }

  async function waitVideo(messageId: string) {
    const deadline = Date.now() + VIDEO_WAIT_MS;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, VIDEO_POLL_MS));
      const d = await api.get<ConversationDetail>(`/api/v1/conversations/${c.id}`).catch(() => null);
      const m = d?.messages.find((x) => x.id === messageId);
      if (m?.sendStatus === "sent") return;
      if (m?.sendStatus === "failed") {
        toast.error("视频没有发出", { description: "可以在时间线的气泡上重试；后面的附件先不发。" });
        throw new Error("video failed");
      }
    }
    toast.error("视频还在处理", { description: "等它发出后再点发送，后面的附件会接着发。" });
    throw new Error("video timeout");
  }

  /** 先文字、再按附件顺序逐条发；某条失败就停下，没发出的留在输入框 */
  const submit = async () => {
    if (!canSubmit) return;
    setSending(true);
    const byKey = new Map(atts.list.map((a) => [a.key, a]));
    await runPlan(sendPlan(hasText, atts.list.map((a) => a.key)), (step) => (step.kind === "text" ? sendText() : sendAttachment(byKey.get(step.key)!)));
    setSending(false);
    slash.inputRef.current?.focus();
  };

  /** 按给出的顺序把文件放进附件条，不能发的说明原因 */
  const addFiles = (files: File[]) => {
    const { accepted, errors } = acceptFiles(files, atts.list.length, c.shop.platform);
    if (errors.length) toast.error(accepted.length ? "有文件没有加入" : "没有可发的图片或视频", { description: errors.join(" ") });
    if (accepted.length) atts.add(accepted);
  };

  // 输入框在时才接收拖入的文件；卸下（会话不能发送、进入提交学习）后对话栏不再显示拖入遮罩
  useEffect(() => {
    if (!dropTargetRef) return;
    dropTargetRef.current = addFiles;
    return () => {
      dropTargetRef.current = null;
    };
  });

  /** 剪贴板里有文件（截图、复制的图片）：放进附件条。同时带文字的（表格、网页片段）按文字粘贴 */
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (!files.length || e.clipboardData.getData("text/plain").trim()) return;
    e.preventDefault();
    addFiles(files);
  };

  return (
    <div className="@container/composer mx-3 mt-1 mb-3 shrink-0 rounded-lg border border-(--aui-border-strong) bg-card shadow-field has-[[aria-invalid=true]]:border-destructive has-[textarea:focus]:outline-2 has-[textarea:focus]:outline-offset-1 has-[textarea:focus]:outline-ring md:mx-4 md:mb-4">
      <label htmlFor="wb-reply" className="sr-only">
        回复 {c.buyerName}
      </label>
      {/* 工具条在输入盒子上方（REQ-OPS-003）。窄屏有译文时，预览和发送一起换行，发送始终靠输入框右上角。 */}
      <div className={cn("flex items-center gap-1 border-b px-3 py-1.5 max-md:py-1 @max-sm/composer:gap-0 @max-sm/composer:px-1", pre.state.status !== "idle" && "@max-lg/composer:flex-wrap")}>
        <Select
          value={sendLang}
          onValueChange={(v) => {
            setDraftLang(null);
            setTranslateTo(v);
          }}
        >
          <SelectTrigger size="sm" aria-label="发送前翻译" className="-ml-2.5 min-w-0 border-0 bg-transparent shadow-none max-md:data-[size=sm]:h-11 @max-sm/composer:ml-0 @max-sm/composer:gap-1 @max-sm/composer:px-1 @max-xs/composer:gap-0.5 @max-xs/composer:px-0 @max-xs/composer:text-xs @max-xs/composer:[&>svg]:size-3">
            <SelectValue>
              {sendLang === "none" ? (
                <>不翻译{draftLang && <span className="@max-sm/composer:hidden"> · 已插入{LANG_LABEL[draftLang]}版</span>}</>
              ) : (
                <><span className="@max-xs/composer:hidden">译成</span>{LANG_LABEL[sendLang]}</>
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{draftLang ? `不翻译 · 已插入${LANG_LABEL[draftLang]}版` : "不翻译"}</SelectItem>
            {LANGS.map((l) => (
              <SelectItem key={l} value={l}>
                译成{LANG_LABEL[l]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border @max-sm/composer:hidden" />
        <Tip label={`添加图片或视频（${rule}；也可直接粘贴），和文字一起发`}>
          <Button variant="ghost" size="icon-sm" aria-label={`添加图片或视频（${rule}）`} onClick={() => fileRef.current?.click()} className="shrink-0 max-md:size-11">
            <ImageIcon />
          </Button>
        </Tip>
        {tiktok && (
          <Tip label="发卡片：订单、物流、退货退款">
            <Button variant="ghost" size="icon-sm" aria-label="发卡片" onClick={() => set({ dialog: "cards" }, "push")} className="shrink-0 max-md:size-11">
              <LayoutGridIcon />
            </Button>
          </Tip>
        )}
        {tiktok && detail.capabilities.coupons && (
          <Tip label="发优惠券">
            <Button variant="ghost" size="icon-sm" aria-label="发优惠券" onClick={() => set({ dialog: "coupons" }, "push")} className="shrink-0 max-md:size-11">
              <TicketPercentIcon />
            </Button>
          </Tip>
        )}
        <Tip label="快捷回复（也可在输入框输入 / 唤起）">
          <Button variant="ghost" size="icon-sm" aria-label="快捷回复（也可在输入框输入 / 唤起）" onClick={() => set({ dialog: "replies" }, "push")} className="shrink-0 max-md:size-11">
            <ZapIcon />
          </Button>
        </Tip>
        <div className={cn("flex flex-1 items-center justify-end gap-1", pre.state.status !== "idle" && "@max-lg/composer:basis-full")}>
          {pre.state.status !== "idle" && <SendPreview key={pre.key} state={pre.state} lang={sendLang} />}
          <span className={cn("shrink-0 pl-1 text-xs whitespace-nowrap tabular-nums @max-sm/composer:hidden", over > 0 ? "text-destructive" : "text-muted-foreground")}>
            {length.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
          </span>
          <Tip label="发送（⌘ / Ctrl + Enter）">
            <Button size="icon-sm" aria-label={sending ? "发送中" : "发送"} disabled={!canSubmit} onClick={submit} className="-mr-1 shrink-0 max-md:mr-0 max-md:size-11">
              {sending ? <LoaderCircleIcon className="animate-spin" /> : <SendIcon />}
            </Button>
          </Tip>
        </div>
      </div>
      <Popover open={slash.open} onOpenChange={(o) => !o && slash.dismiss()}>
        {/* 浮层锚在文字区，工具栏和文字区共享外框。 */}
        <PopoverAnchor asChild>
          <div
            className="flex flex-col"
            // 文字区上下的留白属于盒子本身：点在这里也聚焦输入框
            onMouseDown={(e) => {
              if (e.target !== e.currentTarget) return;
              e.preventDefault();
              slash.inputRef.current?.focus();
            }}
          >
            {detail.readOnlyNotice && (
              <p role="note" className="flex items-start gap-2 px-3 pt-2.5 text-xs text-muted-foreground">
                <InfoIcon className="mt-px size-3.5 shrink-0" aria-hidden />
                {detail.readOnlyNotice}
              </p>
            )}
            {editing && (
              <p className="flex items-center gap-2 px-3 pt-2 text-xs text-muted-foreground">
                <AiTag />
                正在修改 AI 草稿，发送后记为「改后发送」
                <Button variant="ghost" size="icon-xs" aria-label="不改了" onClick={onCancelEditing} className="ml-auto">
                  <XIcon />
                </Button>
              </p>
            )}
            <Textarea
              id="wb-reply"
              rows={1}
              value={text}
              {...slash.inputProps}
              onChange={(e) => {
                setText(e.target.value);
                if (!e.target.value.trim()) setDraftLang(null);
                slash.sync(e.currentTarget, true);
              }}
              onPaste={onPaste}
              onKeyDown={(e) => {
                if (slash.onKeyDown(e)) return;
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={sendLang === "none" ? "回复…（输入 / 选快捷回复）" : "回复…（可写中文）"}
              aria-invalid={over > 0 || undefined}
              aria-describedby={over > 0 ? "wb-reply-over" : undefined}
              // 写满 max-h（最多 10rem，矮屏不超过视口 22%）后在框内滚动，不显示滚动条（复用 globals.css 的 scroll-nav）。
              // 上下留白用外边距而不是内边距：内边距会随内容一起滚走，滚动时文字贴到盒子描边上。窄屏最矮一行半，宽屏留出三行
              className="scroll-nav my-2.5 max-h-[min(10rem,22dvh)] min-h-11 resize-none border-0 bg-transparent px-3 py-0 leading-relaxed shadow-none focus-visible:outline-none @sm/composer:min-h-16"
            />
            {/* 粘贴或选择的图片、视频先放这里，和文字一起发：先文字，再按这里的顺序 */}
            <AttachmentStrip list={atts.list} locked={sending} onRemove={atts.remove} onRetryUpload={atts.retryUpload} />
            {/* 超限说明单独一行、右缘与文字区对齐；窄屏工具条收起了字数，超限时这里仍说明 */}
            {over > 0 && (
              <p id="wb-reply-over" className="px-3 pb-2 text-right text-xs text-destructive tabular-nums">
                超出 {over.toLocaleString("en-US")} 字，最多 {max.toLocaleString("en-US")} 字
              </p>
            )}
          </div>
        </PopoverAnchor>
        <SlashRepliesContent slash={slash} canManage={canManageReplies} />
      </Popover>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={["image/jpeg", "image/png", "image/webp", ...VIDEO_RULES[c.shop.platform].types].join(",")}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) addFiles(files);
        }}
      />
      <RepliesDialog
        stage={detail.segment?.stage ?? "unknown"}
        canManage={canManageReplies}
        resolve={(r) => resolveReply(r, text.trim().length > 0)}
        onPick={(r) => {
          const v = resolveReply(r, text.trim().length > 0);
          setDraftLang(v.draftLang);
          setText(text.trim() ? `${text}\n${v.text}` : v.text);
        }}
      />
      {tiktok && <CardsDialog detail={detail} orders={buyer.data?.orders ?? []} />}
      {tiktok && detail.capabilities.coupons && <CouponsDialog detail={detail} />}
    </div>
  );
}

/**
 * 工具栏里「将发送」的译文预览：单行截断，点开在浮层里看全文；翻译中、失败只给一句说明。
 * contain:inline-size 让预览只占剩余宽度，切换翻译状态时工具栏不挪位。
 */
function SendPreview({ state, lang }: { state: Exclude<Pretranslation, { status: "idle" }>; lang: string }) {
  const label = (
    <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground">
      将发送
    </Badge>
  );
  if (state.status !== "done") {
    return (
      <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-xs text-muted-foreground [contain:inline-size]">
        {label}
        <span className="truncate">{state.status === "pending" ? "翻译中…" : "预翻译没成功，发送时再翻译"}</span>
      </span>
    );
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="focus-ring flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden rounded-sm text-left text-xs text-muted-foreground [contain:inline-size]">
          {label}
          <span lang={lang} className="truncate">
            {state.text}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="w-80 max-w-[calc(100vw-1.5rem)] text-sm">
        <p className="mb-1.5 text-xs text-muted-foreground">将发送给买家的译文</p>
        <p lang={lang} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {state.text}
        </p>
      </PopoverContent>
    </Popover>
  );
}

function Tip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
