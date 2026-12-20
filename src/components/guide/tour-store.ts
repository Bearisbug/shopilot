"use client";

// 屏幕上的引导放在 React 之外，清单里任何按钮都能 startTour()。run 区分两次启动；forward 记最后一次移动的方向，
// 目标等不到的一步按这个方向跳过；shown 记这次有没有哪一步真的显示出来（全被跳过时不算走完）。
import { useSyncExternalStore } from "react";
import type { EndReason, Tour } from "./tour-types";

type TourState = { tour: Tour | null; index: number; run: number; forward: boolean; shown: boolean };

let state: TourState = { tour: null, index: 0, run: 0, forward: true, shown: false };
const listeners = new Set<() => void>();
const ends = new Set<(tour: Tour, reason: EndReason) => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => state;

function set(next: TourState) {
  state = next;
  for (const listener of listeners) listener();
}

export function startTour(tour: Tour) {
  if (!tour.steps.length) return;
  set({ tour, index: 0, run: state.run + 1, forward: true, shown: false });
}

export function endTour(reason: EndReason = "skipped") {
  const { tour } = state;
  if (!tour) return;
  state = { ...state, tour: null };
  for (const listener of listeners) listener();
  for (const end of ends) end(tour, reason);
}

/** 这一步的目标找到了、说明卡已显示 */
export function markShown() {
  if (state.tour && !state.shown) state = { ...state, shown: true };
}

export function nextStep() {
  const { tour, index } = state;
  if (!tour) return;
  if (index >= tour.steps.length - 1) endTour(state.shown ? "done" : "skipped");
  else set({ ...state, index: index + 1, forward: true });
}

export function prevStep() {
  if (!state.tour || state.index === 0) return;
  set({ ...state, index: state.index - 1, forward: false });
}

/** 目标一直没出现的一步：按最后一次移动的方向跳过 */
export function skipMissingStep() {
  const { tour, index, forward } = state;
  if (!tour) return;
  if (!forward && index > 0) set({ ...state, index: index - 1 });
  else nextStep();
}

export function onTourEnd(listener: (tour: Tour, reason: EndReason) => void) {
  ends.add(listener);
  return () => {
    ends.delete(listener);
  };
}

export function useTour() {
  const { tour, index, run } = useSyncExternalStore(subscribe, read, read);
  return { tour, index, run, step: tour?.steps[index] ?? null, total: tour?.steps.length ?? 0 };
}
