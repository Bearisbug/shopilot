"use client";

import { ErrorState, LoadingRows } from "@/components/shell/page";
import { useMe } from "@/hooks/use-me";
import { KnowledgePage } from "../reception/knowledge/knowledge-client";
import { KnowledgeLibrary } from "./library";

// 知识库一级页面（PAGE-KNOWLEDGE）：有 knowledge.manage 的管理员、组长进管理视图，其余成员进员工视图；接口各自按权限与负责店铺校验
export default function KnowledgeRoute() {
  const me = useMe();
  if (me.isPending) return <LoadingRows />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  return me.data.active.permissions.includes("knowledge.manage") ? <KnowledgePage me={me.data} /> : <KnowledgeLibrary me={me.data} />;
}
