"use client";

import { RequirePerm } from "@/components/shell/page";
import { VocClient } from "./voc-client";

// PAGE-VOC（/voc）：管理员看本商户，组长看负责店铺，员工原位显示无权说明（FLOW-VOC、REQ-OPS-002）
export default function VocPage() {
  return <RequirePerm perm="dashboard.view">{(me) => <VocClient me={me} />}</RequirePerm>;
}
