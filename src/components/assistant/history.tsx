"use client";

// 助手的历史对话（DESIGN §8「悬浮助手」）：从左边滑到对话上面，对话本身不动（输入的字、滚动位置都在）。
// 删除一段、清空全部都在行内确认，不弹对话框（助手开在顶层，对话框会被它盖住）。
import { MessageSquareTextIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import type { AssistantChatSummary } from "@/contracts/assistant";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const when = (iso: string) => {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
};

export function History({
  chats,
  current,
  loading,
  error,
  onRetry,
  onPick,
  onDelete,
  onClearAll,
}: {
  chats: AssistantChatSummary[];
  current: string | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onPick: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState<string | "all" | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setPending(true);
    try {
      await f();
      setConfirm(null);
    } finally {
      setPending(false);
    }
  };
  if (loading)
    return (
      <div className="space-y-2 p-3" aria-busy="true" aria-label="正在加载历史对话">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-11 w-full rounded-md" />
        ))}
      </div>
    );
  if (error)
    return (
      <div className="grid justify-items-start gap-2 p-4 text-sm">
        <p className="text-muted-foreground">历史对话没加载出来。</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          再试一次
        </Button>
      </div>
    );
  if (!chats.length)
    return (
      <div className="grid justify-items-start gap-1 p-4">
        <MessageSquareTextIcon aria-hidden className="size-5 text-muted-foreground" />
        <p className="mt-1 text-sm font-medium">还没有历史对话</p>
        <p className="text-[0.8125rem] text-muted-foreground">问过的问题会留在这里，只有你自己看得到。</p>
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-2 [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]">
        {chats.map((c) =>
          confirm === c.id ? (
            <li key={c.id} className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-[0.8125rem]">
              <span className="min-w-0 flex-1 truncate">删掉「{c.title}」？</span>
              <Button size="xs" variant="ghost" onClick={() => setConfirm(null)} disabled={pending}>
                取消
              </Button>
              <Button size="xs" variant="destructive" onClick={() => run(() => onDelete(c.id))} disabled={pending} autoFocus>
                删除
              </Button>
            </li>
          ) : (
            <li key={c.id} className="group relative">
              <button
                type="button"
                onClick={() => onPick(c.id)}
                aria-current={c.id === current ? "true" : undefined}
                className={cn("state-layer focus-ring flex w-full items-center gap-2 rounded-md py-2.5 ps-3 pe-10 text-start text-sm", c.id === current && "bg-muted font-medium")}
              >
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(c.updatedAt)}</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirm(c.id)}
                aria-label={`删除「${c.title}」`}
                title="删除"
                className="state-layer focus-ring absolute end-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              >
                <Trash2Icon aria-hidden className="size-4" />
              </button>
            </li>
          ),
        )}
      </ul>
      <div className="shrink-0 border-t border-border p-2">
        {confirm === "all" ? (
          <div className="flex items-center gap-2 px-1 text-[0.8125rem]">
            <span className="flex-1">清空全部 {chats.length} 段对话？删了找不回。</span>
            <Button size="xs" variant="ghost" onClick={() => setConfirm(null)} disabled={pending}>
              取消
            </Button>
            <Button size="xs" variant="destructive" onClick={() => run(onClearAll)} disabled={pending} autoFocus>
              清空
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirm("all")}>
            <Trash2Icon aria-hidden />
            清空历史
          </Button>
        )}
      </div>
    </div>
  );
}
