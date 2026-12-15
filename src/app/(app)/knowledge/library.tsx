"use client";

// 知识库只读视图（REQ-OPS-003）：没有 knowledge.manage 的成员（员工）在这里查已发布的问答、经验卡和快捷回复，内容由组长与管理员维护。
// 页签写在地址里（?tab=qa|cards|quick，缺省为问答）；资料、待审核等管理页签的链接打开时回到问答并说明原因
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { KnowledgeFrame } from "@/components/knowledge/knowledge-frame";
import { Notice } from "@/components/orders/order-ui";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useUrlParams } from "../reception/knowledge/knowledge-ui";
import { QuickRepliesPanel } from "../reception/prompts/quick-replies";
import { LibraryCardDialog, LibraryCardsTab } from "./library-cards";
import { LibraryQaDialog, LibraryQaTab } from "./library-qa";

const TABS = [
  { value: "qa", label: "问答" },
  { value: "cards", label: "经验卡" },
  { value: "quick", label: "快捷回复" },
] as const;
type Tab = (typeof TABS)[number]["value"];

export function KnowledgeLibrary() {
  const { params, update } = useUrlParams();
  const raw = params.get("tab");
  const known = TABS.some((t) => t.value === raw);
  const tab: Tab = known ? (raw as Tab) : !raw && params.has("card") ? "cards" : "qa";
  return (
    <KnowledgeFrame facts="只能查看：列出适用你负责店铺站点的已发布问答与经验卡，内容由组长和管理员维护">
      {raw !== null && !known && <Notice tone="info">你要打开的页签只对组长和管理员开放，已为你打开问答。</Notice>}
      <Tabs value={tab} onValueChange={(v) => update({ tab: v === "qa" ? null : v }, "push")} className="gap-4">
        <KbTabList tabs={TABS} value={tab} label="知识库" />
        <TabsContent value="qa">
          <LibraryQaTab />
        </TabsContent>
        <TabsContent value="cards">
          <LibraryCardsTab />
        </TabsContent>
        <TabsContent value="quick">
          <QuickRepliesPanel readOnly />
        </TabsContent>
      </Tabs>
      <LibraryQaDialog />
      <LibraryCardDialog />
    </KnowledgeFrame>
  );
}
