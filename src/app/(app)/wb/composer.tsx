"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardPlusIcon, ImageIcon, InfoIcon, LayoutGridIcon, LoaderCircleIcon, SendIcon, TicketPercentIcon, XIcon, ZapIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { ConversationDetail, DraftItem, MessageItem, SendBody } from "@/contracts/conversations";
import type { QuickReply, QuickReplyLang } from "@/contracts/reception";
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
import { CardsDialog, CouponsDialog, recordReplyUse, RepliesDialog } from "./wb-dialogs";
import { AiTag, Citations, DraftCardLine, LANG_LABEL, PANE_MEASURE, STAGE_LABEL, Tag, useBuyer, useReplyText, useSend, useWbParams, watchReply } from "./wb-shared";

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

// 一个会话同一时间只有一个提交在等结果：手工回复（reply，含改后发送）、原样发送草稿（draft）、忽略草稿（ignore）。
// 按会话记在页面内存里，只在提交期间存在。草稿卡和输入框切到别的会话时卸下、回来时重新挂上：这次提交还没结束，
// 发起它的那颗按钮仍显示等待，这个会话不能再发送、改写或忽略；结束后（发出、失败、出错都算）放开。别的会话照常操作
type Submit = "reply" | "draft" | "ignore";
const submitting = new Map<string, Submit>();
const submitListeners = new Set<() => void>();
const subscribeSubmitting = (cb: () => void) => {
  submitListeners.add(cb);
  return () => {
    submitListeners.delete(cb);
  };
};

/** 占下这个会话的提交；上一次（不论哪一种）还没结束时返回 false。同一轮事件里连着触发两次、界面还没来得及禁用按钮时，也只有第一次占得到 */
function beginSubmit(id: string, action: Submit): boolean {
  if (submitting.has(id)) return false;
  submitting.set(id, action);
  submitListeners.forEach((l) => l());
  return true;
}

function endSubmit(id: string) {
  submitting.delete(id);
  submitListeners.forEach((l) => l());
}

/** 这个会话正在等结果的提交，没有时为 null */
function useSubmitting(id: string): Submit | null {
  return useSyncExternalStore(subscribeSubmitting, () => submitting.get(id) ?? null, () => null);
}

// 提交用的 clientRequestId 记在页面内存里，不写进 sessionStorage：结果未知（504）后同一个成员再提交同样的内容沿用它，
// 服务端按它去重、不会发两遍，草稿卡和输入框卸下再挂上也一样。有了结果就删；只留最近提交过的 ATTEMPTS_MAX 个槽位。
// 手工回复和原样发送草稿各用各的槽位，编号互不沿用
const ATTEMPTS_MAX = 50;
const attempts = new Map<string, { by: string | undefined; content: string; key: string }>();
/** 原样发送草稿的槽位；手工回复的槽位就是会话 id */
const draftSlot = (id: string) => `draft:${id}`;

/**
 * 这次提交的 clientRequestId。content 是提交的内容：手工回复是那段字，原样发送草稿是草稿 id；by 是提交的成员。
 * 同一个成员在这个槽位再提交同样的内容用上次的（成员还没读到时不沿用），否则换新的
 */
function attemptKey(slot: string, by: string | undefined, content: string): string {
  const last = attempts.get(slot);
  const key = last && by !== undefined && last.by === by && last.content === content ? last.key : newKey();
  // 先删再放，这个槽位排到最后；超过上限时丢掉排在最前、最久没提交过的那个
  attempts.delete(slot);
  attempts.set(slot, { by, content, key });
  if (attempts.size > ATTEMPTS_MAX) attempts.delete(attempts.keys().next().value!);
  return key;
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
  const me = useMe();
  const id = detail.conversation.id;
  const busy = useSubmitting(id);
  const claimed = detail.conversation.handlingState === "human";
  const can = detail.permissions.canSend && detail.conversation.canReply;

  /** 原样发送：失败提示由 useSend 给。结果未知（没有消息编号）时编号留着，同一成员再点这份草稿沿用它 */
  const sendDraft = async () => {
    if (!can || !beginSubmit(id, "draft")) return;
    const slot = draftSlot(id);
    try {
      await send.mutateAsync({ type: "text", text: draft.text, draftId: draft.id, disposition: "sent", clientRequestId: attemptKey(slot, me.data?.active.membershipId, draft.id) });
      attempts.delete(slot);
    } catch (e) {
      // 平台没发出但消息已存成失败气泡（带 messageId）：之后在气泡上重试，这份草稿的编号不再留
      if (e instanceof ApiError && e.problem.extra?.messageId) attempts.delete(slot);
    } finally {
      endSubmit(id);
    }
  };

  /** 忽略：成功、失败的提示都在 ignore 的回调里 */
  const ignoreDraft = async () => {
    if (!beginSubmit(id, "ignore")) return;
    try {
      await ignore.mutateAsync();
    } catch {
      // 已提示
    } finally {
      endSubmit(id);
    }
  };

  // 带「按卡建工单」时有四颗按钮。卡内宽度一行排不下四颗（触屏尺寸约 348px、桌面尺寸约 392px，阈值取 22rem 和 25rem）时排成两行各两颗、每颗撑满半行，
  // 「忽略」不单独掉到第二行；排得下时和三颗按钮时一样是一行，「忽略」靠右
  const four = draft.card?.action === "ticket";

  return (
    <div role="group" aria-label="AI 草稿" data-tour="wb-draft" className={cn(PANE_MEASURE, "@container/draft mb-2 shrink-0 rounded-xl border border-(--semantic-color-dashboard-cyan-strong) bg-(--semantic-color-dashboard-cyan-tint) px-3.5 py-3")}>
      {/* 「草稿」是这张卡的标题，比后面的阶段和置信度高一档；行高与 AI 小签同为 20px，卡片高度不变 */}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <AiTag />
        <span className="text-sm leading-5 font-medium text-foreground">草稿</span>
        <span aria-hidden>·</span>
        <span>{STAGE_LABEL[detail.segment?.stage ?? "unknown"]}</span>
        <span aria-hidden>·</span>
        <span>
          置信度 <span className="tabular-nums">{draft.confidence.toFixed(2)}</span>
        </span>
      </p>
      {/* 卡片按内容定高，正文超过上限在卡内滚动。上限最多六行、最少两行，中间随视口高度变：78dvh - 24.5rem 是手机竖屏
          去掉会话头、底栏、输入区、时间线最小高度和本卡其余部分后剩下的高度，键盘没弹起时整张卡和输入区同屏。
          卡内滚到头后接着滚外面的回复区，所以不拦滚动链 */}
      <div className="scroll-y mt-2 max-h-[clamp(3rem,calc(78dvh_-_24.5rem),9rem)] overscroll-auto!">
        <p className="text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.text}</p>
        <Citations items={draft.citations} className="mt-2" />
        <DraftCardLine card={draft.card} className="mt-1" />
      </div>
      <div
        className={cn(
          "mt-2.5 flex flex-wrap items-center gap-2 max-md:gap-1 max-md:[&>button]:min-h-11 max-md:[&>button]:px-2",
          four && "max-md:@max-[22rem]/draft:grid max-md:@max-[22rem]/draft:grid-cols-2 md:@max-[25rem]/draft:grid md:@max-[25rem]/draft:grid-cols-2",
        )}
      >
        {/* 这个会话有提交在等结果时三个处置都停用，只有发起的那颗转圈；按卡建工单不是提交，照常可用 */}
        <Button size="sm" disabled={!can || busy !== null} onClick={sendDraft}>
          {busy === "draft" ? <LoaderCircleIcon className="animate-spin" /> : <SendIcon />}
          {claimed ? "发送草稿" : "认领并发送"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!can || busy !== null}
          onClick={() => {
            // busy 是本次渲染时的状态：同一轮事件里刚占下提交、按钮还没来得及禁用时，按内存里的记录再把一道关
            if (!submitting.has(id)) onEdit(draft);
          }}
          // 次级操作只留细边、不铺底：浅青卡面上不出现白块，暗色下不出现深块
          className="bg-transparent"
        >
          改后发送
        </Button>
        {/* 卡上的分支要求建工单：打开建工单弹层，类型「内部确认」、关联本会话、说明预填（REQ-KB-012） */}
        {draft.card?.action === "ticket" && (
          <Button size="sm" variant="outline" onClick={() => set({ dialog: "card-ticket" }, "push")} className="bg-transparent">
            <ClipboardPlusIcon />
            按卡建工单
          </Button>
        )}
        {/* 等待时转圈叠在文字原位、文字只是不可见：按钮不变宽、这一行不重排，名称仍是「忽略」 */}
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={ignoreDraft} className={cn("ml-auto", four && "max-md:@max-[22rem]/draft:ml-0 md:@max-[25rem]/draft:ml-0")}>
          <span className={cn(busy === "ignore" && "opacity-0")}>忽略</span>
          {busy === "ignore" && <LoaderCircleIcon className="absolute inset-0 m-auto animate-spin" />}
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
  const pre = usePretranslate(text, sendLang, c.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const send = useSend(detail);
  const { set } = useWbParams();
  const buyer = useBuyer(c.id);
  const me = useMe();
  const resolveReply = (r: QuickReply, hasText: boolean) => quickReplyInsert(r, { target: translateTo, draftLang, hasText });
  const slash = useSlashReplies({ text, stage: detail.segment?.stage, resolve: resolveReply, onPicked: setDraftLang });
  const rule = mediaRule(c.shop.platform);
  const atts = useAttachments(c.id);
  // busy：这个会话有提交在等结果（含草稿卡的发送、忽略），期间不能再提交，字照常能写；sending：等的是这里发出的手工回复
  const busy = useSubmitting(c.id);
  const sending = busy === "reply";

  const max = detail.capabilities.maxTextLength;
  const length = Array.from(text).length;
  const over = length - max;
  const tiktok = c.shop.platform === "tiktok";
  const hasText = text.trim().length > 0;
  // 附件都上传完、没有上传失败的才能发：跳过某个附件会打乱发送顺序
  const attsReady = atts.list.every((a) => a.state === "ready" || a.state === "send_failed");
  const canSubmit = (hasText || atts.list.length > 0) && over <= 0 && busy === null && attsReady;

  /** 发文字：译文、草稿、重发去重沿用原规则；失败抛出，让后面的附件停下 */
  async function sendText() {
    const body = text.trim();
    // 这次提交有了结果（发出，或已存成失败气泡）：收走提交的这段字，这次改的草稿结束编辑。
    // 等结果期间输入框里改过内容（输入、快捷回复、改草稿），那是下一条，连同它的快捷回复语言都留着，不清、不接着发。
    // 清空或改成别的字后又写回同一句也是下一条，所以不能只比结果回来时的字，要从提交起盯着每一次写入。
    // 盯的是提交时所在会话存着的字：结果回来时可能已经切到别的会话，本函数里的 c.id、setText 仍指向提交的那个会话
    const reply = watchReply(c.id, body);
    const clearSent = () => {
      attempts.delete(c.id);
      if (editing) onDoneEditing();
      if (reply.edited()) return;
      setText("");
      setDraftLang(null);
    };
    const clientRequestId = attemptKey(c.id, me.data?.active.membershipId, body);
    try {
      // 停顿时已经翻好的译文随消息带上，服务端不再同步翻译；预翻译已发出还没返回时等它，最多 10 秒；
      // 没翻好（刚改字、失败、等满 10 秒）由服务端照旧翻译
      const translatedText = sendLang === "none" ? undefined : (pre.get(body, sendLang) ?? (await pre.wait(body, sendLang, PRETRANSLATE_WAIT_MS)));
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
      if (e instanceof ApiError && e.problem.extra?.messageId) clearSent();
      throw e;
    } finally {
      reply.stop();
    }
    clearSent();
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
    // 按钮和 ⌘ / Ctrl + Enter 都走这里。canSubmit 是本次渲染时的状态，beginSubmit 再按内存里的记录把一道关
    if (!canSubmit || !beginSubmit(c.id, "reply")) return;
    try {
      const byKey = new Map(atts.list.map((a) => [a.key, a]));
      await runPlan(sendPlan(hasText, atts.list.map((a) => a.key)), (step) => (step.kind === "text" ? sendText() : sendAttachment(byKey.get(step.key)!)));
    } finally {
      endSubmit(c.id);
    }
    // 发完接着写下一条：焦点还留在发送按钮上，或按钮禁用后掉到页面上，才交回回复框。
    // 等结果时已经去用别的控件（会话列表搜索、弹层、菜单）就留在那里，成功、失败都一样
    const active = document.activeElement;
    if (!active || active === document.body || active === sendRef.current) slash.inputRef.current?.focus();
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

  // 手机进了会话不挂底栏，回复框就在屏幕最底：下边距至少让出系统手势区，右下角的发送不落进去
  return (
    <div data-tour="wb-composer" data-guide-avoid className={cn(PANE_MEASURE, "@container/composer mt-1 mb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 rounded-xl border border-(--aui-border-strong) bg-card shadow-field has-[[aria-invalid=true]]:border-destructive has-[textarea:focus]:outline-2 has-[textarea:focus]:outline-offset-1 has-[textarea:focus]:outline-ring md:mb-4")}>
      <label htmlFor="wb-reply" className="sr-only">
        回复 {c.buyerName}
      </label>
      <Popover open={slash.open} onOpenChange={(o) => !o && slash.dismiss()}>
        {/* 浮层锚在文字区，向上弹出，不盖住下面的工具条；工具条和文字区共享外框 */}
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
              <p role="note" className="flex items-start gap-2 px-3 pt-2.5 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {detail.readOnlyNotice}
              </p>
            )}
            {/* 改草稿的状态条：浅青底一行，和上面的草稿卡同色。左右各缩进 6px、内侧再留 6px，小签与下面文字区的左缘对齐；
                高度等于关闭键（28px），和原来的一行提示同高，输入区不因此变高 */}
            {editing && (
              <p className="mx-1.5 mt-2 flex items-center gap-2 rounded-sm bg-(--semantic-color-dashboard-cyan-tint) ps-1.5 text-xs text-muted-foreground">
                <AiTag />
                <span className="min-w-0 [overflow-wrap:anywhere]">正在修改 AI 草稿，发送后记为「改后发送」</span>
                <Button variant="ghost" size="icon-xs" aria-label="不改了" onClick={onCancelEditing} className="ms-auto">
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
              // 写满 max-h（最多 10rem；矮屏不超过视口 22%，手机键盘弹起时视口更矮，取 18%）后在框内滚动，不显示滚动条（复用 globals.css 的 scroll-nav）。
              // 上下留白用外边距而不是内边距：内边距会随内容一起滚走，滚动时文字贴到盒子描边上。窄屏最矮一行半，宽屏留出三行
              className="scroll-nav my-2.5 max-h-[min(10rem,18dvh)] min-h-11 resize-none border-0 bg-transparent px-3 py-0 leading-6 shadow-none focus-visible:outline-none md:max-h-[min(10rem,22dvh)] @sm/composer:min-h-16"
            />
            {/* 粘贴或选择的图片、视频先放这里，和文字一起发：先文字，再按这里的顺序 */}
            <AttachmentStrip list={atts.list} locked={sending} onRemove={atts.remove} onRetryUpload={atts.retryUpload} />
            {/* 超限说明单独一行、右缘与文字区对齐，紧贴下面的工具条；窄屏工具条收起了字数，超限时这里仍说明 */}
            {over > 0 && (
              <p id="wb-reply-over" className="px-3 pb-2 text-right text-xs text-destructive tabular-nums">
                超出 {over.toLocaleString("en-US")} 字，最多 {max.toLocaleString("en-US")} 字
              </p>
            )}
          </div>
        </PopoverAnchor>
        <SlashRepliesContent slash={slash} />
      </Popover>
      {/* 工具条在文字区下方，发送在右下角（REQ-OPS-003）。有预览时右侧一组（预览、字数、发送）带固定的 flex-basis 参与换行：
          左侧工具加上这个宽度一行放不下，整组落到第二行并撑满；放得下就留在第一行，占剩余宽度。
          换不换行只看左侧工具（平台、优惠券、语言）和这个 basis，和翻译状态无关：等待、失败、重试中、成功四种状态下行数相同。
          工具条铺一层很浅的托盘底，和上面白底的文字区分成两块；下圆角比外框小 1px（外框的描边宽），底色不溢出外框 */}
      <div className={cn("flex items-center gap-1 rounded-b-[calc(var(--aui-radius-lg)_-_1px)] border-t bg-(--aui-subtle) px-3 py-1.5 max-md:py-0.5 @max-sm/composer:gap-0 @max-sm/composer:px-1 [&_[data-variant=ghost]]:text-muted-foreground", pre.state.status !== "idle" && "flex-wrap")}>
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
          <SelectContent
            // 焦点归还发生在下拉移除之后的下一个任务里。这期间用户已经点进别的控件（多半是回复框）就让焦点留在那里：
            // 抢回触发器会让回复框失焦，刚唤起的快捷回复候选跟着关掉。没人接手时焦点落在 body，照常还给触发器
            onCloseAutoFocus={(e) => {
              const active = document.activeElement;
              if (active && active !== document.body) e.preventDefault();
            }}
          >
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
        {/* basis 是留在第一行时失败说明仍能排成两行的宽度：半句「预翻译没成功，」7em（84px）+ 重试（约 36px）+ 字数（最宽「2,000 / 2,000」约 80px）
            + 发送（右移 4px 后占 28px）+ 间距 14px = 242px，留约 20px 给更长的字数和字体差异，取 16.5rem。
            触屏宽度重试和发送都是 44px，多 1.25rem。min-w-0：预览内容的固有宽度不参与换行判定，整组独占一行时也能收到容器宽 */}
        <div className={cn("flex items-center justify-end gap-1", pre.state.status === "idle" ? "flex-1" : "min-w-0 flex-[1_1_16.5rem] max-md:flex-[1_1_17.75rem]")}>
          {pre.state.status !== "idle" && <SendPreview key={pre.key} state={pre.state} lang={sendLang} retrying={pre.retrying} onRetry={pre.retry} />}
          <span className={cn("shrink-0 pl-1 text-xs whitespace-nowrap tabular-nums @max-sm/composer:hidden", over > 0 ? "font-medium text-destructive" : "text-muted-foreground")}>
            {length.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
          </span>
          {/* 触屏宽度按钮本身 44px：四周 4px 透明边框算进点按范围，墨色底只铺到边框以内（36px），圆角相应加 4px */}
          <Tip label="发送（⌘ / Ctrl + Enter）">
            <Button ref={sendRef} size="icon-sm" aria-label={sending ? "发送中" : "发送"} disabled={!canSubmit} onClick={submit} className="shrink-0 max-md:size-11 max-md:rounded-[calc(var(--semantic-radius-md)+4px)] max-md:border-4 max-md:bg-clip-padding max-md:shadow-none md:-mr-1">
              {sending ? <LoaderCircleIcon className="animate-spin" /> : <SendIcon />}
            </Button>
          </Tip>
        </div>
      </div>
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
        resolve={(r) => resolveReply(r, text.trim().length > 0)}
        onPick={(r) => {
          const v = resolveReply(r, text.trim().length > 0);
          recordReplyUse(r.id);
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
 * 工具栏里「将发送」的译文预览：单行截断，点开在浮层里看全文；翻译中、失败只给一句说明，失败时旁边有「重试」（只重新预翻译，不发送）。
 * 预览只占右侧一组里的剩余宽度（contain:inline-size，或同样效果的容器查询），自身内容不撑宽这一组：切换翻译状态时工具栏不挪位、不改行数。
 */
function SendPreview({ state, lang, retrying, onRetry }: { state: Exclude<Pretranslation, { status: "idle" }>; lang: string; retrying: boolean; onRetry: () => void }) {
  const label = <Tag>将发送</Tag>;
  // 键盘按了「重试」且焦点一直留在它上面：译文回来时这颗按钮卸下，焦点交给换上来的译文预览，Enter 看全文（A11Y-048）。
  // 鼠标、触屏按重试不聚焦它；等待期间焦点去了别处（回复框、发送）就留在那里，不接回来（INT-008）
  const handoff = useRef(false);
  const previewRef = useRef<HTMLButtonElement>(null);
  const done = state.status === "done";
  useLayoutEffect(() => {
    if (!done) return;
    if (handoff.current) previewRef.current?.focus();
    handoff.current = false;
  }, [done]);
  if (state.status !== "done") {
    const failed = state.status === "error";
    // 重试没返回时 state 是 pending：「重试」留在原处，键盘焦点不因按钮卸下而丢
    const retryable = failed || retrying;
    return (
      <span className={cn("@container/preview flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground", !retryable && "overflow-hidden")}>
        {/* 预览区不到 200px 时让出标签：标签 48px + 半句 84px + 重试（触屏 44px）+ 间距 12px 要 188px，
            不够宽还留着标签，半句会被挤成逐字换行。让出后说明分两行排完，两行 32px 不超过按钮行高，工具栏不增高 */}
        <Tag className={cn(retryable && "@max-[12.5rem]/preview:hidden")}>将发送</Tag>
        {/* 失败说明按整句的宽度占位，重试期间换成「翻译中…」时「重试」不挪位；放不下时在逗号后换行，不截断 */}
        <span className={cn("min-w-0", retryable ? "w-[13.5em] leading-4" : "truncate")}>
          {!failed && "翻译中…"}
          {/* 只有失败说明在播报区里，每失败一次读一次；「翻译中…」是过渡状态，不播报 */}
          <span role="status">
            {failed && (
              <>
                <span className="inline-block">预翻译没成功，</span>
                <span className="inline-block">发送时再翻译</span>
              </>
            )}
          </span>
        </span>
        {retryable && (
          // 重试期间用 aria-disabled：按钮仍可聚焦，再按不会多发请求（usePretranslate 的 retry 只在失败状态下生效）。
          // 鼠标、触屏按下不接走焦点：正在输入时光标留在回复框，手机键盘不收起
          <button
            type="button"
            aria-label="重试预翻译"
            aria-disabled={retrying || undefined}
            aria-busy={retrying || undefined}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              handoff.current = document.activeElement === e.currentTarget;
              onRetry();
            }}
            // 切到别的窗口时按钮仍是页面里的焦点元素，不算离开
            onBlur={(e) => {
              if (document.activeElement !== e.currentTarget) handoff.current = false;
            }}
            className="focus-ring inline-flex min-h-6 shrink-0 cursor-pointer items-center justify-center rounded-sm px-1.5 font-medium whitespace-nowrap text-(--semantic-color-text-link) aria-disabled:cursor-default aria-disabled:opacity-50 max-md:min-h-11 max-md:min-w-11"
          >
            重试
          </button>
        )}
      </span>
    );
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button ref={previewRef} type="button" className="focus-ring flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden rounded-sm text-left text-xs text-muted-foreground [contain:inline-size]">
          {label}
          <span lang={lang} className="truncate">
            {state.text}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="w-80 max-w-[calc(100vw-1.5rem)] text-sm">
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">将发送给买家的译文</p>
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
