"use client";

// 市场页签的「活动与咨询的突增」（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：三页共用的突增列表与详情，只列交给市场的（问题类别的归属团队是市场，管理员可改）。
import { MegaphoneIcon } from "lucide-react";
import type { VocOverview } from "@/contracts/voc";
import { SpikePanel, spikeRule } from "./spike-panel";
import type { Evidence, VocNames } from "./voc-lib";

export function ActivitySpikes({ d, names, onEvidence }: { d: VocOverview; names: VocNames; onEvidence: (e: Evidence) => void }) {
  return (
    <SpikePanel
      d={d}
      names={names}
      onEvidence={onEvidence}
      team="market"
      icon={MegaphoneIcon}
      title="活动与咨询的突增"
      description="商品咨询、优惠与活动这类交给市场的突增。"
      hint={`${spikeRule(d)}「确认」的推给市场，抄送组长。`}
    />
  );
}
