"use client";

import { PageHeader, PageScroll } from "@/components/shell/page";

/** 知识库一级页面的外壳（REQ-OPS-003）：管理视图与只读视图共用页头 */
export function KnowledgeFrame({ facts, actions, children }: { facts: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <PageScroll>
      <PageHeader title="知识库" facts={facts}>
        {actions}
      </PageHeader>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </PageScroll>
  );
}
