"use client";

// 质检页（/quality，FLOW-QUALITY、REQ-OPS-001）：「数据」档位是看负责店铺的看复核与概览，只看本人的看自己被复核的结果。
import { RequirePerm } from "@/components/shell/page";
import { QualityClient } from "./quality-client";

export default function QualityPage() {
  return <RequirePerm perm="data.own">{(me) => <QualityClient me={me} />}</RequirePerm>;
}
