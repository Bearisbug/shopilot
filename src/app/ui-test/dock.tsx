"use client";

/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import { useState } from "react";
import { PersonAvatar, VDivider } from "@/components/ds/display";
import { NavBar, NavPill, NavSegments } from "@/components/ds/nav-bar";

const GROUPS = ["待认领", "我处理中", "他人处理"] as const;

/** 底栏：账号、工作台三个分组、工单、看板；测试站里只切高亮，不跳页 */
export function Dock({ account }: { account: string }) {
  const [group, setGroup] = useState<string>("我处理中");
  return (
    <NavBar aria-label="主导航">
      <PersonAvatar name={account} round />
      <NavSegments icon="call_to_action" label="工作台" items={GROUPS} value={group} onValueChange={setGroup} />
      <VDivider tone="inverse" />
      <NavPill icon="assignment_turned_in">工单</NavPill>
      <VDivider tone="inverse" />
      <NavPill icon="insert_chart">看板</NavPill>
      <img src="/brand/wordmark-reverse.svg" alt="Shopilot" width={272} height={64} className="ml-auto h-4 w-auto shrink-0" />
    </NavBar>
  );
}
