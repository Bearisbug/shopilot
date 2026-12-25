"use client";

import { useState } from "react";
import { BuyerPanel } from "./buyer-panel";
import { ConversationList } from "./conversation-list";
import { ConversationPane } from "./conversation-pane";
import type { BrandMark } from "@/components/ds/icons";
import { PaneResizer } from "@/components/ds/pane-resizer";
import type { Conv } from "./demo-data";
import { type ConversationRow, type Message, UPLOADS, SEND_LANGUAGES, type Platform } from "./mock";
import { convsIn, LIMIT, openConv, ticketsOf, useDemo, waitText } from "./store";

/** 三栏最小宽度：左右两栏由设计定；中栏取 408，刚好 768 宽放得下两栏、1280 宽放得下三栏 */
const MIN = { list: 360, chat: 408, buyer: 480 };
const MAX = { list: 560, buyer: 720 };

function paneWidths(grid: HTMLElement) {
  const [list, chat, buyer = 0] = getComputedStyle(grid).gridTemplateColumns.split(" ").map(parseFloat);
  return { list, chat, buyer };
}

function rowStatus(c: Conv): ConversationRow["status"] {
  const failed = c.messages.filter((m) => "send" in m && m.send === "failed").length;
  if (failed) return { kind: "handled", source: "发送失败", text: `有 ${failed} 条没发出去`, alert: true };
  if (c.waited !== null && c.waited > LIMIT) return { kind: "overdue", text: `${c.reason || c.owner} · 等 ${waitText(c.waited)} · 超过接待时限` };
  if (c.state === "team") return c.owner ? { kind: "handled", source: c.owner, text: c.waited === null ? "已回复，等买家" : `处理中 · 买家等了 ${waitText(c.waited)}` } : { kind: "handled", source: "平台后台", text: "回复过，可以接手" };
  if (c.waited !== null) return { kind: "handled", source: c.state === "mine" ? "买家再回复" : "等待中", text: [`等了 ${waitText(c.waited)}`, c.reason].filter(Boolean).join(" · ") };
  return c.blocked ? { kind: "handled", source: "不能回复", text: "买家超过 7 天没发言" } : { kind: "handled", source: c.profile.stage.steps[c.profile.stage.current], text: "已回复，等买家" };
}

function preview(messages: Message[]): Pick<ConversationRow, "preview" | "lang"> {
  const m = messages.findLast((x) => x.kind !== "day" && x.kind !== "system");
  switch (m?.kind) {
    case "text":
      return { preview: m.text, lang: m.lang };
    case "image":
      return { preview: "[图片]", lang: "zh" };
    case "video":
      return { preview: "[视频]", lang: "zh" };
    case "card":
      return { preview: `[卡片] ${m.title}`, lang: "zh" };
    default:
      return { preview: "", lang: "zh" };
  }
}

const toRow = (c: Conv): ConversationRow => ({ id: c.id, buyer: c.buyer, platform: c.platform, shop: c.shop, ...preview(c.messages), time: c.time, pinned: !!c.pinned, status: rowStatus(c) });

/** 三栏默认按设计稿 1512 宽时的 302 / 756 / 454 等比分，拖分栏线可以调；窄于 xl（1280）收起右栏，窄于 md 收起列表 */
export function UiTestWorkbench({ brands }: { brands: Record<Platform, BrandMark> }) {
  const demo = useDemo();
  const active = demo.convs.find((c) => c.id === demo.activeId) ?? null;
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
    <main
      data-enter="page"
      style={
        {
          "--list": `minmax(${MIN.list}px, ${widths ? `${widths.list}px` : "2fr"})`,
          "--chat": `minmax(${MIN.chat}px, ${widths ? "1fr" : "5fr"})`,
          "--buyer": `minmax(${MIN.buyer}px, ${widths ? `${widths.buyer}px` : "3fr"})`,
        } as React.CSSProperties
      }
      className="relative grid min-h-0 grid-cols-1 md:grid-cols-[var(--list)_var(--chat)] xl:grid-cols-[var(--list)_var(--chat)_var(--buyer)]"
    >
      <ConversationList rows={convsIn(demo).map(toRow)} activeId={demo.activeId} group={demo.group} scene={demo.scene} onSelect={openConv} brands={brands} />
      <ConversationPane key={active?.id} conv={active} scene={demo.scene} languages={SEND_LANGUAGES} uploads={UPLOADS} />
      <BuyerPanel conv={active} tickets={active ? ticketsOf(demo, active) : []} scene={demo.scene} />
      <PaneResizer label="调整会话列表宽度" grow="right" measure={measure("list")} onResize={resize("list")} onReset={reset} className="col-start-2 hidden md:block" />
      <PaneResizer label="调整买家信息宽度" grow="left" measure={measure("buyer")} onResize={resize("buyer")} onReset={reset} className="col-start-3 hidden xl:block" />
    </main>
  );
}
