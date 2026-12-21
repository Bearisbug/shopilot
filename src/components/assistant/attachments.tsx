"use client";

// 助手的附件（DESIGN §8「悬浮助手」附件）：输入框上方一排待发的附件，图片是缩略图、其余是文件卡，各带删除；上传中、失败（可重试）都写在卡上（GAI-006）。
// 已发出的提问上方照样列出所带的附件，点开看图或下载。长文件名省略号放在扩展名前（I18N-009）。结构参考 Mimicset ai-chat-kit 的 composer/attachments。
import { FileIcon, FileImageIcon, FileJsonIcon, FileSpreadsheetIcon, FileTextIcon, XIcon } from "lucide-react";
import { ASSISTANT_FILE_TYPES, assistantExt, type AssistantAttachmentView } from "@/contracts/assistant";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { formatSize } from "./pick";

/** 输入框里的一个附件：先在本地显示，上传好后带上服务端给的 view */
export type UiAttachment = {
  key: string;
  name: string;
  size: number;
  kind: "image" | "file";
  /** 图片的本地预览地址（object URL） */
  preview?: string;
  status: "uploading" | "ready" | "error";
  error?: string;
  file?: File;
  view?: AssistantAttachmentView;
};

export const ACCEPT = Object.keys(ASSISTANT_FILE_TYPES)
  .map((e) => `.${e}`)
  .join(",");

const nf = new Intl.NumberFormat("zh-CN");

function Glyph({ name, className }: { name: string; className?: string }) {
  const ext = assistantExt(name);
  const Icon = ext === "xlsx" || ext === "xls" || ext === "csv" ? FileSpreadsheetIcon : ext === "json" ? FileJsonIcon : ext && ASSISTANT_FILE_TYPES[ext].kind === "image" ? FileImageIcon : ext ? FileTextIcon : FileIcon;
  return <Icon aria-hidden className={className} />;
}

/** 文件名：主干截断、扩展名完整留着 */
function Name({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  return (
    <span className="flex min-w-0 text-xs font-medium text-foreground" title={name}>
      <span className="truncate">{stem}</span>
      <span className="shrink-0">{ext}</span>
    </span>
  );
}

const kindLabel = (name: string) => {
  const ext = assistantExt(name);
  return ext ? ASSISTANT_FILE_TYPES[ext].label : "文件";
};

/** 输入框上方待发的附件 */
export function AttachmentTray({ items, onRemove, onRetry }: { items: UiAttachment[]; onRemove: (key: string) => void; onRetry: (key: string) => void }) {
  if (!items.length) return null;
  const remove = (a: UiAttachment) => (
    <button
      type="button"
      onClick={() => onRemove(a.key)}
      aria-label={`去掉「${a.name}」`}
      title="去掉"
      className="state-layer focus-ring absolute -end-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-border bg-popover text-muted-foreground shadow-sm pointer-coarse:size-7"
    >
      <XIcon aria-hidden className="size-3" />
    </button>
  );
  return (
    <ul className="flex flex-wrap gap-2 px-2 pt-2.5" aria-label="要附上的文件">
      {items.map((a) =>
        a.kind === "image" && a.preview && a.status !== "error" ? (
          <li key={a.key} className="relative">
            <div className="relative size-14 overflow-hidden rounded-nest-1 bg-muted ring-1 ring-border" title={a.name}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 本地预览的 object URL */}
              <img src={a.preview} alt={a.name} className={cn("size-full object-cover", a.status !== "ready" && "opacity-50")} />
              {a.status === "uploading" && (
                <span className="absolute inset-0 grid place-items-center">
                  <Spinner aria-label={`正在上传「${a.name}」`} className="size-4" />
                </span>
              )}
            </div>
            {remove(a)}
          </li>
        ) : (
          <li key={a.key} className={cn("relative max-w-full", a.status === "error" ? "w-full" : "w-44")}>
            <div className={cn("flex min-h-14 items-center gap-2 rounded-nest-1 bg-muted py-2 ps-2 pe-3 ring-1 ring-border", a.status === "error" && "ring-(--semantic-color-feedback-warning)")}>
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-card text-muted-foreground">{a.status === "uploading" ? <Spinner aria-label={`正在读「${a.name}」`} className="size-4" /> : <Glyph name={a.name} className="size-4" />}</span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <Name name={a.name} />
                {a.status === "error" ? (
                  <span className="flex min-w-0 items-start gap-1 text-xs text-(--semantic-color-feedback-warning)">
                    <span className="line-clamp-2" title={a.error}>
                      {a.error ?? "没传上"}
                    </span>
                    {a.file && (
                      <button type="button" onClick={() => onRetry(a.key)} className="focus-ring shrink-0 rounded-sm font-medium text-foreground underline-offset-2 hover:underline">
                        重试
                      </button>
                    )}
                  </span>
                ) : (
                  <span className="truncate text-xs text-muted-foreground">{a.status === "uploading" ? "正在读取…" : `${kindLabel(a.name)} · ${formatSize(a.size)}`}</span>
                )}
              </span>
            </div>
            {remove(a)}
          </li>
        ),
      )}
    </ul>
  );
}

/** 已发出的提问所带的附件：图片点开看大图，文件点了下载；超出上限没带给助手的写明 */
export function SentAttachments({ items }: { items: AssistantAttachmentView[] }) {
  if (!items.length) return null;
  return (
    <ul className="flex max-w-[85%] flex-wrap justify-end gap-1.5" aria-label="附件">
      {items.map((a) =>
        a.kind === "image" ? (
          <li key={a.id}>
            <a href={a.url} target="_blank" rel="noopener" title={`${a.name}（在新标签页打开）`} className="focus-ring block size-20 overflow-hidden rounded-nest-1 bg-muted ring-1 ring-border">
              {/* eslint-disable-next-line @next/next/no-img-element -- 本人附件，接口按登录态鉴权 */}
              <img src={a.url} alt={a.name} loading="lazy" className="size-full object-cover" />
            </a>
          </li>
        ) : (
          <li key={a.id} className="w-48 max-w-full">
            <a href={a.url} download={a.name} title={`下载「${a.name}」`} className="state-layer focus-ring flex h-12 items-center gap-2 rounded-nest-1 bg-muted ps-2 pe-3 ring-1 ring-border">
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-card text-muted-foreground">
                <Glyph name={a.name} className="size-4" />
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5 text-start">
                <Name name={a.name} />
                <span className="truncate text-xs text-muted-foreground">{a.cut > 0 ? `只带了前 ${nf.format(a.chars - a.cut)} 字` : `${kindLabel(a.name)} · ${formatSize(a.size)}`}</span>
              </span>
            </a>
          </li>
        ),
      )}
    </ul>
  );
}
