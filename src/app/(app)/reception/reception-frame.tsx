"use client";

import { ClipboardListIcon, ClockIcon, LibraryBigIcon, MessageSquareQuoteIcon, StoreIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Facts } from "@/components/common/facts";
import { PageHeader, PageScroll } from "@/components/shell/page";
import { useMarkerSlide } from "@/components/ui/marker-slide";
import { useCan } from "@/hooks/use-me";
import type { Permission } from "@/lib/permissions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * 按权限显示：组长只有 knowledge.manage，只看到「知识库」。
 * hint 不超过 13 个全角字：224px 的侧栏里 12px 的说明一行最多放 14 个。
 */
const SUB_NAV: Array<{ href: string; label: string; hint: string; icon: React.ComponentType<{ className?: string }>; perm: Permission }> = [
  { href: "/reception", label: "店铺模式", hint: "各店工作时间内外的模式", icon: StoreIcon, perm: "reception.manage" },
  { href: "/reception/hours", label: "工作时间与转人工", hint: "排班、节假日、转人工、时限", icon: ClockIcon, perm: "reception.manage" },
  { href: "/reception/prompts", label: "语气与提示词", hint: "语气、阶段提示词、快捷回复", icon: MessageSquareQuoteIcon, perm: "reception.manage" },
  { href: "/reception/tickets", label: "工单类型与时限", hint: "建单、时限、负责人、提醒", icon: ClipboardListIcon, perm: "reception.manage" },
  { href: "/reception/knowledge", label: "知识库", hint: "问答与经验卡", icon: LibraryBigIcon, perm: "knowledge.manage" },
];

/**
 * 页头在 md 以下改成两行：第一行标题和操作，第二行摘要占整行，摘要再长也不把「保存」挤到下一行；
 * md 及以上标题块可收缩。选择器按 PageHeader 的结构写：第一个 div 是标题块（h1 + p），最后一个 div 是操作区。
 */
const HEADER_LAYOUT =
  "max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-y-1 max-md:[&>div:first-child]:contents max-md:[&>div:first-child>p]:col-span-2 max-md:[&>div:first-child>p]:row-start-2 max-md:[&>div:first-child>p]:mt-0 md:[&>div:first-child]:flex-1 [&>div:last-child]:min-h-9";

/** 没有摘要时用不换行空格（U+00A0）撑住摘要那一行：普通空格不产生行盒，加载态的正文起点会比就绪态高一行 */
const EMPTY_FACTS = String.fromCharCode(0xa0);

/** 未保存标记，页头和行内共用。show 为 false 时照样占位，出现时不挤动旁边的内容 */
export function UnsavedMark({ show, className }: { show: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap", !show && "invisible", className)}>
      <span className="size-1.5 rounded-full bg-(--semantic-color-feedback-warning)" />
      未保存
    </span>
  );
}

/**
 * 有未保存修改时拦住离开：刷新、关页走浏览器原生确认；站内链接（侧栏、子导航、顶栏）先弹确认。
 * 浏览器后退不拦：App Router 没有可靠的路由阻断。
 */
function useLeaveGuard(dirty: boolean) {
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    // 捕获阶段先于 Link 的 onClick；只拦会换页的同源链接，新标签打开放行
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname + url.search === location.pathname + location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingHref(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("click", onClick, true);
    };
  }, [dirty]);
  return {
    dialog: (
      <AlertDialog open={pendingHref !== null} onOpenChange={(o) => !o && setPendingHref(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>离开会丢失未保存的修改</AlertDialogTitle>
            <AlertDialogDescription>这一页有还没保存的修改。要保留，先留下并点右上角「保存」。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>留下</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                const href = pendingHref;
                setPendingHref(null);
                if (href) router.push(href);
              }}
            >
              放弃并离开
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}

/**
 * 接待设置各子页共用：页头 + 分组导航 + 未保存标记；dirty 为子页是否有未保存的修改。
 * 分组导航只在 xl 显示为左侧列表；xl 以下同一组入口由外壳提供（手机在内容上方，md 起在底栏当前模块里）。
 */
export function ReceptionFrame({ facts, dirty = false, children }: { facts?: React.ReactNode; dirty?: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const guard = useLeaveGuard(dirty);
  const can = useCan();
  // 每个子页各自渲染这份导航，换分组时重新挂载：选中底色从上一页导航的位置滑过来
  const slide = useMarkerSlide<HTMLUListElement>('a[aria-current="page"]', "reception-nav");
  return (
    <PageScroll>
      {/* 各分组传来的事实按「 · 」分项，排成间距分隔、整项换行的一行，与商户设置相同 */}
      <PageHeader title="接待设置" facts={typeof facts === "string" ? <Facts items={facts.split(" · ")} /> : (facts ?? EMPTY_FACTS)} className={HEADER_LAYOUT}>
        <UnsavedMark show={dirty} />
      </PageHeader>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[224px_minmax(0,1fr)] xl:gap-6">
        <nav aria-label="接待设置分组" className="hidden min-w-0 xl:sticky xl:top-0 xl:block">
          <ul ref={slide} className="flex flex-col gap-1">
            {SUB_NAV.filter((item) => can(item.perm)).map((item) => {
              const active = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "state-layer focus-ring flex items-start gap-3 rounded-md border border-transparent px-3 py-2 text-sm",
                      active && "border-(--semantic-color-dashboard-cyan-strong) bg-(--semantic-color-dashboard-cyan-soft) font-semibold",
                    )}
                  >
                    <item.icon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-dashboard-cyan-text)" />
                    <span className="min-w-0">
                      <span className="block">{item.label}</span>
                      <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{item.hint}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </div>
      {guard.dialog}
    </PageScroll>
  );
}
