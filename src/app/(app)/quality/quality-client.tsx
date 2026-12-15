"use client";

// 质检页外壳（FLOW-QUALITY、REQ-OPS-001）：页头写范围与口径；管理员、组长有「复核 / 概览 / 我的质检 / 规则与抽样」四个页签，
// 员工只有「我的质检」、不显示页签。当前页签进地址栏（?tab=），刷新与前进后退保持一致。
import { Tabs as TabsPrimitive } from "radix-ui";
import type { Me } from "@/contracts/auth";
import { QUALITY_PER_PERSON, QUALITY_TEAM_CAP } from "@/contracts/quality";
import { PageHeader, PageScroll } from "@/components/shell/page";
import { Tabs, TabsContent, TabsList } from "@/components/ui/tabs";
import { MineTab } from "./mine-tab";
import { OverviewTab } from "./overview-tab";
import { useQualityParams, type QualityTab } from "./quality-parts";
import { ReviewTab } from "./review-tab";
import { RulesTab } from "./rules-tab";

const TAB_LABEL: Record<QualityTab, string> = { review: "复核", overview: "概览", mine: "我的质检", rules: "规则与抽样" };

function scopeText(me: Me) {
  if (me.active.role === "admin") return "全商户";
  if (me.active.role === "lead") return me.active.shopIds?.length ? `你负责的 ${me.active.shopIds.length} 家店` : "你还没有负责的店铺";
  return "只看你自己";
}

export function QualityClient({ me }: { me: Me }) {
  const { tab, update } = useQualityParams();
  const tz = me.active.timezone;
  const reviewer = me.active.role === "admin" || me.active.role === "lead";
  const facts = (
    <span className="inline-flex flex-wrap gap-x-4 gap-y-1">
      <span>{scopeText(me)}</span>
      <span>
        每人每天抽 {QUALITY_PER_PERSON} 段，全队每天最多 {QUALITY_TEAM_CAP} 段
      </span>
      <span>首版用于辅导，不计入考核</span>
    </span>
  );

  return (
    <PageScroll>
      <PageHeader title="质检" facts={facts} />
      {reviewer ? (
        // 手动激活：方向键只移焦点，回车或空格才切页签并写一条历史（INT-020）
        <Tabs value={tab} activationMode="manual" onValueChange={(v) => update({ tab: v === "review" ? null : v, sample: null }, "push")} className="gap-5">
          {/* 共享 TabsTrigger 的 line 变体与 state-layer 的 ::after 冲突，直接用 Radix 触发器画底边线；页签条横滚时不露滚动条（RESP-016） */}
          <TabsList variant="line" aria-label="质检" className="scroll-nav w-full justify-start gap-5 overflow-x-auto rounded-none border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto">
            {(Object.keys(TAB_LABEL) as QualityTab[]).map((t) => (
              <TabsPrimitive.Trigger
                key={t}
                value={t}
                className="state-layer focus-ring -mb-px inline-flex h-10 items-center rounded-t-sm border-b-2 border-transparent px-1 text-sm whitespace-nowrap text-muted-foreground data-[state=active]:border-(--semantic-color-text-link) data-[state=active]:font-semibold data-[state=active]:text-(--semantic-color-text-link)"
              >
                {TAB_LABEL[t]}
              </TabsPrimitive.Trigger>
            ))}
          </TabsList>
          <TabsContent value="review">
            <ReviewTab tz={tz} />
          </TabsContent>
          <TabsContent value="overview">
            <OverviewTab />
          </TabsContent>
          <TabsContent value="mine">
            <MineTab tz={tz} />
          </TabsContent>
          <TabsContent value="rules">
            <RulesTab />
          </TabsContent>
        </Tabs>
      ) : (
        <MineTab tz={tz} />
      )}
    </PageScroll>
  );
}
