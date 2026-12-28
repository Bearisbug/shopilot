"use client";

import { RequirePerm } from "@/components/shell/page";
import { DashboardClient } from "./dashboard-client";

// PAGE-DASHBOARD（/dashboard）：「看板」所有成员都有，内容按能看本人还是负责店铺切换；「数据」要 dashboard.view
export default function DashboardPage() {
  return <RequirePerm perm="today.view">{(me) => <DashboardClient me={me} />}</RequirePerm>;
}
