"use client";

import { SearchIcon, XIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

/** 打开全局对话框：写进 URL 的 ?dialog=（INT-020），不跳页 */
export function useDialogHref() {
  const pathname = usePathname();
  const params = useSearchParams();
  return (dialog: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("dialog", dialog);
    return `${pathname}?${next.toString()}`;
  };
}

const noop = () => () => {};
/** 快捷键提示跟随操作系统；服务端渲染时不知道系统，先不显示 */
export function useShortcutHint() {
  return useSyncExternalStore(
    noop,
    () => (/Mac|iPhone|iPad|iPod/.test(navigator.userAgent) ? "⌘K" : "Ctrl K"),
    () => null,
  );
}

/** ⌘K / Ctrl K 打开全局搜索 */
export function useSearchShortcut(onOpen: () => void, enabled = true) {
  const cb = useRef(onOpen);
  useEffect(() => {
    cb.current = onOpen;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        cb.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/**
 * 全局搜索框：回车跳到 /search?q=（短于 2 字也跳，由搜索页提示，REQ-SEARCH-001）。
 */
export function SearchForm({
  inputRef,
  className,
  onEscape,
  onLeave,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  className?: string;
  onEscape?: () => void;
  /** 焦点离开整个表单 */
  onLeave?: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // 只回显搜索页自己的 q；别的页面的 q 是页内筛选，不属于全局搜索
  const urlQ = pathname === "/search" ? (params.get("q") ?? "") : "";
  const [q, setQ] = useState(urlQ);
  const [syncedQ, setSyncedQ] = useState(urlQ);
  if (syncedQ !== urlQ) {
    setSyncedQ(urlQ);
    setQ(urlQ);
  }
  const shortcut = useShortcutHint();
  return (
    <form
      role="search"
      className={cn(
        "h-10 items-center gap-2 rounded-md text-muted-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-(--semantic-state-focus-ring)",
        "bg-card px-3",
        className,
      )}
      onSubmit={(e) => {
        e.preventDefault();
        const v = q.trim();
        if (v) router.push(`/search?q=${encodeURIComponent(v)}`);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onEscape?.();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onLeave?.();
      }}
    >
      <SearchIcon className="size-4 shrink-0 text-(--semantic-color-text-secondary)" />
      <input
        ref={inputRef}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="搜索买家、订单号、工单号、会话，回车查看结果"
        placeholder="搜索买家、订单号、工单号、会话，回车查看结果"
        className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-hidden pointer-coarse:text-base placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {q ? (
        <button
          type="button"
          aria-label="清除搜索"
          onClick={() => {
            setQ("");
            inputRef.current?.focus();
          }}
          className="state-layer focus-ring -mr-1.5 flex size-7 shrink-0 items-center justify-center rounded-sm text-(--semantic-color-text-secondary)"
        >
          <XIcon className="size-4" />
        </button>
      ) : (
        shortcut && <kbd className="hidden shrink-0 text-xs whitespace-nowrap sm:inline">{shortcut}</kbd>
      )}
    </form>
  );
}
