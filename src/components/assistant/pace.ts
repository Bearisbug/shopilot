"use client";

// 回答匀速出字（移植自 Mimicset AI chat 模板 stream-text.tsx 的 usePace）：收到的字先放进小缓冲，按收到的速度匀速放出，
// 网络一阵快一阵慢也不会一顿一顿；模型写完后剩下的半秒内放完。打开时已经写完的回答（历史对话）和系统要求减少动效时直接整段显示。
// 按 Intl.Segmenter 分词，中文也是一个词一个词出。
import { useEffect, useRef, useState } from "react";

/** 速度缓到新速度用的秒数 */
const EASE = 0.1;
/** 每秒至少出几个词，停顿前最后几个词不会爬 */
const MIN = 12;
/** 写完后剩下的在几秒内放完 */
const FINISH = 0.5;

/**
 * released 是已经放出的文字；writing 直到最后一个词放出为止；waiting 是模型停顿、手上的词都已放完。
 * delay 是字落后模型的秒数：越长越能抹平网络抖动，越短越早开始。
 */
export function usePace(text: string, streaming: boolean, delay = 0.4) {
  // 第一次显示时已经写完，或不要动效：不逐字出
  const [instant] = useState(() => !streaming || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches));
  // 已切好的词：同一段文字变长时从最后一个词接着切
  const [kept, keep] = useState(NO_WORDS);
  const grown = instant || kept.text === text ? kept : grow(kept, text);
  const { list, ends } = grown;
  // 还在写时最后一个词可能没写完，等它后面的字；已经以空格或标点（不是小数点）结尾的除外
  const closed = /(?:\s|[,!?;:，。！？；：、)）」』”]|(?<!\d)\.)$/u.test(text.slice(-2));
  // 已经能放的词一直能放：后面的字接上它（「116 」再来「|」成「116 |」）后不再以空格结尾，收回会让它消失再淡入一次
  const ready = Math.max(grown.ready, streaming && !closed ? Math.max(0, list.length - 1) : list.length);
  if (!instant && (grown !== kept || ready !== kept.ready)) keep({ ...grown, ready });

  const [shown, setShown] = useState(0);
  const hold = Number.isFinite(delay) && delay > 0 ? delay : 0.4;
  // 整段回答一个循环：新词只挪目标，时钟和速度接着走
  const loop = useRef({ progress: 0, ready: 0, streaming, hold, speed: 0, finish: 0, last: 0, frame: 0 });

  useEffect(() => {
    if (instant) return;
    const run = loop.current;
    Object.assign(run, { ready, streaming, hold, progress: Math.min(run.progress, ready) });
    // 模型写完后，剩下的按原速度放，超过 FINISH 秒就加快
    run.finish = streaming ? 0 : run.finish || Math.max(run.speed, (ready - run.progress) / FINISH, MIN);
    if (run.frame) return;
    if (run.progress >= ready) return setShown(Math.floor(ready));
    run.last = performance.now();
    const tick = () => {
      const now = performance.now();
      const seconds = Math.max(0, now - run.last) / 1000;
      run.last = now;
      if (run.streaming) {
        // 手上的词在 hold 秒内放完：进多少出多少，速度就稳在模型的速度上
        const left = run.ready - run.progress;
        const goal = left > 0 ? Math.max(left / run.hold, MIN) : 0;
        run.speed += (goal - run.speed) * (1 - Math.exp(-seconds / EASE));
      } else run.speed = run.finish;
      run.progress = Math.min(run.ready, run.progress + seconds * run.speed);
      setShown(Math.floor(run.progress));
      run.frame = run.progress < run.ready ? requestAnimationFrame(tick) : 0;
    };
    run.frame = requestAnimationFrame(tick);
  }, [instant, ready, streaming, hold]);

  useEffect(() => {
    const run = loop.current;
    return () => {
      cancelAnimationFrame(run.frame);
      run.frame = 0;
    };
  }, []);

  if (instant) return { instant, released: text, writing: false, waiting: false };
  const writing = streaming || shown < list.length;
  // 手上的都放完了，模型还在写：它停顿了
  const waiting = streaming && shown >= ready;
  return { instant, released: shown > 0 ? text.slice(0, ends[shown - 1]) : "", writing, waiting };
}

/** 到目前为止的词、每个词在文字里的结束位置 */
type Words = { text: string; list: string[]; ends: number[]; ready: number };
const NO_WORDS: Words = { text: "", list: [], ends: [], ready: 0 };

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;

/** 词，各自带着后面的空格和标点 */
function split(text: string) {
  if (!segmenter) return text.match(/\S+\s*|\s+/g) ?? [];
  const out: string[] = [];
  for (const { segment, isWordLike } of segmenter.segment(text)) {
    if (isWordLike || out.length === 0) out.push(segment);
    else out[out.length - 1] += segment;
  }
  return out;
}

/** 同一段文字变长时从最后一个词接着切 */
function grow(was: Words, text: string): Words {
  const more = was.list.length > 0 && text.startsWith(was.text);
  const from = more ? was.list.length - 1 : 0;
  const start = more ? was.text.length - was.list[from].length : 0;
  const list = was.list.slice(0, from).concat(split(text.slice(start)));
  const ends = was.ends.slice(0, from);
  for (let index = from, end = start; index < list.length; index++) ends.push((end += list[index].length));
  return { text, list, ends, ready: more ? was.ready : 0 };
}
