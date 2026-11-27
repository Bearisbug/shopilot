"use client";

// 会话内搜索（REQ-CONV-017、API-CONV-020）：会话头下方的搜索栏。命中从新到旧，先跳到最新一处；
// 回车或「更早一处」往旧翻，Shift+回车或「更新一处」往新翻，首尾循环。跳转与加载更早消息由对话栏执行（onJump）。
import { useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MessageSearchResult } from "@/contracts/conversations";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";

/** 停止输入这么久后才发起搜索 */
const DEBOUNCE_MS = 200;

export function ConversationSearch({
  conversationId,
  revealing,
  onJump,
  onQuery,
  onClose,
}: {
  conversationId: string;
  /** 正在往前加载更早的消息去找目标 */
  revealing: boolean;
  onJump: (messageId: string) => void;
  /** 生效的关键词（停顿后）：对话栏据此给命中的字标色 */
  onQuery: (q: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // 当前第几处只对这一份结果有效：结果换了就回到最新一处（下标 0）
  const [pos, setPos] = useState<{ data: MessageSearchResult | undefined; index: number }>({ data: undefined, index: 0 });
  const composing = useRef(false);

  // 输入法组字期间不发起搜索，组字完成后按最终文字搜
  useEffect(() => {
    if (composing.current) return;
    const t = window.setTimeout(() => setQ(text.trim()), DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [text]);
  useEffect(() => onQuery(q), [q, onQuery]);

  const search = useQuery({
    queryKey: ["conversation-search", conversationId, q],
    queryFn: () => api.get<MessageSearchResult>(`/api/v1/conversations/${conversationId}/messages/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    staleTime: 0,
    gcTime: 0,
  });
  const items = search.data?.items ?? [];
  const index = pos.data === search.data ? pos.index : 0;

  // 新关键词的结果到了：跳到最新的一处
  useEffect(() => {
    const first = search.data?.items[0]?.id;
    if (first) onJump(first);
    // 只在结果换了时跳；onJump 每次渲染都是新函数
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.data]);

  const step = (dir: 1 | -1) => {
    if (!items.length) return;
    const next = (index + dir + items.length) % items.length;
    setPos({ data: search.data, index: next });
    onJump(items[next].id);
  };

  // 状态区只放结果文字（读屏播报）；加载转圈放在状态区外，过渡态不播报（A11Y-037）
  const loading = Boolean(q) && search.isPending;
  const status = !q || search.isPending ? null : search.isError ? (
    <span className="flex items-center gap-1.5 text-destructive">
      <span className="max-w-40 truncate">{errorText(search.error)}</span>
      <Button variant="outline" size="xs" onClick={() => search.refetch()}>
        重试
      </Button>
    </span>
  ) : items.length === 0 ? (
    "没有找到"
  ) : revealing ? (
    "正在加载更早的消息…"
  ) : (
    <span className="tabular-nums">
      第 {index + 1} 处，共 {search.data!.total} 处{search.data!.total > items.length ? `（可跳最新 ${items.length} 处）` : ""}
    </span>
  );

  return (
    <search className="flex shrink-0 items-center gap-1.5 border-b border-border px-4 py-2">
      <InputGroup className="min-w-0 flex-1">
        <InputGroupAddon>
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={(e) => {
            composing.current = false;
            setText(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            // 输入法组字时的回车是选词、Esc 是取消组字（INT-023）
            const composingKey = e.nativeEvent.isComposing || e.keyCode === 229;
            if (e.key === "Enter") {
              e.preventDefault();
              if (!composingKey) step(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape" && !composingKey) {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="搜消息、译文或订单号"
          aria-label="在会话中搜索"
          enterKeyHint="search"
        />
      </InputGroup>
      {loading && <Spinner className="size-3.5 shrink-0 text-muted-foreground" />}
      <span role="status" className="shrink-0 text-xs whitespace-nowrap text-muted-foreground empty:hidden">
        {status}
      </span>
      <Button variant="ghost" size="icon-sm" aria-label="更早一处（回车）" disabled={items.length < 2} onClick={() => step(1)}>
        <ChevronUpIcon />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="更新一处（Shift + 回车）" disabled={items.length < 2} onClick={() => step(-1)}>
        <ChevronDownIcon />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="关闭搜索（Esc）" onClick={onClose}>
        <XIcon />
      </Button>
    </search>
  );
}
