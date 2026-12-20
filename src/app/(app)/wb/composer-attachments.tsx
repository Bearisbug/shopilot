"use client";

import { FilmIcon, LoaderCircleIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { UploadedFile } from "@/contracts/conversations";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, errorText, newKey } from "@/lib/api";
import type { MediaKind } from "@/lib/attachments";

/**
 * 输入框里待发送的附件。按会话放在页面内存里：切换会话再回来还在，刷新页面就没了（文件本身不进 sessionStorage）。
 * 加入时立即上传，发送时用上传得到的 fileId；requestKey 是这个附件的发送幂等键，结果未知后再点发送不会发两遍。
 */
export type Attachment = {
  key: string;
  kind: MediaKind;
  file: File;
  preview: string;
  requestKey: string;
  state: "uploading" | "ready" | "upload_failed" | "sending" | "send_failed";
  progress: number | null;
  fileId: string | null;
  error: string | null;
};

const store = new Map<string, Attachment[]>();
const listeners = new Set<() => void>();
const EMPTY: Attachment[] = [];
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

function patch(conversationId: string, key: string, change: Partial<Attachment>) {
  const list = store.get(conversationId);
  if (!list?.some((a) => a.key === key)) return;
  store.set(
    conversationId,
    list.map((a) => (a.key === key ? { ...a, ...change } : a)),
  );
  emit();
}

/** 用浏览器读视频的显示宽高（已按旋转信息转正），时间线按它占位；读不出或 3 秒内没读到就返回 null，照常上传 */
function videoSize(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const done = (size: { width: number; height: number } | null) => {
      clearTimeout(timer);
      v.removeAttribute("src");
      resolve(size);
    };
    const timer = setTimeout(() => done(null), 3000);
    v.muted = true;
    v.preload = "metadata";
    v.onloadedmetadata = () => done(v.videoWidth && v.videoHeight ? { width: v.videoWidth, height: v.videoHeight } : null);
    v.onerror = () => done(null);
    v.src = src;
  });
}

async function upload(conversationId: string, a: Attachment) {
  const form = new FormData();
  form.set("file", a.file);
  const size = a.kind === "video" ? await videoSize(a.preview) : null;
  if (size) {
    form.set("width", String(size.width));
    form.set("height", String(size.height));
  }
  const req =
    a.kind === "video"
      ? api.uploadWithProgress<UploadedFile>("/api/v1/files", form, (r) => patch(conversationId, a.key, { progress: r }))
      : api.upload<UploadedFile>("/api/v1/files", form);
  req.then(
    (up) => patch(conversationId, a.key, { state: "ready", fileId: up.id, progress: null, error: null }),
    (e) => patch(conversationId, a.key, { state: "upload_failed", progress: null, error: errorText(e) }),
  );
}

export function useAttachments(conversationId: string) {
  const list = useSyncExternalStore(subscribe, () => store.get(conversationId) ?? EMPTY, () => EMPTY);
  return {
    list,
    add(items: Array<{ file: File; kind: MediaKind }>) {
      const added: Attachment[] = items.map(({ file, kind }) => ({
        key: newKey(),
        kind,
        file,
        preview: URL.createObjectURL(file),
        requestKey: newKey(),
        state: "uploading",
        progress: kind === "video" ? 0 : null,
        fileId: null,
        error: null,
      }));
      store.set(conversationId, [...(store.get(conversationId) ?? []), ...added]);
      emit();
      added.forEach((a) => upload(conversationId, a));
    },
    remove(key: string) {
      const list = store.get(conversationId) ?? [];
      const gone = list.find((a) => a.key === key);
      if (!gone) return;
      URL.revokeObjectURL(gone.preview);
      store.set(
        conversationId,
        list.filter((a) => a.key !== key),
      );
      emit();
    },
    retryUpload(key: string) {
      const a = store.get(conversationId)?.find((x) => x.key === key);
      if (!a) return;
      patch(conversationId, key, { state: "uploading", progress: a.kind === "video" ? 0 : null, error: null });
      upload(conversationId, a);
    },
    set(key: string, change: Partial<Attachment>) {
      patch(conversationId, key, change);
    },
  };
}

const label = (a: Attachment, i: number) => `第 ${i + 1} 个附件：${a.kind === "image" ? "图片" : "视频"}`;

/** 文字区下方的附件条：按加入顺序排，上传中、上传失败、发送中、发送失败各有标记；没有附件时不渲染 */
export function AttachmentStrip({ list, locked, onRemove, onRetryUpload }: { list: Attachment[]; locked: boolean; onRemove: (key: string) => void; onRetryUpload: (key: string) => void }) {
  if (list.length === 0) return null;
  return (
    <ul aria-label="待发送的附件，按发送顺序排列" className="flex flex-wrap gap-2 px-3 pb-2">
      {list.map((a, i) => (
        <li key={a.key} className="relative size-14 shrink-0 overflow-hidden rounded-md border border-foreground/8 bg-muted">
          {a.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element -- 本地文件的 blob 地址，不经图片优化
            <img src={a.preview} alt={label(a, i)} className="size-full object-cover" />
          ) : (
            <>
              <video src={a.preview} muted playsInline preload="metadata" aria-label={label(a, i)} className="size-full object-cover" />
              {/* 视频标记垫一块深色底，画面再亮也看得清（和时间线里视频时长的小签同一做法） */}
              <span aria-hidden className="absolute bottom-0.5 start-0.5 grid size-5 place-items-center rounded-sm bg-(--semantic-color-surface-inverse)/70 text-(--semantic-color-text-on-inverse)">
                <FilmIcon className="size-3" />
              </span>
            </>
          )}
          {/* 状态盖在缩略图上，用面板色半透明底：上传中 70% 配主色字，失败 85% 配错误色图标，图片再亮再暗都看得清 */}
          {(a.state === "uploading" || a.state === "sending") && (
            <span role="status" className="absolute inset-0 flex items-center justify-center gap-1 bg-card/70 text-xs font-medium tabular-nums text-foreground">
              <LoaderCircleIcon aria-hidden className="size-4 animate-spin" />
              <span className={a.progress !== null && a.state === "uploading" ? undefined : "sr-only"}>
                {a.state === "sending" ? "发送中" : a.progress !== null ? `${Math.round(a.progress * 100)}%` : "上传中"}
              </span>
            </span>
          )}
          {(a.state === "upload_failed" || a.state === "send_failed") && (
            <Tooltip>
              <TooltipTrigger asChild>
                {a.state === "upload_failed" ? (
                  <button type="button" onClick={() => onRetryUpload(a.key)} aria-label={`${label(a, i)}上传失败，重新上传`} className="focus-ring absolute inset-0 flex cursor-pointer items-center justify-center bg-card/85 text-destructive">
                    <RotateCwIcon aria-hidden className="size-4" />
                  </button>
                ) : (
                  <span tabIndex={0} aria-label={`${label(a, i)}没有发出`} className="focus-ring absolute inset-x-0 bottom-0 border-t border-foreground/8 bg-card py-0.5 text-center text-xs font-medium text-destructive">
                    没发出
                  </span>
                )}
              </TooltipTrigger>
              <TooltipContent className="max-w-64">{a.state === "upload_failed" ? `上传失败，点一下重新上传：${a.error ?? ""}` : `没有发出，再点发送会从这里接着发：${a.error ?? ""}`}</TooltipContent>
            </Tooltip>
          )}
          <Button
            type="button"
            variant="secondary"
            size="icon-xs"
            aria-label={`移除${label(a, i)}`}
            disabled={locked}
            onClick={() => onRemove(a.key)}
            // 贴右上角留 2px：缩略图圆角 7px，这里取 5px（rounded-sm），两层圆角同心
            className="absolute top-0.5 end-0.5 size-5 rounded-sm bg-card/90 [&_svg]:size-3"
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}
