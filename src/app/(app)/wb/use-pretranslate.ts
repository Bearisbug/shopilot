"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { canPretranslate, pretranslateKey, rememberTranslation } from "@/lib/pretranslate";

const DEBOUNCE_MS = 800;

export type Pretranslation = { status: "idle" } | { status: "pending" } | { status: "done"; text: string } | { status: "error" };

/** 已发出、还没返回的预翻译；keep 为 true 时发送在等它，文字变了、输入框卸下也不取消 */
type InFlight = { promise: Promise<string | undefined>; keep: boolean };

// 在途的请求按「会话 + 目标语言 + 文字」记在页面内存里，返回或取消后删掉。记在组件之外：输入框随会话切换卸下、回来时重新挂上，
// 发送在等的那次请求仍找得到，重新挂上的输入框沿用它；别的会话写同一段字各发各的
const inflight = new Map<string, InFlight>();
const flightKey = (conversationId: string, key: string) => `${conversationId}\u0000${key}`;

/**
 * 客服停止输入 800 ms 后预先翻译当前文字（API-CONV-012），结果按「文字 + 目标语言」缓存。
 * 文字或语言一变，上一次的请求取消；陈旧响应按键入缓存，不会顶替当前文字的结果。
 * 只在首尾增减空白不算变：在途的请求、已有的译文、失败说明和「重试」都沿用，不另发请求。
 * 失败和重试只属于产生它的那一段停留（文字和语言都没变的连续时间）：文字、语言一变或切到不翻译就不再显示，
 * 改回原文算新的一段，照常等 800 ms 重新预翻译，state 只反映这一次请求。
 * 例外：发送正在等的那次请求还没返回时改回原文，新的一段沿用这次请求，它的成功、失败就是这一段的结果，同一段文字、同一语言在途的始终只有一份。
 * 输入框切到别的会话时卸下、回到 conversationId 这个会话时重新挂上，缓存、失败说明都从头开始，这条例外照旧：
 * 发送还在等的那次请求没返回，重新挂上的输入框同样沿用它，不另发。
 * get() 给发送用：命中就随消息带上译文，服务端不再同步翻译。
 * wait() 也给发送用：这段文字的预翻译已发出、还没返回时等它，最多 ms 毫秒；没有在途的、失败或等超时返回 undefined。
 * retry() 给失败说明旁的「重试」用：当前文字的预翻译失败后，按一次对同一段文字、同一语言再发一次，不等防抖；
 * 没失败或正在重试时不做事。重试没返回期间 state 是 pending、retrying 为 true。
 */
export function usePretranslate(
  text: string,
  lang: string,
  conversationId: string,
): {
  key: string;
  state: Pretranslation;
  get: (text: string, lang: string) => string | undefined;
  wait: (text: string, lang: string, ms: number) => Promise<string | undefined>;
  retry: () => void;
  retrying: boolean;
} {
  const [cache, setCache] = useState<Map<string, string>>(() => new Map());
  // 请求发出的文字和缓存键是同一段去掉首尾空白的字：只在首尾增减空白时两者都不变，下面的 effect 不重跑
  const source = text.trim();
  const key = pretranslateKey(text, lang);
  const flight = flightKey(conversationId, key);
  const active = canPretranslate(text, lang);
  const cached = cache.has(key);
  // 一段停留：键不变的连续时间，每段一个新对象。失败和重试都记所属的那一段，键一变（改回原文也算）就和当前这段对不上，不用逐个清
  const [stay, setStay] = useState({ key });
  if (stay.key !== key) setStay({ key });
  const [failed, setFailed] = useState<{ key: string } | null>(null);
  // 最近一次「重试」所属的停留。每按一次换一个新对象，让下面的 effect 对同一段文字再跑一遍；请求、取消、缓存都走 effect 原有的那一套
  const [retried, setRetried] = useState<{ stay: { key: string } } | null>(null);
  const skipDebounce = useRef(false);

  useEffect(() => {
    // 只有紧跟「重试」的这一遍不等防抖
    const delay = skipDebounce.current ? 0 : DEBOUNCE_MS;
    skipDebounce.current = false;
    if (!active || cached) return;
    // 这一遍收场后（文字、语言变了，或又按了重试）请求不再代表当前状态。发送在等的请求不会取消，它之后失败不能记成当前的失败
    let live = true;
    // 译文按键记进这个输入框的缓存；已经记着同一条就不动
    const remember = (translation: string) =>
      setCache((prev) => {
        if (prev.get(key) === translation) return prev;
        const next = new Map(prev);
        rememberTranslation(next, key, translation);
        return next;
      });
    // 发送在等的请求还没返回，输入框清空或改成别的字后又写回同一段文字、同一语言，或输入框卸下后在同一会话重新挂上：
    // 沿用这一个，不等防抖、不另发。译文回来时记进现在这个输入框的缓存，发出请求的输入框可能已经卸下、它记的那份这里读不到；
    // 失败记到现在这段停留上，照常显示说明和「重试」
    const held = inflight.get(flight);
    if (held?.keep) {
      void held.promise.then((translation) => {
        if (translation !== undefined) remember(translation);
        else if (live) setFailed(stay);
      });
      return () => {
        live = false;
      };
    }
    const ctrl = new AbortController();
    let entry: InFlight | null = null;
    const timer = setTimeout(() => {
      const promise = api
        .post<{ text: string }>("/api/v1/translate", { text: source, target: lang }, undefined, 15_000, ctrl.signal)
        .then(
          (r) => {
            if (ctrl.signal.aborted) return undefined;
            remember(r.text);
            return r.text;
          },
          () => {
            if (live) setFailed(stay);
            return undefined;
          },
        )
        .finally(() => {
          if (inflight.get(flight) === entry) inflight.delete(flight);
        });
      entry = { promise, keep: false };
      inflight.set(flight, entry);
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
      if (!entry?.keep) ctrl.abort();
    };
    // 依赖「当前键有没有译文」而不是整份缓存：别的文字的译文晚到，不打断当前这次请求
  }, [active, cached, key, flight, source, lang, stay, retried]);

  const get = useCallback((t: string, l: string) => cache.get(pretranslateKey(t, l)), [cache]);
  const wait = useCallback(
    (t: string, l: string, ms: number) => {
      const entry = inflight.get(flightKey(conversationId, pretranslateKey(t, l)));
      if (!entry) return Promise.resolve(undefined);
      entry.keep = true;
      return Promise.race([entry.promise, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);
    },
    [conversationId],
  );
  const retry = useCallback(() => {
    if (failed !== stay) return;
    skipDebounce.current = true;
    setFailed(null);
    setRetried({ stay });
  }, [failed, stay]);
  const done = cache.get(key);
  const state: Pretranslation = !active ? { status: "idle" } : done !== undefined ? { status: "done", text: done } : failed === stay ? { status: "error" } : { status: "pending" };
  return { key, state, get, wait, retry, retrying: state.status === "pending" && retried?.stay === stay };
}
