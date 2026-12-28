"use client";

// 知识库员工视图（PAGE-KNOWLEDGE）：没有 knowledge.manage 的成员（员工）在这里确认交给自己的学习任务，查已发布的产品档案、问答、经验卡，维护自己的快捷回复，和 AI 扮演的买家练习接待。
// 页签写在地址里（?tab=confirm|products|qa|cards|quick|practice，缺省「待我确认」；?mine=<id> 打开「问答」里我提交的那条）；资料、待审核等管理页签的链接打开时回到「待我确认」并说明原因
import type { Me } from "@/contracts/auth";
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { KnowledgeFrame } from "@/components/knowledge/knowledge-frame";
import { Notice } from "@/components/orders/order-ui";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { MyChanges } from "../reception/knowledge/check/changes";
import { useUrlParams } from "../reception/knowledge/knowledge-ui";
import { ConfirmTab } from "../reception/knowledge/learning/confirm-tab";
import { Practice } from "../reception/knowledge/bench/practice";
import { LearningDrawer } from "../reception/knowledge/learning/learning-drawer";
import { useLearningLanes } from "../reception/knowledge/learning/learning-ui";
import { ProductsTab } from "../reception/knowledge/products-tab";
import { QuickRepliesPanel } from "../reception/prompts/quick-replies";
import { LibraryCardDialog, LibraryCardsTab } from "./library-cards";
import { LibraryQaDialog, LibraryQaTab } from "./library-qa";

const TABS = ["confirm", "products", "qa", "cards", "quick", "practice"] as const;
type Tab = (typeof TABS)[number];
const LABEL: Record<Tab, string> = { confirm: "待我确认", products: "产品", qa: "问答", cards: "经验卡", quick: "快捷回复", practice: "练习" };

export function KnowledgeLibrary({ me }: { me: Me }) {
  const { params, update } = useUrlParams();
  const raw = params.get("tab");
  const tabIds = TABS.filter((t) => t !== "products" || me.active.permissions.includes("products.view"));
  const known = (tabIds as readonly string[]).includes(raw ?? "");
  const tab: Tab = known ? (raw as Tab) : !raw && params.has("card") ? "cards" : !raw && params.has("mine") ? "qa" : "confirm";
  const lanes = useLearningLanes();
  const waiting = lanes?.agents;
  const tabs = tabIds.map((t) => ({
    value: t,
    label:
      t === "confirm" && waiting ? (
        <>
          {LABEL[t]}
          <span className="ml-1 rounded-full bg-accent px-1.5 text-xs text-(--semantic-color-text-link) tabular-nums" aria-label={`${waiting} 条等你确认`}>
            {waiting}
          </span>
        </>
      ) : (
        LABEL[t]
      ),
  }));
  return (
    <KnowledgeFrame facts="列出适用你负责店铺站点的已发布内容，由组长和管理员维护；交给你确认的学习任务在「待我确认」">
      {/* 旧链接 ?tab=learning 指的就是这里，不提示 */}
      {raw !== null && !known && raw !== "learning" && <Notice tone="info">你没有看这个页签的权限，已为你打开「待我确认」。</Notice>}
      <Tabs value={tab} onValueChange={(v) => update({ mine: null, practice: null, tab: v === "confirm" ? null : v }, "push")} className="gap-4">
        <KbTabList tabs={tabs} value={tab} label="知识库" />
        <TabsContent value="confirm">
          <ConfirmTab me={me} />
        </TabsContent>
        {tabIds.includes("products") && (
          <TabsContent value="products">
            <ProductsTab />
          </TabsContent>
        )}
        <TabsContent value="qa">
          <div className="flex min-w-0 flex-col gap-4">
            <MyChanges />
            <LibraryQaTab />
          </div>
        </TabsContent>
        <TabsContent value="cards">
          <LibraryCardsTab />
        </TabsContent>
        <TabsContent value="quick">
          <QuickRepliesPanel />
        </TabsContent>
        <TabsContent value="practice">
          <Practice me={me} />
        </TabsContent>
      </Tabs>
      <LibraryQaDialog />
      <LibraryCardDialog />
      <LearningDrawer me={me} />
    </KnowledgeFrame>
  );
}
