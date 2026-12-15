import { redirect } from "next/navigation";

// 知识库是一级页面 /knowledge（REQ-OPS-003）；这个地址带着全部参数转过去，通知、看板、工作台依据里的旧链接照常能打开
export default async function ReceptionKnowledgePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const x of [v].flat()) if (x !== undefined) qs.append(k, x);
  }
  const s = qs.toString();
  redirect(s ? `/knowledge?${s}` : "/knowledge");
}
