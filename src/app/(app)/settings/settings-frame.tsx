"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRingIcon, Building2Icon, DatabaseIcon, ReceiptTextIcon, ScrollTextIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { MerchantView } from "@/contracts/settings";
import { PageHeader, PageScroll } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/settings", label: "商户资料", icon: Building2Icon },
  { href: "/settings/invoice", label: "开票资料", icon: ReceiptTextIcon },
  { href: "/settings/notify", label: "通知", icon: BellRingIcon },
  { href: "/settings/security", label: "安全与登录", icon: ShieldCheckIcon },
  { href: "/settings/data", label: "数据与隐私", icon: DatabaseIcon },
  { href: "/settings/audit", label: "审计日志", icon: ScrollTextIcon },
] as const;

export function useMerchant() {
  return useQuery({ queryKey: ["merchant"], queryFn: () => api.get<MerchantView>("/api/v1/merchant") });
}

/** 页内筛选写进 URL（INT-020）；等于默认值时从 URL 去掉 */
export function useQueryParam(name: string, fallback: string) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = params.get(name) ?? fallback;
  const set = (v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v === fallback) next.delete(name);
    else next.set(name, v);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return [value, set] as const;
}

/** 待删除横幅（PAGE-SETTINGS 页态）：显示清除日期，所有者可撤销 */
function DeletionBanner({ me }: { me: Me }) {
  const merchant = useMerchant();
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => api.post("/api/v1/merchant/deletion/cancel"),
    onSuccess: () => {
      toast.success("已撤销删除。成员保持停用，需要时在团队与权限逐个重新启用；店铺需要重新授权。");
      qc.invalidateQueries({ queryKey: ["merchant"] });
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const deletion = merchant.data?.deletion;
  if (!deletion) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-(--semantic-radius-lg) bg-(--semantic-color-feedback-warning-soft) px-4 py-3.5 md:px-5">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <TriangleAlertIcon className="mt-0.5 size-5 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium text-pretty">商户待删除，{inTz(deletion.purgeAt, me.active.timezone, "yyyy-MM-dd HH:mm")} 清除全部业务数据</p>
          <p className="mt-0.5 text-sm text-pretty text-foreground/80">店铺已断开，除所有者外的成员已停用。清除前所有者可以撤销；撤销后成员保持停用，店铺需要重新授权。</p>
        </div>
      </div>
      {me.active.isOwner && (
        <Button variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          {cancel.isPending && <Spinner />}
          撤销删除
        </Button>
      )}
    </div>
  );
}

/** 设置行：左边是名称与说明，右边是控件或当前取值。放不下时控件整体换到说明下方，不挤压文字 */
export function SettingRow({ title, desc, htmlFor, children }: { title: string; desc?: React.ReactNode; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-44">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-sm font-medium">
            {title}
          </label>
        ) : (
          <p className="text-sm font-medium">{title}</p>
        )}
        {desc && <p className="mt-0.5 text-xs leading-relaxed text-pretty text-muted-foreground">{desc}</p>}
      </div>
      <div className="shrink-0 text-sm">{children}</div>
    </div>
  );
}

/** 横向分组条哪一侧还有没露出的分组，就在哪一侧渐隐（RESP-016）；取值写进 .group-strip 的 data-fade */
function useStripFade(ref: React.RefObject<HTMLElement | null>) {
  const [fade, setFade] = useState<"start" | "end" | "both">();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setFade(start && end ? "both" : start ? "start" : end ? "end" : undefined);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ref]);
  return fade;
}

/**
 * 商户设置的公共骨架：标题、待删除横幅、分组导航（宽屏左侧 200px 列，窄屏顶部横向条）。
 * 正文列最宽 56rem，表单行不被拉散；wide 给需要整行宽度的表格和并排预览；aside 是宽屏右侧 20rem 的辅助栏，窄一些时排到正文下方
 */
export function SettingsFrame({ me, facts, aside, wide, children }: { me: Me; facts?: React.ReactNode; aside?: React.ReactNode; wide?: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);
  const fade = useStripFade(listRef);
  // 窄屏横向条放不下全部分组时，把当前分组滚进可见区域
  useEffect(() => {
    const ul = listRef.current;
    const current = ul?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!ul || !current || ul.scrollWidth <= ul.clientWidth) return;
    ul.scrollLeft = Math.max(0, current.offsetLeft - ul.offsetLeft - 16);
  }, [pathname]);
  return (
    <PageScroll>
      <PageHeader title="商户设置" facts={facts ?? " "} />
      <DeletionBanner me={me} />
      <div
        className={cn(
          "grid grid-cols-1 items-start gap-4 lg:gap-x-6",
          aside ? "lg:grid-cols-[200px_minmax(0,56rem)] xl:grid-cols-[200px_minmax(0,56rem)_minmax(0,20rem)]" : wide ? "lg:grid-cols-[200px_minmax(0,1fr)]" : "lg:grid-cols-[200px_minmax(0,56rem)]",
        )}
      >
        <nav aria-label="商户设置分组" className="min-w-0 lg:sticky lg:top-0">
          <ul ref={listRef} data-hscroll="intended" data-fade={fade} className={cn("scroll-nav -m-1 flex gap-1 overflow-x-auto p-1 lg:m-0 lg:flex-col lg:overflow-x-visible lg:p-0", fade && "group-strip")}>
            {NAV.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <li key={item.href} className="shrink-0">
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "state-layer focus-ring flex h-10 items-center gap-2.5 rounded-md px-3 text-sm whitespace-nowrap lg:h-9",
                      active ? "bg-accent font-semibold text-foreground" : "text-foreground/70",
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", active && "text-(--semantic-color-dashboard-blue-text)")} aria-hidden />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
        {aside && <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 xl:col-start-auto">{aside}</div>}
      </div>
    </PageScroll>
  );
}
