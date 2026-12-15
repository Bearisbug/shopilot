"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MailIcon, PaperclipIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { FeishuOutbox, OutboxTabs } from "./feishu-cards";

type Mail = {
  id: string;
  to: string;
  template: string;
  subject: string;
  body: string;
  links: Array<{ label: string; url: string }>;
  attachments: Array<{ fileId: string; name: string; url: string }>;
  status: "queued" | "delivered" | "bounced";
  refType: string | null;
  createdAt: string;
};

// 面板：宽屏限高、在自身范围内滚动；窄屏按内容高度排、由整页滚动，面板只裁圆角、不做滚动容器，
// 这样不带 .scroll-y 的滚动条槽位，它的 overscroll-behavior: contain 也不会挡住从面板上发起的页面滚动
const PANEL = "scroll-y rounded-(--semantic-radius-lg) bg-card shadow-field max-md:overflow-clip! md:max-h-full";
// 当前行：底色之外加左侧色条，不只靠颜色辨认
const ROW_CURRENT = "bg-accent before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-(--semantic-color-text-link)";

async function load(to: string): Promise<Mail[]> {
  const res = await fetch(`/api/dev/outbox${to ? `?to=${encodeURIComponent(to)}` : ""}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { items: Mail[] }).items;
}

export function OutboxClient() {
  const params = useSearchParams();
  return params.get("tab") === "feishu" ? <FeishuOutbox /> : <MailOutbox />;
}

function MailOutbox() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const to = params.get("to") ?? "";
  const selected = params.get("id");
  const [filter, setFilter] = useState(to);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["dev-outbox", to], queryFn: () => load(to), refetchInterval: 5_000 });
  const bounce = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/dev/outbox/${id}/bounce`, { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    },
    onSuccess: () => {
      toast.success("已标记退信");
      qc.invalidateQueries({ queryKey: ["dev-outbox"] });
    },
    onError: (e) => toast.error(`没有标记成功：${(e as Error).message}`),
  });
  const setParam = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const url = next.toString() ? `${pathname}?${next.toString()}` : pathname;
    if (mode === "push") router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  };
  const mails = list.data ?? [];
  const current = mails.find((m) => m.id === selected) ?? null;
  // 正文区：选中时是正文面板；有邮件但没选中时只在宽屏留一句提示；列表为空、读取中或失败时不出现
  const showDetail = current !== null || (mails.length > 0 && !list.isError);
  // 读取中先按左右分栏占位，读完没有可看的邮件时列表面板占满整行
  const split = list.isPending || showDetail;

  return (
    <main className="flex min-h-dvh flex-col gap-4 bg-background p-4 md:h-dvh md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_20rem]">
          <h1 className="text-2xl font-semibold">发件箱</h1>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">本期邮件不外发，邀请、重置密码、提醒、发票邮件都写在这里。链接可直接点开。</p>
          <OutboxTabs current="mail" />
        </div>
        <form
          role="search"
          className="flex w-full min-w-0 items-center gap-2 md:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            setParam({ to: filter.trim() || null, id: null });
          }}
        >
          <label htmlFor="to" className="sr-only">
            按收件人筛选
          </label>
          <Input id="to" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="收件人邮箱" className="flex-1 max-md:h-11 md:w-60 md:flex-none" autoComplete="off" />
          <Button type="submit" variant="outline" className="max-md:h-11">
            筛选
          </Button>
        </form>
      </header>
      <div className="flex flex-col gap-4 md:min-h-0 md:flex-1 md:flex-row md:items-start">
        <section aria-label="邮件列表" className={cn(PANEL, split ? "md:w-[clamp(18rem,32vw,26rem)] md:shrink-0" : "md:flex-1")}>
          {list.isPending ? (
            <div className="p-4">
              <LoadingRows rows={6} />
            </div>
          ) : list.isError ? (
            <div className="p-4">
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            </div>
          ) : mails.length === 0 ? (
            <EmptyState icon={MailIcon} title="发件箱是空的" description={to ? `没有发给 ${to} 的邮件。` : "触发邀请、找回密码等操作后，邮件会出现在这里。"} />
          ) : (
            <ul>
              {mails.map((m) => (
                <li key={m.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setParam({ id: m.id }, "push")}
                    aria-current={m.id === selected ? "true" : undefined}
                    className={cn("state-layer focus-ring block w-full px-4 py-3 text-left [--focus-ring-offset:-2px]", m.id === selected && ROW_CURRENT)}
                  >
                    <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="truncate">{m.to}</span>
                      <span className="shrink-0 tabular-nums">{new Date(m.createdAt).toLocaleString("zh-CN", { hour12: false })}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-medium">{m.subject}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {m.template}
                      {m.status === "bounced" ? " · 已退信" : ""}
                      {m.attachments.length ? ` · ${m.attachments.length} 个附件` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {showDetail && (
          <section aria-label="邮件正文" className={cn("min-w-0 md:flex-1", current ? cn(PANEL, "p-4 md:p-6") : "max-md:hidden")}>
            {!current ? (
              <EmptyState icon={MailIcon} title="选一封邮件" description="左侧点开后在这里看正文、链接与附件。" />
            ) : (
              <article className="flex flex-col gap-4">
                <div>
                  <h2 className="text-lg leading-snug font-semibold [overflow-wrap:anywhere]">{current.subject}</h2>
                  <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    发给 {current.to} · {current.template} · {current.status === "bounced" ? "已退信" : "已送达"}
                  </p>
                </div>
                <p className="text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{current.body}</p>
                {current.links.length > 0 && (
                  <ul className="flex flex-col gap-1 max-md:gap-0">
                    {current.links.map((l) => (
                      <li key={l.url}>
                        <a href={l.url} className="text-sm break-all text-(--semantic-color-text-link) underline-offset-4 hover:underline max-md:block max-md:py-3">
                          {l.label}：{l.url}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {current.attachments.length > 0 && (
                  <ul className="flex flex-col gap-1 max-md:gap-0">
                    {current.attachments.map((a) => (
                      <li key={a.fileId}>
                        <a href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1.5 text-sm text-(--semantic-color-text-link) underline-offset-4 hover:underline max-md:flex max-md:py-3">
                          <PaperclipIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{a.name}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                <div>
                  <Button variant="outline" disabled={current.status === "bounced" || bounce.isPending} onClick={() => bounce.mutate(current.id)}>
                    {current.status === "bounced" ? "已标记退信" : "标记退信"}
                  </Button>
                </div>
              </article>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
