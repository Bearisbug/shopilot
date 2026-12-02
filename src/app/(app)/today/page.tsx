"use client";

import { RequirePerm } from "@/components/shell/page";
import { TodayClient } from "./today-client";

// PAGE-TODAY（/today）：三种角色都能看，内容与范围按角色切换（FLOW-TODAY）
export default function TodayPage() {
  return <RequirePerm perm="today.view">{(me) => <TodayClient me={me} />}</RequirePerm>;
}
