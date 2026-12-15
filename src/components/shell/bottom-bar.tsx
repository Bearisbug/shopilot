"use client";

import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import {
  AudioLinesIcon,
  BellIcon,
  BookOpenTextIcon,
  BotMessageSquareIcon,
  ChartNoAxesCombinedIcon,
  CircleHelpIcon,
  ClipboardCheckIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
  NotebookTabsIcon,
  PackageIcon,
  SearchIcon,
  SettingsIcon,
  UserRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Me } from "@/contracts/auth";
import type { ConversationList, ConvView } from "@/contracts/conversations";
import type { NavSummary } from "@/contracts/nav";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ROLE_LABEL } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { activeGroupKey, conversationListKey, moduleOf, navModules, wbGroupHref, type NavModule, type NavModuleId } from "./nav-modules";
import { SearchForm, useDialogHref, useSearchShortcut } from "./topbar";

type Icon = React.ComponentType<{ className?: string }>;

const ICON: Record<NavModuleId, Icon> = {
  today: LayoutDashboardIcon,
  wb: MessagesSquareIcon,
  tickets: NotebookTabsIcon,
  orders: PackageIcon,
  dashboard: ChartNoAxesCombinedIcon,
  knowledge: BookOpenTextIcon,
  quality: ClipboardCheckIcon,
  voc: AudioLinesIcon,
  reception: BotMessageSquareIcon,
  admin: SettingsIcon,
};

const countText = (n: number) => (n > 99 ? "99+" : String(n));
const withCount = (label: string, n?: number) => (n ? `${label}，${countText(n)} 项待处理` : label);

const TOOL = "state-layer focus-ring relative flex size-9 shrink-0 items-center justify-center rounded-md";
const TAB = "state-layer focus-ring relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-xs text-(--semantic-color-text-on-inverse)/75 aria-[current]:bg-(--semantic-color-text-on-inverse)/12 aria-[current]:font-semibold aria-[current]:text-(--semantic-color-text-on-inverse)";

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

const shortLabels: Partial<Record<ConvView, string>> = { mine: "我的", team: "他人" };

function GroupLinks({ mod, compact = false, mobile = false }: { mod: NavModule; compact?: boolean; mobile?: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const active = activeGroupKey(mod, pathname, params.get("view"));
  const stripRef = useRef<HTMLUListElement>(null);
  const fade = useGroupStrip(stripRef, active, compact);
  const qc = useQueryClient();
  const wb = mod.id === "wb";
  const filtered = wb && (params.has("platform") || params.has("shop"));
  const key = conversationListKey(params.get("view") ?? "queue", params.get("platform") ?? "all", params.get("shop") ?? "all");
  const counts = useSyncExternalStore(
    useCallback((notify) => wb ? qc.getQueryCache().subscribe(notify) : () => {}, [qc, wb]),
    () => wb ? qc.getQueryData<InfiniteData<ConversationList>>(key)?.pages[0]?.counts : undefined,
    () => undefined,
  );
  return (
    <ul
      ref={stripRef}
      aria-label={`${mod.label}分组`}
      data-fade={compact ? fade : undefined}
      data-hscroll={compact ? "intended" : undefined}
      className={cn("flex min-w-0 items-center gap-0.5", compact && "group-strip overflow-x-auto [scrollbar-width:none]", mobile && "w-full")}
    >
      {mod.groups.map((g) => {
        const count = counts?.[g.key as ConvView] ?? (filtered ? undefined : g.count);
        const label = mobile && wb ? shortLabels[g.key as ConvView] ?? g.label : g.label;
        return (
          <li key={g.key} className={cn("shrink-0", mobile && "grow")}>
            <Link
              href={mod.id === "wb" ? wbGroupHref(g.key, params) : g.href}
              prefetch
              aria-label={count ? `${g.label}，${count} 项` : g.label}
              aria-current={g.key === active ? "page" : undefined}
              className={cn(
                "state-layer focus-ring flex items-center gap-1 rounded-sm px-2 font-medium whitespace-nowrap",
                mobile
                  ? "h-10 justify-center px-1.5 text-xs text-muted-foreground min-[375px]:text-[13px] aria-[current=page]:bg-accent aria-[current=page]:text-(--semantic-color-text-link) [--focus-ring-offset:-2px]"
                  : "h-7 text-[13px] text-(--semantic-color-text-on-inverse)/80 aria-[current=page]:bg-(--semantic-color-text-on-inverse) aria-[current=page]:text-(--semantic-color-surface-inverse)",
              )}
            >
              {label}
              {count ? <span className="text-xs tabular-nums">{countText(count)}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

type NavProps = { me?: Me; permissions?: string[]; summary?: NavSummary };

function useModules({ me, permissions, summary }: NavProps) {
  return permissions ? navModules({ permissions, role: me?.active.role ?? "agent", summary }) : [];
}

/** 手机把二级入口放在内容上方。正在与买家对话时，返回列表后再切换分组。 */
export function MobileGroups(props: NavProps) {
  const pathname = usePathname();
  const mod = useModules(props).find((m) => m.id === moduleOf(pathname));
  if (!mod?.groups.length || pathname.startsWith("/wb/")) return null;
  return (
    <nav aria-label={`${mod.label}分组导航`} className="flex shrink-0 border-b bg-card px-2 py-1 md:hidden">
      <GroupLinks mod={mod} mobile compact />
    </nav>
  );
}

function ModuleLink({ mod, active, iconOnly, compact }: { mod: NavModule; active: boolean; iconOnly: boolean; compact: boolean }) {
  const Icon = ICON[mod.id];
  const link = (
    <Link
      href={mod.href}
      prefetch
      aria-current={active && !mod.groups.length ? "page" : undefined}
      aria-label={withCount(mod.label, active ? undefined : mod.badge)}
      className={cn(TOOL, !iconOnly && "w-auto gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap", !active && "text-(--semantic-color-text-on-inverse)/80")}
    >
      <Icon className="size-5 shrink-0" />
      {!iconOnly && (mod.id === "orders" ? "订单" : mod.label)}
      {mod.badge && !active ? (
        iconOnly ? <Dot /> : <span className="rounded-sm bg-(--semantic-color-text-on-inverse)/15 px-1.5 text-xs tabular-nums">{countText(mod.badge)}</span>
      ) : null}
    </Link>
  );
  if (active) return (
    <div className="flex min-w-0 items-center gap-0.5 rounded-md border border-(--semantic-color-text-on-inverse)/10 bg-(--semantic-color-text-on-inverse)/10 pr-1">
      {link}
      {mod.groups.length > 0 && <GroupLinks mod={mod} compact={compact} />}
    </div>
  );
  if (!iconOnly) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>{withCount(mod.label, mod.badge)}</TooltipContent>
    </Tooltip>
  );
}

function Dot({ onIcon = false }: { onIcon?: boolean }) {
  return <span aria-hidden className={cn("absolute size-2 rounded-full bg-(--aui-blue)", onIcon ? "-top-0.5 -right-1.5" : "top-1 right-1")} />;
}

function MoreMenu({ mods, me, unread, mobile = false }: { mods: NavModule[]; me?: Me; unread?: number; mobile?: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const dialogHref = useDialogHref();
  const attention = unread || mods.some((mod) => mod.badge);
  const row = "state-layer focus-ring flex min-h-10 items-center gap-3 rounded-sm px-3 text-sm aria-[current]:bg-accent aria-[current]:text-(--semantic-color-text-link)";
  const current = moduleOf(pathname);
  const extra = [
    { key: "notifications", label: "通知", icon: BellIcon, count: unread },
    { key: "account", label: me ? `${me.user.name} · 账号与商户切换` : "账号与商户切换", icon: UserRoundIcon },
    { key: "help", label: "帮助", icon: CircleHelpIcon },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={attention ? "更多入口，有待处理" : "更多入口"}
        aria-current={mods.some((m) => m.id === current) || undefined}
        className={mobile ? cn(TAB, "md:hidden") : TOOL}
      >
        <span className="relative"><LayoutGridIcon className="size-5" />{attention ? <Dot onIcon /> : null}</span>
        {mobile && "更多"}
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="scroll-y max-h-(--radix-popover-content-available-height) w-64 p-1">
        <ul>
          {mods.map((mod) => {
            const Icon = ICON[mod.id];
            return (
              <li key={mod.id}>
                <Link href={mod.href} prefetch aria-current={current === mod.id ? "page" : undefined} className={row} onClick={() => setOpen(false)}>
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1">{mod.label}</span>
                  {mod.badge ? <span className="text-xs tabular-nums">{countText(mod.badge)}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
        {mobile && (
          <ul className="border-t pt-1">
            {extra.map(({ key, label, icon: Icon, count }) => (
              <li key={key}>
                <Link href={dialogHref(key)} scroll={false} className={row} onClick={() => setOpen(false)}>
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{label}</span>
                  {count ? <span className="text-xs tabular-nums">{countText(count)}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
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
      <PopoverTrigger aria-label="搜索" aria-current={pathname === "/search" ? "page" : undefined} className={cn(TAB, "md:size-9 md:min-h-0 md:flex-none")}>
        <SearchIcon className="size-5" />
        <span className="md:hidden">搜索</span>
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

/** 桌面逐级收起标签和模块，手机保留固定入口。 */
export function BottomBar({ me, permissions, summary }: NavProps) {
  const pathname = usePathname();
  const dialogHref = useDialogHref();
  const navRef = useRef<HTMLDivElement>(null);
  const mods = useModules({ me, permissions, summary });
  const activeId = moduleOf(pathname);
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
  // 「更多」里留下的锚点：当前模块；当前地址不属于可见模块时留工作台
  const anchor = mods.some((m) => m.id === activeId) ? activeId : "wb";
  const shown = more ? mods.filter((m) => m.id === anchor) : mods;
  const hidden = more ? mods.filter((m) => !shown.includes(m)) : [];
  const unread = summary?.unreadNotifications ?? 0;
  const account = me ? `账号与商户切换：${me.user.name}，${me.active.merchantName} · ${ROLE_LABEL[me.active.role]}` : "账号与商户切换";
  const primary = mods.filter((m) => ["wb", "tickets", "orders"].includes(m.id));

  return (
    <nav
      aria-label="主导航"
      className={cn(
        "app-dock box-content flex h-14 shrink-0 items-center border-t border-(--semantic-color-text-on-inverse)/10 bg-(--semantic-color-surface-inverse) pr-[max(0.5rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(0.5rem,env(safe-area-inset-left))] text-(--semantic-color-text-on-inverse) md:h-12 md:gap-2",
        // 输入框失焦发生在按钮按下与抬起之间。只按可用高度收起，避免工具栏在点击途中移位。
        pathname.startsWith("/wb/") && "max-md:[@media(height<32rem)]:hidden",
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={dialogHref("account")} scroll={false} aria-label={account} className={cn(TOOL, "size-8 rounded-full bg-(--semantic-color-text-on-inverse) text-sm font-semibold text-(--semantic-color-surface-inverse) max-md:hidden")}>
            {me?.user.name.slice(0, 1).toUpperCase()}
          </Link>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>{account}</TooltipContent>
      </Tooltip>
      <div ref={navRef} className="hidden min-w-0 flex-1 items-center overflow-hidden md:flex">
        {permissions === undefined ? (
          <div aria-busy="true" aria-label="正在加载导航" className="h-9 w-48 rounded-md bg-(--semantic-color-text-on-inverse)/10 motion-safe:animate-pulse" />
        ) : (
          <ul className={cn("flex items-center gap-1", more && "min-w-0")}>
            {shown.map((m) => (
              <li key={m.id} className={cn("flex items-center", m.id === activeId && more ? "min-w-0" : "shrink-0")}>
                <ModuleLink mod={m} active={m.id === activeId} iconOnly={iconOnly.has(m.id)} compact={more} />
              </li>
            ))}
            {hidden.length > 0 && <li className="shrink-0"><MoreMenu mods={hidden} /></li>}
          </ul>
        )}
      </div>
      {primary.map((mod) => {
        const Icon = ICON[mod.id];
        const label = mod.id === "orders" ? "订单" : mod.label;
        return (
          <Link
            key={mod.id}
            href={mod.href}
            prefetch
            aria-label={withCount(label, mod.badge)}
            aria-current={mod.id === activeId ? "page" : undefined}
            className={cn(TAB, "md:hidden")}
          >
            <span className="relative">
              <Icon className="size-5" />
              {mod.badge ? <span aria-hidden className="absolute -top-1 left-full ml-0.5 text-xs tabular-nums">{countText(mod.badge)}</span> : null}
            </span>
            {label}
          </Link>
        );
      })}
      <BarSearch />
      <MoreMenu mods={mods.filter((m) => !primary.includes(m))} me={me} unread={unread} mobile />
      <div className="hidden shrink-0 items-center gap-1 md:flex">
        <Link href={dialogHref("notifications")} scroll={false} className={TOOL} aria-label={unread ? `通知，${unread} 条未读` : "通知"}>
          <BellIcon className="size-5" />
          {unread > 0 && <Dot />}
        </Link>
        <Link href={dialogHref("help")} scroll={false} className={TOOL} aria-label="帮助">
          <CircleHelpIcon className="size-5" />
        </Link>
        <span className="hidden px-2 text-base font-semibold tracking-tight lg:block">Shopilot</span>
      </div>
    </nav>
  );
}
