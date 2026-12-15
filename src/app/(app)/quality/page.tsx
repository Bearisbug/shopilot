"use client";

// 质检页（/quality，FLOW-QUALITY、REQ-OPS-001）：三种角色都能进；管理员、组长看复核与概览，员工只看本人被复核的结果。
// 角色由服务端按 membership 校验，这里只按 me.active.role 决定显示哪些页签。
import { ErrorState, PageScroll, RouteSkeleton } from "@/components/shell/page";
import { useMe } from "@/hooks/use-me";
import { QualityClient } from "./quality-client";

export default function QualityPage() {
  const me = useMe();
  if (me.isPending) return <RouteSkeleton />;
  if (me.isError) {
    return (
      <PageScroll>
        <ErrorState error={me.error} onRetry={() => me.refetch()} />
      </PageScroll>
    );
  }
  return <QualityClient me={me.data} />;
}
