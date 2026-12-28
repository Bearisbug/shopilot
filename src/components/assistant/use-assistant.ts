"use client";

// 悬浮助手的对话状态（DESIGN §8「悬浮助手」）：当前对话、流式回答、停止生成、历史、评价。
// 状态挂在外壳里的助手组件上，换页不丢；没发出去的草稿按对话各存一份（INT-026）。
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import type { AssistantActionView, AssistantAttachmentView, AssistantChatDetail, AssistantChatList, AssistantEvent, AssistantQuota } from "@/contracts/assistant";
import { api, ApiError } from "@/lib/api";
import type { UiAttachment } from "./attachments";
import { pastedName, pickFiles } from "./pick";
import type { PageSnapshot } from "./snapshot";

export type UiTool = { id: string; name: string; label: string; status: "running" | "done" | "error"; note: string };
export type UiMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** 提问带上的页面：text 只在这次打开期间有（服务端不存页面文字） */
  page: { name: string; path: string; chars: number; text?: string; cut?: number } | null;
  attachments: AssistantAttachmentView[];
  tools: UiTool[];
  suggestions: string[];
  actions: AssistantActionView[];
  status: "streaming" | "stopping" | "done" | "stopped" | "failed" | null;
  feedback: "up" | "down" | null;
};

const NEW = "new";
const CHATS = ["assistant-chats"] as const;

export function useAssistant(enabled: boolean) {
  const qc = useQueryClient();
  const [chatId, setChatId] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [quota, setQuota] = useState<AssistantQuota | null>(null);
  const drafts = useRef(new Map<string, string>());
  // 待发的附件按对话各存一份（INT-026）；上传在后台跑，传完写回它所在的那份
  const [attached, setAttached] = useState<Map<string, UiAttachment[]>>(() => new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const live = useRef<{ answerId: string | null; abort: AbortController } | null>(null);
  const chats = useQuery({ queryKey: CHATS, queryFn: () => api.get<AssistantChatList>("/api/v1/assistant/chats"), enabled });
  const busy = messages.some((m) => m.status === "streaming" || m.status === "stopping");

  const patch = useCallback((id: string, f: (m: UiMessage) => UiMessage) => setMessages((ms) => ms.map((m) => (m.id === id ? f(m) : m))), []);

  const patchAttached = useCallback((key: string, f: (list: UiAttachment[]) => UiAttachment[]) => setAttached((m) => new Map(m).set(key, f(m.get(key) ?? []))), []);

  const upload = useCallback(
    async (key: string, a: UiAttachment) => {
      const form = new FormData();
      form.set("file", a.file!, a.name);
      const set = (p: Partial<UiAttachment>) => patchAttached(key, (list) => list.map((x) => (x.key === a.key ? { ...x, ...p } : x)));
      try {
        const res = await fetch("/api/v1/assistant/attachments", { method: "POST", credentials: "same-origin", body: form });
        const body = (await res.json().catch(() => null)) as (AssistantAttachmentView & { detail?: string }) | null;
        // 4xx 是文件本身的问题（类型、大小、读不出文字），重试也没用：不给重试
        if (!res.ok || !body) return set({ status: "error", error: body?.detail ?? "没传上，再试一次。", ...(res.status < 500 ? { file: undefined } : {}) });
        set({ status: "ready", view: body, error: undefined });
      } catch {
        set({ status: "error", error: "网络断了，再试一次。" });
      }
    },
    [patchAttached],
  );

  const draftKey = chatId ?? NEW;
  const attachments = attached.get(draftKey) ?? [];

  /** 粘贴、拖入、选择进来的文件：本地先挑一遍，挑中的马上上传 */
  const attach = useCallback(
    (files: File[]) => {
      const key = draftKey;
      const { take, notice } = pickFiles(files, attached.get(key) ?? []);
      setNotice(notice);
      const added = take.map((f): UiAttachment => {
        const name = pastedName(f);
        const image = /^image\/(png|jpeg|webp|gif)$/.test(f.type);
        return { key: crypto.randomUUID(), name, size: f.size, kind: image ? "image" : "file", preview: image ? URL.createObjectURL(f) : undefined, status: "uploading", file: f };
      });
      if (!added.length) return;
      patchAttached(key, (list) => [...list, ...added]);
      for (const a of added) void upload(key, a);
    },
    [attached, draftKey, patchAttached, upload],
  );

  const removeAttachment = useCallback(
    (k: string) => {
      const a = (attached.get(draftKey) ?? []).find((x) => x.key === k);
      patchAttached(draftKey, (list) => list.filter((x) => x.key !== k));
      setNotice(null);
      if (a?.view) void api.delete(`/api/v1/assistant/attachments/${a.view.id}`).catch(() => undefined);
    },
    [attached, draftKey, patchAttached],
  );

  const retryAttachment = useCallback(
    (k: string) => {
      const a = (attached.get(draftKey) ?? []).find((x) => x.key === k);
      if (!a?.file) return;
      patchAttached(draftKey, (list) => list.map((x) => (x.key === k ? { ...x, status: "uploading", error: undefined } : x)));
      void upload(draftKey, a);
    },
    [attached, draftKey, patchAttached, upload],
  );

  const send = useCallback(
    async (question: string, page: PageSnapshot | null, files: AssistantAttachmentView[] = []) => {
      if (live.current) return;
      const qid = `q-${crypto.randomUUID()}`;
      let aid = `a-${crypto.randomUUID()}`;
      const pageMeta = page ? { name: page.name, path: page.path, chars: page.chars, text: page.text, cut: page.cut } : null;
      setMessages((ms) => [
        ...ms,
        { id: qid, role: "user", text: question, page: pageMeta, attachments: files, tools: [], suggestions: [], actions: [], status: null, feedback: null },
        { id: aid, role: "assistant", text: "", page: null, attachments: [], tools: [], suggestions: [], actions: [], status: "streaming", feedback: null },
      ]);
      const abort = new AbortController();
      live.current = { answerId: null, abort };
      const fail = (text: string) => patch(aid, (m) => ({ ...m, text: m.text || text, status: m.text ? "stopped" : "failed" }));
      try {
        const res = await fetch("/api/v1/assistant/chat", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chatId: chatId ?? undefined,
            question,
            page: page ? { path: page.path, name: page.name, tab: page.tab, text: page.text, params: page.params } : { path: window.location.pathname + window.location.search, name: document.title.replace(/\s*·\s*Shopilot$/, ""), text: "", params: {} },
            attachments: files.map((f) => f.id),
          }),
          signal: abort.signal,
        });
        if (!res.ok || !res.body) {
          const p = (await res.json().catch(() => null)) as { detail?: string } | null;
          fail(p?.detail ?? "这次没答上来，再问一次试试。");
          return;
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
            const e = JSON.parse(buf.slice(0, nl)) as AssistantEvent;
            buf = buf.slice(nl + 1);
            if (e.type === "start") {
              live.current.answerId = e.answerId;
              const draft = drafts.current.get(chatId ?? NEW);
              if (!chatId && draft !== undefined) drafts.current.set(e.chatId, draft);
              if (!chatId) setAttached((m) => (m.has(NEW) ? new Map(m).set(e.chatId, m.get(NEW)!).set(NEW, []) : m));
              setChatId(e.chatId);
              setTitle(e.title);
              const local = aid;
              setMessages((ms) => ms.map((m) => (m.id === qid ? { ...m, id: e.questionId } : m.id === local ? { ...m, id: e.answerId } : m)));
              aid = e.answerId;
            } else if (e.type === "text") patch(aid, (m) => ({ ...m, text: m.text + e.delta }));
            else if (e.type === "tool")
              patch(aid, (m) => {
                const tool = { id: e.id, name: e.name, label: e.label, status: e.status, note: e.note };
                return { ...m, tools: m.tools.some((t) => t.id === e.id) ? m.tools.map((t) => (t.id === e.id ? tool : t)) : [...m.tools, tool] };
              });
            else if (e.type === "done") {
              patch(aid, (m) => ({ ...m, text: e.text ?? m.text.trimEnd(), status: e.status, suggestions: e.suggestions, actions: e.actions ?? [] }));
              setQuota(e.quota);
            } else if (e.type === "error") fail(e.message);
          }
        }
      } catch {
        // 停止生成兜底时主动断开，或网络断了：已写出的部分留着
        patch(aid, (m) => (m.status === "streaming" || m.status === "stopping" ? { ...m, status: m.text ? "stopped" : "failed", text: m.text || "连接断了，再问一次试试。" } : m));
      } finally {
        live.current = null;
        void qc.invalidateQueries({ queryKey: CHATS });
      }
    },
    [chatId, patch, qc],
  );

  /** 停止生成：先显示「正在停止」，服务端停下后流里回「已停止」；3 秒没回就直接断开 */
  const stop = useCallback(() => {
    const cur = live.current;
    if (!cur) return;
    setMessages((ms) => ms.map((m) => (m.status === "streaming" ? { ...m, status: "stopping" } : m)));
    const cut = setTimeout(() => cur.abort.abort(), 3000);
    if (!cur.answerId) {
      clearTimeout(cut);
      cur.abort.abort();
      return;
    }
    api
      .post<{ stopped: boolean }>(`/api/v1/assistant/messages/${cur.answerId}/stop`, {})
      .then((r) => {
        if (!r.stopped) {
          clearTimeout(cut);
          cur.abort.abort();
        }
      })
      .catch(() => {
        clearTimeout(cut);
        cur.abort.abort();
      });
  }, []);

  const newChat = useCallback(() => {
    if (live.current) return;
    setChatId(null);
    setTitle(null);
    setMessages([]);
    drafts.current.delete(NEW);
    setNotice(null);
  }, []);

  const openChat = useCallback(async (id: string) => {
    if (live.current) return;
    setLoadingChat(true);
    try {
      const d = await api.get<AssistantChatDetail>(`/api/v1/assistant/chats/${id}`);
      setChatId(d.id);
      setTitle(d.title);
      setNotice(null);
      setMessages(d.messages.map((m) => ({ ...m, tools: m.tools.map((t, i) => ({ id: `${m.id}-${i}`, name: t.name, label: t.label, status: t.ok ? "done" : "error", note: t.note })) })));
    } finally {
      setLoadingChat(false);
    }
  }, []);

  const removeChat = useCallback(
    async (id: string) => {
      await api.delete(`/api/v1/assistant/chats/${id}`);
      drafts.current.delete(id);
      if (id === chatId) newChat();
      await qc.invalidateQueries({ queryKey: CHATS });
    },
    [chatId, newChat, qc],
  );

  const clearAll = useCallback(async () => {
    await api.delete("/api/v1/assistant/chats");
    drafts.current.clear();
    newChat();
    await qc.invalidateQueries({ queryKey: CHATS });
  }, [newChat, qc]);

  const rate = useCallback(
    async (id: string, feedback: "up" | "down" | null) => {
      const before = messages.find((m) => m.id === id)?.feedback ?? null;
      patch(id, (m) => ({ ...m, feedback }));
      try {
        await api.post(`/api/v1/assistant/messages/${id}/feedback`, { feedback });
      } catch (e) {
        patch(id, (m) => ({ ...m, feedback: before }));
        throw e instanceof ApiError ? e : new Error("没记上，再点一次试试。");
      }
    },
    [messages, patch],
  );

  /** 确认或取消一张卡；执行成了，页面上的数据跟着刷新 */
  const decide = useCallback(
    async (messageId: string, actionId: string, decision: "confirm" | "cancel") => {
      const next = await api.post<AssistantActionView>(`/api/v1/assistant/actions/${actionId}/${decision}`, {});
      patch(messageId, (m) => ({ ...m, actions: m.actions.map((a) => (a.id === next.id ? next : a)) }));
      if (next.status === "done") void qc.invalidateQueries();
      return next;
    },
    [patch, qc],
  );

  return {
    chatId,
    title,
    messages,
    busy,
    loadingChat,
    quota: quota ?? chats.data?.quota ?? null,
    chats: chats.data?.items ?? [],
    chatsLoading: chats.isPending && enabled,
    chatsError: chats.isError,
    refetchChats: chats.refetch,
    draft: drafts.current.get(draftKey) ?? "",
    setDraft: (v: string) => drafts.current.set(draftKey, v),
    draftKey,
    attachments,
    attach,
    removeAttachment,
    retryAttachment,
    /** 发出去后清空这段对话待发的附件（预览地址一起释放） */
    clearAttachments: () => {
      for (const a of attachments) if (a.preview) URL.revokeObjectURL(a.preview);
      patchAttached(draftKey, () => []);
    },
    notice,
    setNotice,
    send,
    stop,
    newChat,
    openChat,
    removeChat,
    clearAll,
    rate,
    decide,
  };
}
