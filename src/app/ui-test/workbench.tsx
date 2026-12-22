"use client";

import { useState } from "react";
import { BuyerPanel } from "./buyer-panel";
import { ConversationList } from "./conversation-list";
import { ConversationPane } from "./conversation-pane";
import { Dock } from "./dock";
import type { BrandMark } from "@/components/ds/icons";
import { ACTIVE_ID, BUYER, CONVERSATION, CONVERSATIONS, PENDING_ATTACHMENTS, SEND_LANGUAGES, type Platform } from "./mock";

/** 三栏按设计稿 1512 宽时的 302 / 756 / 454 等比分；窄于 lg 收起右栏，窄于 md 收起列表 */
export function UiTestWorkbench({ brands }: { brands: Record<Platform, BrandMark> }) {
  const [activeId, setActiveId] = useState(ACTIVE_ID);
  return (
    <div className="ds grid h-dvh grid-rows-[minmax(0,1fr)_auto] overflow-hidden">
      <main className="grid min-h-0 grid-cols-1 md:grid-cols-[minmax(16rem,2fr)_minmax(0,5fr)] lg:grid-cols-[minmax(16rem,2fr)_minmax(0,5fr)_minmax(22rem,3fr)]">
        <ConversationList rows={CONVERSATIONS} activeId={activeId} onSelect={setActiveId} brands={brands} />
        <ConversationPane conv={CONVERSATION} languages={SEND_LANGUAGES} attachments={PENDING_ATTACHMENTS} />
        <BuyerPanel buyer={BUYER} />
      </main>
      <Dock account="Jc" />
    </div>
  );
}
