"use client";

import { useParams } from "next/navigation";
import { RequirePerm } from "@/components/shell/page";
import { MemberClient } from "./member-client";

export default function MemberPage() {
  const { id } = useParams<{ id: string }>();
  return <RequirePerm perm="team.manage">{(me) => <MemberClient me={me} id={id} />}</RequirePerm>;
}
