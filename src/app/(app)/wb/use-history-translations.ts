"use client";

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { FaqRecord, MessageItem } from "@/contracts/conversations";
import { api } from "@/lib/api";

export function needsTranslation(m: MessageItem): boolean {
  if (m.senderRole === "buyer") return m.type === "text" && !!m.text?.trim() && m.translationSource !== "shopilot";
  if (m.senderRole !== "system" || m.payload.platformType !== "bundle_message") return false;
  const faq = m.payload.bundle as FaqRecord | undefined;
  return faq?.status === "ok" && !!faq.items?.some((x) => x.kind === "text" && x.id && x.text?.trim() && x.translationSource !== "shopilot");
}

type Page = { before: string; pending: Set<string>; timer?: number };
const DELAYS = [3000, 6000, 12000];

/** 最新消息由会话轮询更新。历史页按原游标合并回读，译完即停，最多回读三次。 */
export function useHistoryTranslations(id: string, setOlder: Dispatch<SetStateAction<MessageItem[]>>) {
  const pages = useRef(new Map<string, Page>());
  const sent = useRef(new Set<string>());
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    controller.current = ctrl;
    const history = pages.current;
    const requested = sent.current;
    return () => {
      ctrl.abort();
      for (const page of new Set(history.values())) window.clearTimeout(page.timer);
      history.clear();
      requested.clear();
    };
  }, [id]);

  const rememberPage = (before: string, messages: MessageItem[]) => {
    const page: Page = { before, pending: new Set() };
    for (const m of messages) if (needsTranslation(m) && !pages.current.has(m.id)) pages.current.set(m.id, page);
  };

  const translate = useCallback((ids: string[]) => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted) return;
    const url = `/api/v1/conversations/${id}`;
    const refresh = (page: Page, attempt: number) => {
      page.timer = window.setTimeout(async () => {
        if (signal.aborted) return;
        if (!document.hidden) {
          const data = await api.get<{ messages: MessageItem[] }>(`${url}?before=${page.before}`).catch(() => null);
          if (signal.aborted) return;
          if (data) {
            const fresh = new Map(data.messages.filter((m) => page.pending.has(m.id)).map((m) => [m.id, m]));
            for (const m of fresh.values()) if (!needsTranslation(m)) page.pending.delete(m.id);
            setOlder((prev) => prev.map((m) => fresh.get(m.id) ?? m));
          }
        }
        page.timer = undefined;
        if (page.pending.size && attempt + 1 < DELAYS.length) refresh(page, attempt + 1);
      }, DELAYS[attempt]);
    };
    const pending = ids.filter((mid) => !sent.current.has(mid));
    for (let i = 0; i < pending.length; i += 50) {
      const messageIds = pending.slice(i, i + 50);
      for (const mid of messageIds) sent.current.add(mid);
      void api.post<{ queued: number }>(`${url}/translations`, { messageIds }, undefined, undefined, signal).then(() => {
        if (signal.aborted) return;
        // queued 为 0 也可能是入站任务已排队或译文刚刚写回。
        for (const mid of messageIds) {
          const page = pages.current.get(mid);
          if (!page) continue;
          page.pending.add(mid);
          if (page.timer === undefined) refresh(page, 0);
        }
      }).catch(() => {
        // 失败保留平台译文，重新打开会话再尝试。
      });
    }
  }, [id, setOlder]);
  return { rememberPage, translate };
}
