"use client";

import { RequirePerm } from "@/components/shell/page";
import { VocClient } from "./voc-client";

export function VocPageClient() {
  return <RequirePerm perm="dashboard.view">{(me) => <VocClient me={me} />}</RequirePerm>;
}
