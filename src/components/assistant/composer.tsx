"use client";

// 助手的输入区（DESIGN §8「悬浮助手」）：带不带这页是输入区里一个可去掉的条目（GAI-006）；发送和停止在同一个位置（GAI-002）。
// Enter 发送、Shift+Enter 换行，输入法选词时不发送；输入框随内容长高，到 5 行后内部滚动。
// 附件：回形针选文件、在输入框里粘贴（截图）、拖进窗口（见 assistant.tsx）；待发的附件列在输入框上方，都传好了才能发。
import { ArrowUpIcon, FileTextIcon, PaperclipIcon, PlusIcon, SquareIcon, XIcon } from "lucide-react";
import { forwardRef, useRef, useState } from "react";
import { ASSISTANT_LIMIT, type AssistantAttachmentView, type AssistantQuota } from "@/contracts/assistant";
import { cn } from "@/lib/utils";
import { ACCEPT, AttachmentTray, type UiAttachment } from "./attachments";

type Props = {
  draftKey: string;
  draft: string;
  onDraft: (v: string) => void;
  pageName: string;
  withPage: boolean;
  onWithPage: (v: boolean) => void;
  busy: boolean;
  stopping: boolean;
  quota: AssistantQuota | null;
  attachments: UiAttachment[];
  /** 附件被挑掉、超限时的一句提示 */
  notice: string | null;
  onAttach: (files: File[]) => void;
  onRemoveAttachment: (key: string) => void;
  onRetryAttachment: (key: string) => void;
  onSend: (question: string, attachments: AssistantAttachmentView[]) => void;
  onStop: () => void;
};

export const Composer = forwardRef<HTMLTextAreaElement, Props>(function Composer(p, ref) {
  // 换对话时用 key 重建，草稿从各自那份恢复
  return <ComposerInner key={p.draftKey} {...p} innerRef={ref} />;
});

function ComposerInner(p: Props & { innerRef: React.ForwardedRef<HTMLTextAreaElement> }) {
  const { draft, onDraft, pageName, withPage, onWithPage, busy, stopping, quota, attachments, notice, onAttach, onSend, onStop, innerRef } = p;
  const [text, setText] = useState(draft);
  const picker = useRef<HTMLInputElement>(null);
  const left = quota ? Math.min(quota.member.limit - quota.member.used, quota.merchant.limit - quota.merchant.used) : null;
  const out = left !== null && left <= 0;
  const uploading = attachments.some((a) => a.status === "uploading");
  const ready = attachments.flatMap((a) => (a.status === "ready" && a.view ? [a.view] : []));
  const failed = attachments.some((a) => a.status === "error");
  const canSend = !busy && !out && !uploading && !failed && (text.trim().length > 0 || ready.length > 0);
  const submit = () => {
    if (!canSend) return;
    onSend(text.trim(), ready);
    setText("");
    onDraft("");
  };
  return (
    <div className="shrink-0 border-t border-border px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="rounded-(--semantic-radius-lg) border border-(--aui-border-strong) bg-card shadow-field focus-ring is-field [--nest-outer:var(--semantic-radius-lg)]">
        <AttachmentTray items={attachments} onRemove={p.onRemoveAttachment} onRetry={p.onRetryAttachment} />
        <div className="flex items-center gap-1 px-2 pt-2">
          {withPage ? (
            <span className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-nest-1 bg-muted ps-2 pe-0.5 text-xs text-foreground">
              <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">带上这页：{pageName}</span>
              <button
                type="button"
                onClick={() => onWithPage(false)}
                aria-label={`不带上「${pageName}」`}
                title="这次不带上页面内容"
                className="state-layer focus-ring grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground pointer-coarse:size-8"
              >
                <XIcon aria-hidden className="size-3.5" />
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => onWithPage(true)} className="state-layer focus-ring inline-flex h-7 items-center gap-1 rounded-nest-1 px-2 text-xs text-muted-foreground pointer-coarse:h-9">
              <PlusIcon aria-hidden className="size-3.5" />
              带上这页
            </button>
          )}
        </div>
        <div className="flex items-end gap-2 p-2 pt-1">
          <textarea
            ref={innerRef}
            value={text}
            rows={1}
            maxLength={ASSISTANT_LIMIT.questionChars}
            aria-label="问助手"
            placeholder={withPage ? "问问这页的事，或者让我查数据" : "问点什么"}
            onPaste={(e) => {
              // 截图粘进来当附件；同时带着文字的（比如从表格复制的单元格）照常粘文字
              const files = [...e.clipboardData.files];
              if (!files.length || e.clipboardData.getData("text/plain").trim()) return;
              e.preventDefault();
              onAttach(files);
            }}
            onChange={(e) => {
              setText(e.target.value);
              onDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className="field-sizing-content max-h-[calc(5lh+0.5rem)] min-h-9 flex-1 resize-none bg-transparent px-1 py-1.5 text-base leading-6 outline-none placeholder:text-muted-foreground md:text-sm"
          />
          <input
            ref={picker}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              onAttach([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => picker.current?.click()}
            aria-label="附上图片或文件"
            title="附上图片或文件（也可以粘贴截图、拖进来）"
            className="state-layer focus-ring grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground"
          >
            <PaperclipIcon aria-hidden className="size-4.5" />
          </button>
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              disabled={stopping}
              aria-label={stopping ? "正在停止" : "停止生成"}
              title={stopping ? "正在停止" : "停止生成"}
              className="state-layer focus-ring grid size-9 shrink-0 place-items-center rounded-full bg-foreground text-background disabled:opacity-60"
            >
              <SquareIcon aria-hidden className="size-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!canSend}
              aria-label="发送"
              title={uploading ? "附件还在上传" : failed ? "先去掉没传上的附件" : "发送（Enter）"}
              className={cn("state-layer focus-ring grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40")}
            >
              <ArrowUpIcon aria-hidden className="size-4" />
            </button>
          )}
        </div>
      </div>
      <p className={cn("mt-1.5 px-1 text-xs text-muted-foreground", (notice || failed) && !out && "text-(--semantic-color-feedback-warning)")} aria-live="polite">
        {notice && !out
          ? notice
          : failed && !out
            ? "有附件没传上，去掉或重试后再发。"
            : out
          ? quota && quota.member.used >= quota.member.limit
            ? `今天的 ${quota.member.limit} 次提问用完了，明天再来。`
            : `这个月全商户的提问次数用完了，下个月 1 号恢复。`
          : left !== null && left <= 10
            ? `今天还能问 ${left} 次`
            : "要改数据的操作，都等你点确认才执行"}
      </p>
    </div>
  );
}
