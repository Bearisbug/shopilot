"use client";

import {
  BadgeCheckIcon,
  BellIcon,
  BotIcon,
  ChartColumnBigIcon,
  CircleHelpIcon,
  ClipboardCheckIcon,
  EllipsisIcon,
  LayoutDashboardIcon,
  LibraryBigIcon,
  MessageSquareHeartIcon,
  PanelBottomIcon,
  ReceiptIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Me } from "@/contracts/auth";
import type { NavSummary } from "@/contracts/nav";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ROLE_LABEL } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { activeGroupKey, moduleOf, navModules, wbGroupHref, type NavModule, type NavModuleId } from "./nav-modules";
import { SearchForm, useDialogHref, useSearchShortcut } from "./topbar";

type Icon = React.ComponentType<{ className?: string }>;

/** 模块图标与当前模块的胶囊色（色值在 globals.css 的 --nav-*） */
const LOOK: Record<NavModuleId, { icon: Icon; fill: string }> = {
  today: { icon: LayoutDashboardIcon, fill: "bg-(--nav-today)" },
  wb: { icon: PanelBottomIcon, fill: "bg-(--nav-wb)" },
  tickets: { icon: ClipboardCheckIcon, fill: "bg-(--nav-tickets)" },
  orders: { icon: ReceiptIcon, fill: "bg-(--nav-orders)" },
  dashboard: { icon: ChartColumnBigIcon, fill: "bg-(--nav-dashboard)" },
  knowledge: { icon: LibraryBigIcon, fill: "bg-(--nav-knowledge)" },
  quality: { icon: BadgeCheckIcon, fill: "bg-(--nav-quality)" },
  voc: { icon: MessageSquareHeartIcon, fill: "bg-(--nav-voc)" },
  reception: { icon: BotIcon, fill: "bg-(--nav-reception)" },
  admin: { icon: SettingsIcon, fill: "bg-(--nav-admin)" },
};

const countText = (n: number) => (n > 99 ? "99+" : String(n));
const withCount = (label: string, n?: number) => (n ? `${label}，${countText(n)} 项待处理` : label);

const CAPSULE = "state-layer focus-ring flex h-9 shrink-0 items-center rounded-full border text-sm font-medium whitespace-nowrap";
const IDLE = "border-(--shell-capsule-edge) bg-(--shell-capsule)";
const ROUND = "state-layer focus-ring relative flex size-9 shrink-0 items-center justify-center rounded-full";

/** 非当前模块按这个顺序保留名称：放不下时从后往前先收成图标 */
const LABEL_KEEP: NavModuleId[] = ["wb", "tickets", "dashboard", "orders", "knowledge", "quality", "voc", "reception", "admin", "today"];

/**
 * 放不下时逐级收：第 n 级把按 LABEL_KEEP 排在最后的 n 个非当前模块收成图标；最高一级（max）只留当前模块，其余收进「更多」。
 * 每一级所需的宽度在那一级量出来记住，变宽到够用时退回上一级；模块或计数变了从 0 重新量。
 */
function useFit(ref: React.RefObject<HTMLElement | null>, key: string, max: number): number {
  const [level, setLevel] = useState(0);
  const [measuredKey, setMeasuredKey] = useState(key);
  const need = useRef<number[]>([]);
  if (measuredKey !== key) {
    setMeasuredKey(key);
    setLevel(0);
  }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const avail = el.clientWidth;
      if (level < max) {
        need.current[level] = el.scrollWidth;
        if (el.scrollWidth > avail + 1) {
          setLevel(level + 1);
          return;
        }
      }
      if (level > 0 && avail >= need.current[level - 1]) setLevel(level - 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, level, key, max]);
  return Math.min(level, max);
}

/** 横向滚动的分组：当前分组滚进可见区；两端还有内容时渐隐（RESP-048） */
function useGroupStrip(ref: React.RefObject<HTMLUListElement | null>, active: string | null, shrink: boolean) {
  const [fade, setFade] = useState<"start" | "end" | "both" | undefined>(undefined);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setFade(start && end ? "both" : start ? "start" : end ? "end" : undefined);
    };
    const reveal = () => {
      const cur = el.querySelector<HTMLElement>('[aria-current="page"]');
      if (cur && shrink) {
        const frame = el.getBoundingClientRect();
        const item = cur.getBoundingClientRect();
        // 以滚动窗口为参照，给左右渐隐各留出空间。窄到放不下时优先露出名称。
        const pad = Math.max(0, Math.min(24, (frame.width - item.width) / 2));
        if (item.left < frame.left + pad) el.scrollLeft += item.left - frame.left - pad;
        else if (item.right > frame.right - pad) el.scrollLeft += item.right - frame.right + pad;
      }
      update();
    };
    reveal();
    // 滚动时每帧最多算一次（PERF-016）
    let frame = 0;
    const onScroll = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          update();
        });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(reveal);
    ro.observe(el);
    for (const item of el.children) ro.observe(item);
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [ref, active, shrink]);
  return fade;
}

function ActiveCapsule({ mod, groupHref, activeKey, shrink }: { mod: NavModule; groupHref: (key: string, href: string) => string; activeKey: string | null; shrink: boolean }) {
  const { icon: Icon, fill } = LOOK[mod.id];
  const stripRef = useRef<HTMLUListElement>(null);
  const fade = useGroupStrip(stripRef, activeKey, shrink);
  return (
    <div className={cn("flex h-9 items-center rounded-full border border-(--semantic-color-text-on-inverse)/15 pr-1", fill, shrink ? "min-w-0" : "shrink-0")}>
      <Link
        href={mod.href}
        prefetch
        aria-current={activeKey === null ? "page" : undefined}
        aria-label={mod.groups.length === 0 ? withCount(mod.label, mod.badge) : undefined}
        className="state-layer focus-ring flex h-full shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap max-md:gap-1 max-md:px-2"
      >
        <Icon className="size-5 shrink-0" />
        <span className={mod.groups.length ? "max-md:sr-only" : undefined}>{mod.label}</span>
        {mod.groups.length === 0 && mod.badge ? <span className="text-xs tabular-nums">{countText(mod.badge)}</span> : null}
      </Link>
      {mod.groups.length > 0 && (
        <ul
          ref={stripRef}
          aria-label={`${mod.label}分组`}
          data-fade={shrink ? fade : undefined}
          data-hscroll={shrink ? "intended" : undefined}
          className={cn(
            "flex items-center gap-1 pr-2",
            shrink &&
              "min-w-0 scroll-px-6 overflow-x-auto [scrollbar-width:none] data-[fade=both]:[mask-image:linear-gradient(to_right,transparent,#000_1.5rem,#000_calc(100%-1.5rem),transparent)] data-[fade=end]:[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] data-[fade=start]:[mask-image:linear-gradient(to_right,transparent,#000_1.5rem)]",
          )}
        >
          {mod.groups.map((g) => {
            const current = g.key === activeKey;
            return (
              <li key={g.key} className="shrink-0">
                <Link
                  href={groupHref(g.key, g.href)}
                  prefetch
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "state-layer focus-ring flex h-7 items-center gap-1 rounded-full px-2 text-sm whitespace-nowrap",
                    current ? "bg-white/15 font-semibold text-(--semantic-color-text-on-inverse)" : "text-(--semantic-color-text-on-inverse)/80",
                  )}
                >
                  {g.label}
                  {g.count ? <span className="text-xs tabular-nums">{countText(g.count)}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function IdleCapsule({ mod, iconOnly }: { mod: NavModule; iconOnly: boolean }) {
  const { icon: Icon } = LOOK[mod.id];
  if (iconOnly)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={mod.href} prefetch aria-label={withCount(mod.label, mod.badge)} className={cn(ROUND, "border", IDLE)}>
            <Icon className="size-5" />
            {mod.badge ? <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-primary" /> : null}
          </Link>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          {withCount(mod.label, mod.badge)}
        </TooltipContent>
      </Tooltip>
    );
  return (
    <Link href={mod.href} prefetch aria-label={withCount(mod.label, mod.badge)} className={cn(CAPSULE, IDLE, "gap-2 px-3.5")}>
      <Icon className="size-5 shrink-0" />
      {mod.label}
      {mod.badge ? (
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-(--semantic-color-text-on-inverse) px-1.5 text-xs font-semibold text-(--semantic-color-surface-inverse) tabular-nums">
          {countText(mod.badge)}
        </span>
      ) : null}
    </Link>
  );
}

/** 放不下的模块：站点导航用普通链接列表（INT-060），不用菜单角色 */
function MoreMenu({ mods, dialogHref }: { mods: NavModule[]; dialogHref: (d: string) => string }) {
  const [open, setOpen] = useState(false);
  const attention = mods.some((m) => m.badge);
  const row = "state-layer focus-ring flex h-10 items-center gap-3 rounded-md px-3 text-sm";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={attention ? "更多入口，有待处理" : "更多入口"} className={cn(ROUND, "border", IDLE)}>
        <EllipsisIcon className="size-5" />
        {attention ? <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-primary" /> : null}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={10} className="w-60 p-1">
        <ul>
          {mods.map((m) => {
            const { icon: Icon } = LOOK[m.id];
            return (
              <li key={m.id}>
                <Link href={m.href} prefetch aria-label={withCount(m.label, m.badge)} className={row} onClick={() => setOpen(false)}>
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1">{m.label}</span>
                  {m.badge ? <span className="text-xs text-muted-foreground tabular-nums">{countText(m.badge)}</span> : null}
                </Link>
              </li>
            );
          })}
          <li className="md:hidden">
            <Link href={dialogHref("help")} scroll={false} className={row} onClick={() => setOpen(false)}>
              <CircleHelpIcon className="size-4 shrink-0" />
              帮助
            </Link>
          </li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** 工作台没有顶栏：搜索从底栏弹出，⌘K 同样打开 */
function BarSearch() {
  const pathname = usePathname();
  // 记下在哪个地址打开的：回车跳到搜索页后自然收起
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const setOpen = (o: boolean) => setOpenAt(o ? pathname : null);
  const inputRef = useRef<HTMLInputElement>(null);
  useSearchShortcut(() => setOpen(true));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label="搜索" className={cn(ROUND, "text-(--semantic-color-text-on-inverse)")}>
        <SearchIcon className="size-5" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={10}
        className="w-[min(26rem,calc(100vw-1rem))] p-1"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <SearchForm inputRef={inputRef} className="flex" onEscape={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * 全局底栏（FLOW-NAV、REQ-OPS-003）：左边账号，中间模块胶囊（当前模块上色并展开分组），右边搜索、通知、帮助与字标。
 * 窄屏只留当前模块，其余收进「更多」；手机上正在输入时整条收起，不挡回复框。
 */
export function BottomBar({ me, permissions, summary }: { me?: Me; permissions?: string[]; summary?: NavSummary }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const dialogHref = useDialogHref();
  const navRef = useRef<HTMLElement>(null);
  // 取不到本人信息时按员工的入口显示（权限为空），不一直停在骨架
  const ready = permissions !== undefined;
  const mods = permissions ? navModules({ permissions, role: me?.active.role ?? "agent", summary }) : [];
  const activeId = moduleOf(pathname);
  const view = params.get("view");
  const c = summary?.counts;
  const idle = mods.filter((m) => m.id !== activeId);
  const level = useFit(navRef, `${mods.map((m) => m.id).join()}|${activeId}|${c ? Object.values(c).join() : ""}|${summary?.ticketsBadge}|${summary?.shopsAttention}`, idle.length + 1);
  const more = level > idle.length;
  const iconOnly = new Set(
    idle
      .map((m) => m.id)
      .sort((a, b) => LABEL_KEEP.indexOf(a) - LABEL_KEEP.indexOf(b))
      .slice(idle.length - Math.min(level, idle.length)),
  );
  const labeled = (m: NavModule) => m.id === activeId || !iconOnly.has(m.id);
  // 「更多」里留下的锚点：当前模块；当前地址不属于可见模块时留工作台
  const anchor = mods.some((m) => m.id === activeId) ? activeId : "wb";
  const shown = more ? mods.filter((m) => m.id === anchor) : mods;
  const hidden = more ? mods.filter((m) => !shown.includes(m)) : [];
  const groupHref = (key: string, href: string) => (activeId === "wb" ? wbGroupHref(key, params) : href);
  const role = me?.active.role;
  const unread = summary?.unreadNotifications ?? 0;
  const onInverse = "text-(--semantic-color-text-on-inverse)";

  return (
    <div
      className={cn(
        "app-dock box-content flex h-12 shrink-0 items-center gap-1.5 bg-(--shell-bar) pr-[max(0.75rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(0.375rem,env(safe-area-inset-left))]",
        onInverse,
        "max-md:group-has-[main_input:focus]/shell:hidden max-md:group-has-[main_textarea:focus]/shell:hidden",
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            href={dialogHref("account")}
            scroll={false}
            aria-label={me ? `账号与商户切换：${me.user.name}，${me.active.merchantName}${role ? ROLE_LABEL[role] : ""}` : "账号与商户切换"}
            className={cn(ROUND, "bg-primary text-sm font-semibold text-primary-foreground")}
          >
            {me?.user.name.slice(0, 1).toUpperCase() ?? ""}
          </Link>
        </TooltipTrigger>
        {me && (
          <TooltipContent side="top" sideOffset={8}>
            {`${me.user.name}，${me.active.merchantName}${role ? ROLE_LABEL[role] : ""}`}
          </TooltipContent>
        )}
      </Tooltip>

      <nav ref={navRef} aria-label="主导航" className="flex min-w-0 flex-1 items-center overflow-hidden">
        {!ready ? (
          <div aria-busy="true" aria-label="正在加载导航" className="flex items-center gap-1.5">
            {["w-28", "w-20", "w-20"].map((w, i) => (
              <span key={i} className={cn("h-9 rounded-full bg-(--shell-capsule) motion-safe:animate-pulse", w)} />
            ))}
          </div>
        ) : (
          <ul className={cn("flex items-center gap-1.5", more && "min-w-0")}>
            {shown.map((m, i) => (
              <li key={m.id} className={cn("flex items-center", m.id === activeId && more ? "min-w-0" : "shrink-0")}>
                {/* 两个带名称的胶囊之间画竖线（参考图），图标之间不画 */}
                {i > 0 && labeled(m) && labeled(shown[i - 1]) && <span aria-hidden className="mr-3 ml-1.5 h-2.5 w-0.5 shrink-0 bg-(--shell-separator)" />}
                {m.id === activeId ? (
                  <ActiveCapsule mod={m} groupHref={groupHref} activeKey={activeGroupKey(m, pathname, view)} shrink={more} />
                ) : (
                  <IdleCapsule mod={m} iconOnly={iconOnly.has(m.id)} />
                )}
              </li>
            ))}
            {hidden.length > 0 && (
              <li className="shrink-0">
                <MoreMenu mods={hidden} dialogHref={dialogHref} />
              </li>
            )}
          </ul>
        )}
      </nav>

      <div className="flex shrink-0 items-center gap-1">
        <BarSearch />
        <Link href={dialogHref("notifications")} scroll={false} className={ROUND} aria-label={unread ? `通知，${unread} 条未读` : "通知"}>
          <BellIcon className="size-5" />
          {unread > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" />}
        </Link>
        <Link href={dialogHref("help")} scroll={false} className={cn(ROUND, "max-md:hidden")} aria-label="帮助">
          <CircleHelpIcon className="size-5" />
        </Link>
        <span className="hidden pl-3 font-mono text-base font-bold tracking-tight md:block">Shopilot</span>
      </div>
    </div>
  );
}
