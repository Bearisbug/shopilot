"use client";

import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import {
  AudioLinesIcon,
  BellIcon,
  BookOpenTextIcon,
  BotMessageSquareIcon,
  ChartNoAxesCombinedIcon,
  CheckIcon,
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
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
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

// 模块在桌面、手机、更多菜单中共用色相。字与底由当前明暗模式解析。
const MODULE_TONE = {
  today: "amber", wb: "blue", tickets: "orange", orders: "teal", dashboard: "purple",
  knowledge: "amber", quality: "green", voc: "pink", reception: "cyan", admin: "blue",
} as const satisfies Record<NavModuleId, string>;

function navTone(id: NavModuleId) {
  const base = `--semantic-color-dashboard-${MODULE_TONE[id]}`;
  return {
    "--nav-ink": `var(${base}-text)`,
    "--nav-soft": `var(${base}-soft)`,
    "--nav-strong": `var(${base}-strong)`,
  } as CSSProperties;
}

const countText = (n: number) => (n > 99 ? "99+" : String(n));
const withCount = (label: string, n?: number) => (n ? `${label}，${countText(n)} 项待处理` : label);

const TOOL = "state-layer focus-ring relative flex size-9 shrink-0 items-center justify-center rounded-md";
const TAB = "state-layer focus-ring nav-tab relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-xs text-muted-foreground aria-[current]:bg-(--nav-soft) aria-[current]:font-semibold aria-[current]:text-foreground";

/** 非当前模块按这个顺序保留名称：放不下时从后往前先收成图标 */
const LABEL_KEEP: NavModuleId[] = ["wb", "tickets", "dashboard", "orders", "knowledge", "quality", "voc", "reception", "admin", "today"];

/**
 * 先按 LABEL_KEEP 从后往前收成图标，再把非常用模块收进「更多」，最后只留当前模块和「更多」。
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
      className={cn("flex min-w-0 items-center gap-0.5", compact && "group-strip overflow-x-auto [scrollbar-width:none]", mobile && "w-full py-0.5")}
    >
      {mod.groups.map((g) => {
        const count = counts?.[g.key as ConvView] ?? (filtered ? undefined : g.count);
        const label = mobile && wb ? shortLabels[g.key as ConvView] ?? g.label : g.label;
        return (
          <li key={g.key} className={cn("shrink-0", mobile && "min-w-11 grow")}>
            <Link
              href={mod.id === "wb" ? wbGroupHref(g.key, params) : g.href}
              prefetch
              aria-label={count ? `${g.label}，${count} 项` : g.label}
              aria-current={g.key === active ? "page" : undefined}
              className={cn(
                "state-layer focus-ring flex items-center gap-1 rounded-sm px-2 font-medium whitespace-nowrap text-muted-foreground aria-[current]:font-semibold aria-[current]:text-foreground",
                mobile
                  ? "h-11 justify-center px-1.5 text-xs min-[375px]:text-[13px] aria-[current=page]:bg-(--nav-soft)"
                  : "h-7 text-[13px] aria-[current=page]:bg-card aria-[current=page]:shadow-field",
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
    <nav aria-label={`${mod.label}分组导航`} style={navTone(mod.id)} className="nav-focus flex shrink-0 border-b bg-card px-2 md:hidden">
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
      style={navTone(mod.id)}
      className={cn(TOOL, !iconOnly && "w-auto gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap", active ? "font-semibold text-foreground" : "text-muted-foreground")}
    >
      <Icon className="nav-glyph size-5 shrink-0" />
      {!iconOnly && (mod.id === "orders" ? "订单" : mod.label)}
      {mod.badge && !active ? (
        iconOnly ? <Dot /> : <span className="rounded-sm bg-(--nav-strong) px-1.5 text-foreground text-xs tabular-nums">{countText(mod.badge)}</span>
      ) : null}
    </Link>
  );
  if (active) return (
    <div style={navTone(mod.id)} className="nav-current flex min-w-0 items-center gap-0.5 rounded-md border border-(--nav-strong) bg-(--nav-soft) pr-1">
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
  return <span aria-hidden className={cn("absolute size-2 rounded-full bg-(--semantic-color-dashboard-red-text) ring-1 ring-card forced-colors:bg-[CanvasText] forced-colors:ring-[Canvas] forced-colors:forced-color-adjust-none", onIcon ? "-top-0.5 -right-1.5" : "top-1 right-1")} />;
}

function MoreMenu({ mods, me, unread, mobile = false }: { mods: NavModule[]; me?: Me; unread?: number; mobile?: boolean }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // 弹层挂在 body 上，切换布局隐藏原按钮时也要收起它。
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!open || !trigger) return;
    const observer = new ResizeObserver(() => {
      if (!trigger.getClientRects().length) setOpen(false);
    });
    observer.observe(trigger);
    return () => observer.disconnect();
  }, [open]);
  const pathname = usePathname();
  const dialogHref = useDialogHref();
  const attention = unread || mods.some((mod) => mod.badge);
  const row = "state-layer focus-ring flex min-h-11 items-center gap-3 rounded-sm px-3 text-sm aria-[current]:bg-(--nav-soft) aria-[current]:font-semibold";
  const current = moduleOf(pathname);
  const selected = mods.find((m) => m.id === current);
  const extra = [
    { key: "notifications", label: "通知", icon: BellIcon, count: unread },
    { key: "account", label: me ? `${me.user.name} · 账号与商户切换` : "账号与商户切换", icon: UserRoundIcon },
    { key: "help", label: "帮助", icon: CircleHelpIcon },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        ref={triggerRef}
        aria-label={attention ? "更多入口，有待处理" : "更多入口"}
        aria-current={selected ? true : undefined}
        style={navTone(selected?.id ?? "knowledge")}
        className={cn(
          mobile ? cn(TAB, "md:hidden") : cn(TOOL, "w-auto gap-1.5 px-2 text-sm font-medium whitespace-nowrap text-muted-foreground"),
          "aria-expanded:bg-(--nav-soft) aria-expanded:text-foreground aria-expanded:shadow-field aria-expanded:aria-[current]:bg-(--nav-strong)",
        )}
      >
        <span className="relative"><LayoutGridIcon className="nav-glyph size-5" />{attention ? <Dot onIcon /> : null}</span>
        更多
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="nav-focus scroll-y max-h-(--radix-popover-content-available-height) w-64 gap-1 p-1">
        <ul>
          {mods.map((mod) => {
            const Icon = ICON[mod.id];
            return (
              <li key={mod.id}>
                <Link href={mod.href} prefetch aria-current={current === mod.id ? "page" : undefined} style={navTone(mod.id)} className={row} onClick={() => setOpen(false)}>
                  <Icon className="nav-glyph size-5 shrink-0" />
                  <span className="flex-1">{mod.label}</span>
                  {mod.badge ? <span className="text-xs tabular-nums">{countText(mod.badge)}</span> : null}
                  {current === mod.id && <CheckIcon className="size-4 shrink-0 text-(--nav-ink)" />}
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
                  <Icon className="size-5 shrink-0 text-muted-foreground" />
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
      {/* 桌面上 md:-me-1 抵掉底栏间隔与工具组间隔的差，搜索、通知、帮助等距。 */}
      <PopoverTrigger aria-label="搜索" aria-current={pathname === "/search" ? "page" : undefined} className={cn(TAB, "aria-expanded:bg-(--nav-strong) aria-expanded:text-foreground md:-me-1 md:size-9 md:min-h-0 md:flex-none")}>
        <SearchIcon className="nav-glyph size-5" />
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
  const level = useFit(navRef, `${mods.map((m) => m.id).join()}|${activeId}|${c ? Object.values(c).join() : ""}|${summary?.ticketsBadge}|${summary?.shopsAttention}`, idle.length + 2);
  const more = level > idle.length;
  const compact = level > idle.length + 1;
  const iconOnly = new Set(
    idle
      .map((m) => m.id)
      .sort((a, b) => LABEL_KEEP.indexOf(a) - LABEL_KEEP.indexOf(b))
      .slice(idle.length - Math.min(level, idle.length)),
  );
  // 「更多」里留下的锚点：当前模块；当前地址不属于可见模块时留工作台
  const anchor = mods.some((m) => m.id === activeId) ? activeId : "wb";
  const primary = mods.filter((m) => ["wb", "tickets", "orders"].includes(m.id));
  const shown = more ? mods.filter((m) => m.id === anchor || (!compact && primary.includes(m))) : mods;
  const hidden = more ? mods.filter((m) => !shown.includes(m)) : [];
  const unread = summary?.unreadNotifications ?? 0;
  const account = me ? `账号与商户切换：${me.user.name}，${me.active.merchantName} · ${ROLE_LABEL[me.active.role]}` : "账号与商户切换";

  return (
    <nav
      aria-label="主导航"
      className={cn(
        "app-dock nav-focus box-content flex h-14 shrink-0 items-center border-t border-(--semantic-color-dashboard-blue-strong) bg-(--semantic-color-dashboard-blue-tint) pr-[max(0.5rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(0.5rem,env(safe-area-inset-left))] text-foreground md:h-12 md:gap-2",
        // 输入框失焦发生在按钮按下与抬起之间。只按可用高度收起，避免工具栏在点击途中移位。
        pathname.startsWith("/wb/") && "max-md:[@media(height<32rem)]:hidden",
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={dialogHref("account")} scroll={false} aria-label={account} className={cn(TOOL, "size-8 rounded-full bg-(--semantic-color-dashboard-teal-strong) text-sm font-semibold text-foreground max-md:hidden")}>
            {me?.user.name.slice(0, 1).toUpperCase()}
          </Link>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>{account}</TooltipContent>
      </Tooltip>
      {/* 模块组在头像与工具之间居中。用自动外边距，不用 justify-center：放不下时外边距归零、内容只向右溢出，useFit 量到的才是完整宽度。 */}
      <div ref={navRef} className="hidden min-w-0 flex-1 items-center overflow-hidden md:flex">
        {permissions === undefined ? (
          <div aria-busy="true" aria-label="正在加载导航" className="mx-auto h-9 w-48 rounded-md bg-(--nav-strong) motion-safe:animate-pulse" />
        ) : (
          <ul className={cn("mx-auto flex items-center gap-1", compact && "min-w-0")}>
            {shown.map((m) => (
              <li key={m.id} className={cn("flex items-center", m.id === activeId && compact ? "min-w-0" : "shrink-0")}>
                <ModuleLink mod={m} active={m.id === activeId} iconOnly={iconOnly.has(m.id)} compact={compact} />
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
            style={navTone(mod.id)}
            className={cn(TAB, "md:hidden")}
          >
            {/* 图标始终在标签的中轴上。计数排在图标右上角，离入口右缘留 4px；放不下时向左压住图标一角，99+ 仍在当前入口里。 */}
            <span className="relative flex w-full justify-center">
              <Icon className="nav-glyph size-5 shrink-0" />
              {mod.badge ? (
                <span aria-hidden className="absolute -top-1 right-1 left-[calc(50%+2px)] flex text-xs font-medium text-foreground tabular-nums before:w-2.5">
                  <span className={cn("shrink-0 rounded-sm px-0.5 ring-1", mod.id === activeId ? "bg-card ring-(--nav-strong)" : "bg-(--nav-strong) ring-(--semantic-color-dashboard-blue-tint)")}>{countText(mod.badge)}</span>
                </span>
              ) : null}
            </span>
            {label}
          </Link>
        );
      })}
      <BarSearch />
      <MoreMenu mods={mods.filter((m) => !primary.includes(m))} me={me} unread={unread} mobile />
      <div className="hidden shrink-0 items-center gap-1 md:flex">
        <Link href={dialogHref("notifications")} scroll={false} className={TOOL} aria-label={unread ? `通知，${unread} 条未读` : "通知"}>
          <BellIcon className="size-5 text-(--semantic-color-dashboard-orange-text)" />
          {unread > 0 && <Dot />}
        </Link>
        <Link href={dialogHref("help")} scroll={false} className={TOOL} aria-label="帮助">
          <CircleHelpIcon className="size-5 text-(--semantic-color-dashboard-cyan-text)" />
        </Link>
        {/* 窄于 xl 时这段宽度留给模块名称。 */}
        <span className="hidden px-2 text-base font-semibold tracking-tight xl:block">Shopilot</span>
      </div>
    </nav>
  );
}
