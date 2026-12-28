import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loadMemberContext, type MemberContext } from "@/server/auth/context";
import { rootsOfRefs } from "@/server/products/family";
import { VocPageClient } from "./voc-page";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// PAGE-VOC（/voc）：管理员看本商户，组长看负责店铺，员工原位显示无权说明（FLOW-VOC、REQ-OPS-002）。
// 旧链接（收藏、飞书推送）里的产品编号可能是后来并进某款产品的规格行，先换成产品再打开。
export default async function VocPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams(Object.entries(await searchParams).flatMap(([k, v]) => (v === undefined ? [] : [v].flat().map((x) => [k, x])))).toString();
  const refs = [...new Set(query.match(UUID) ?? [])];
  if (refs.length) {
    let ctx: MemberContext | null = null;
    try {
      ctx = await loadMemberContext(new Request("http://localhost/voc", { headers: await headers() }), "voc-page");
    } catch {
      // 没有成员身份时由页面里的接口报错
    }
    const roots = ctx && (await rootsOfRefs(ctx.merchant.id, refs));
    if (roots?.size) redirect(`/voc?${query.replace(UUID, (id) => roots.get(id) ?? id)}`);
  }
  return <VocPageClient />;
}
