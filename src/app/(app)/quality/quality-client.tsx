"use client";

// 质检页外壳（FLOW-QUALITY、REQ-OPS-001）：页头写范围与口径；管理员、组长有「待复核 / 平台规则命中 / 概览 / 我的质检 / 规则与抽样」五个页签，
// 前两个带待复核数与未关闭命中数；员工只有「我的质检」、不显示页签。当前页签进地址栏（?tab=），刷新与前进后退保持一致。
import type { Me } from "@/contracts/auth";
import { QUALITY_AI_PER_SHOP, QUALITY_PER_PERSON, QUALITY_REVIEWER_CAP } from "@/contracts/quality";
import { KbTabList } from "@/components/knowledge/kb-tab-list";
import { HintIcon, PageHeader, PageScroll } from "@/components/shell/page";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { HitsTab } from "./hits-tab";
import { MineTab } from "./mine-tab";
import { OverviewTab } from "./overview-tab";
import { TabCount, useQualityParams, useQualitySummary, type QualityTab } from "./quality-parts";
import { ReviewTab } from "./review-tab";
import { RulesTab } from "./rules-tab";

const TAB_LABEL: Record<QualityTab, string> = { review: "待复核", hits: "平台规则命中", overview: "概览", mine: "我的质检", rules: "规则与抽样" };

function scopeText(me: Me) {
  if (me.active.role === "admin") return "全商户";
  if (me.active.role === "lead") return me.active.shopIds?.length ? `你负责的 ${me.active.shopIds.length} 家店` : "你还没有负责的店铺";
  return "只看你自己";
}

export function QualityClient({ me }: { me: Me }) {
  const { tab, update } = useQualityParams();
  const tz = me.active.timezone;
  const reviewer = me.active.role === "admin" || me.active.role === "lead";
  const summary = useQualitySummary(reviewer).data;
  const count: Partial<Record<QualityTab, React.ReactNode>> = {
    review: <TabCount n={summary?.todo} label="段待复核" />,
    hits: <TabCount n={summary?.openHits} label="条命中未关闭" />,
  };
  // 抽样口径是低频说明，收进「i」；范围和「不计入考核」直接显示
  const facts = (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>{scopeText(me)}</span>
      <span className="inline-flex items-center gap-1">
        首版用于辅导，不计入考核
        <HintIcon label="抽样口径">
          每周一抽：每人 {QUALITY_PER_PERSON} 段、每店 AI {QUALITY_AI_PER_SHOP} 段，每位复核人每周最多 {QUALITY_REVIEWER_CAP} 段
        </HintIcon>
      </span>
    </span>
  );

  return (
    // 滚动容器向左多让 4px：贴左边的卡片投影不被它裁掉（VIS-022）
    // 员工没有页签，还没有复核记录时整页没有可聚焦内容，滚动容器自己要能用键盘聚焦（A11Y-018）
    <PageScroll className="-ml-1 pl-1" scrollLabel={reviewer ? undefined : TAB_LABEL.mine}>
      <PageHeader title="质检" facts={facts} />
      {reviewer ? (
        // 手动激活：方向键只移焦点，回车或空格才切页签并写一条历史（INT-020）
        <Tabs value={tab} activationMode="manual" onValueChange={(v) => update({ tab: v === "review" ? null : v, sample: null }, "push")} className="gap-4">
          <KbTabList label="质检" value={tab} tabs={(Object.keys(TAB_LABEL) as QualityTab[]).map((value) => ({
              value,
              label: (
                <>
                  {TAB_LABEL[value]}
                  {count[value]}
                </>
              ),
            }))} />
          <TabsContent value="review">
            <ReviewTab tz={tz} />
          </TabsContent>
          <TabsContent value="hits">
            <HitsTab tz={tz} />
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
