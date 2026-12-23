"use client";

import { useEffect, useState } from "react";
import { followDsConfig } from "@/lib/ds-config";
import { followGlassTuning } from "@/lib/glass/defaults";
import { BuyerPanel } from "./buyer-panel";
import { ConversationList } from "./conversation-list";
import { ConversationPane } from "./conversation-pane";
import { Dock } from "./dock";
import type { BrandMark } from "@/components/ds/icons";
import { PaneResizer } from "@/components/ds/pane-resizer";
import { ACTIVE_ID, BUYER, CONVERSATION, CONVERSATIONS, UPLOADS, SEND_LANGUAGES, type Platform } from "./mock";

/** 三栏最小宽度：左右两栏由设计定；中栏取 408，刚好 768 宽放得下两栏、1280 宽放得下三栏 */
const MIN = { list: 360, chat: 408, buyer: 480 };
const MAX = { list: 560, buyer: 720 };

function paneWidths(grid: HTMLElement) {
  const [list, chat, buyer = 0] = getComputedStyle(grid).gridTemplateColumns.split(" ").map(parseFloat);
  return { list, chat, buyer };
}

/** 三栏默认按设计稿 1512 宽时的 302 / 756 / 454 等比分，拖分栏线可以调；窄于 xl（1280）收起右栏，窄于 md 收起列表 */
export function UiTestWorkbench({ brands }: { brands: Record<Platform, BrandMark> }) {
  const [activeId, setActiveId] = useState(ACTIVE_ID);
  // 设计系统页调了什么，这里跟着变
  useEffect(followDsConfig, []);
  useEffect(followGlassTuning, []);
  // 拖过之后左右两栏记成像素，中栏占剩下的；窗口变窄时先缩左右两栏，缩到最小为止
  const [widths, setWidths] = useState<{ list: number; buyer: number } | null>(null);

  const measure = (pane: "list" | "buyer") => (grid: HTMLElement) => {
    const w = paneWidths(grid);
    return { width: w[pane], min: MIN[pane], max: Math.min(w[pane] + w.chat - MIN.chat, MAX[pane]) };
  };
  const resize = (pane: "list" | "buyer") => (width: number, grid: HTMLElement) => {
    const w = paneWidths(grid);
    // 右栏收起时量不到宽度，沿用上次的，没有就用最小宽度
    setWidths((last) => ({ list: w.list, buyer: w.buyer || (last?.buyer ?? MIN.buyer), [pane]: width }));
  };
  const reset = () => setWidths(null);

  return (
    <div className="ds grid h-dvh grid-rows-[minmax(0,1fr)_auto] overflow-hidden">
      <main
        style={
          {
            "--list": `minmax(${MIN.list}px, ${widths ? `${widths.list}px` : "2fr"})`,
            "--chat": `minmax(${MIN.chat}px, ${widths ? "1fr" : "5fr"})`,
            "--buyer": `minmax(${MIN.buyer}px, ${widths ? `${widths.buyer}px` : "3fr"})`,
          } as React.CSSProperties
        }
        className="relative grid min-h-0 grid-cols-1 md:grid-cols-[var(--list)_var(--chat)] xl:grid-cols-[var(--list)_var(--chat)_var(--buyer)]"
      >
        <ConversationList rows={CONVERSATIONS} activeId={activeId} onSelect={setActiveId} brands={brands} />
        <ConversationPane conv={CONVERSATION} languages={SEND_LANGUAGES} uploads={UPLOADS} />
        <BuyerPanel buyer={BUYER} />
        <PaneResizer label="调整会话列表宽度" grow="right" measure={measure("list")} onResize={resize("list")} onReset={reset} className="col-start-2 hidden md:block" />
        <PaneResizer label="调整买家信息宽度" grow="left" measure={measure("buyer")} onResize={resize("buyer")} onReset={reset} className="col-start-3 hidden xl:block" />
      </main>
      <Dock account="Jc" />
    </div>
  );
}
