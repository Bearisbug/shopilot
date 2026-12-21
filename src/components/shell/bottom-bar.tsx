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
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type CSSProperties, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, ViewTransition } from "react";
import type { Me } from "@/contracts/auth";
import type { ConversationList, ConvView } from "@/contracts/conversations";
import type { NavSummary } from "@/contracts/nav";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMarkerSlide, useMergedRef } from "@/components/ui/marker-slide";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { autoPrefetch, constrainedNetwork } from "@/lib/constrained-network";
import { openDialogClick } from "@/lib/dialog-history";
import { ordersListQuery, ticketsDefaultQs, ticketsListQuery } from "@/lib/list-queries";
import { ROLE_LABEL } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { activeGroupKey, conversationListKey, moduleOf, navModules, wbGroupHref, workspaceHrefs, type NavModule, type NavModuleId } from "./nav-modules";
import { ModuleSwitch } from "./route-motion";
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

/** 一个模块的色相变量，写在元素的 style 上；底栏入口、手机分组条和主内容区各自带上 */
export function navTone(id: NavModuleId) {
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
 * 先按 LABEL_KEEP 从后往前收成图标，再把非常用模块收进「更多」，再把「更多」收成图标、工作台分组换短名称，
 * 最后只留当前模块和「更多」。
 * 每一级所需的宽度在那一级量出来记住，变宽到够用时退回上一级。layout（有哪些模块、当前是哪个）变了从 0 重新量；
 * sizes（各处计数）变了留在当前一级，放不下再往上收：不回到 0，开着的「更多」菜单不会因为计数变了被卸掉。
 */
function useFit(ref: React.RefObject<HTMLElement | null>, layout: string, sizes: string, max: number): number {
  const [level, setLevel] = useState(0);
  const [measuredKey, setMeasuredKey] = useState(layout);
  const need = useRef<number[]>([]);
  if (measuredKey !== layout) {
    setMeasuredKey(layout);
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
  }, [ref, level, layout, sizes, max]);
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

function GroupLinks({ mod, compact = false, mobile = false, short = false }: { mod: NavModule; compact?: boolean; mobile?: boolean; short?: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const active = activeGroupKey(mod, pathname, params.get("view"));
  const stripRef = useRef<HTMLUListElement>(null);
  const fade = useGroupStrip(stripRef, active, compact);
  const slide = useMarkerSlide<HTMLUListElement>("a[aria-current]");
  const qc = useQueryClient();
  const wb = mod.id === "wb";
  const filtered = wb && (params.has("platform") || params.has("shop"));
  const key = conversationListKey(params.get("view") ?? "queue", params.get("platform") ?? "all", params.get("shop") ?? "all");
  const fullNameId = useId();
  const counts = useSyncExternalStore(
    useCallback((notify) => wb ? qc.getQueryCache().subscribe(notify) : () => {}, [qc, wb]),
    () => wb ? qc.getQueryData<InfiniteData<ConversationList>>(key)?.pages[0]?.counts : undefined,
    () => undefined,
  );
  return (
    <ul
      ref={useMergedRef(stripRef, slide)}
      aria-label={`${mod.label}分组`}
      data-fade={compact ? fade : undefined}
      data-hscroll={compact ? "intended" : undefined}
      className={cn("flex min-w-0 items-center gap-0.5", compact && "group-strip overflow-x-auto [scrollbar-width:none]", mobile && "w-full py-0.5")}
    >
      {mod.groups.map((g) => {
        const count = counts?.[g.key as ConvView] ?? (filtered ? undefined : g.count);
        const label = short && wb ? shortLabels[g.key as ConvView] ?? g.label : g.label;
        // 显示短名时名称取屏幕上的字，照着念就能选中；全称放进描述，读屏仍能听到完整的分组名
        const fullName = label === g.label ? undefined : `${fullNameId}-${g.key}`;
        return (
          <li key={g.key} className={cn("shrink-0", mobile && "min-w-11 grow")}>
            <Link
              href={mod.id === "wb" ? wbGroupHref(g.key, params) : g.href}
              prefetch={!constrainedNetwork()}
              aria-label={fullName ? undefined : count ? `${g.label}，${count} 项` : g.label}
              aria-describedby={fullName}
              aria-current={g.key === active ? "page" : undefined}
              className={cn(
                "state-layer focus-ring flex items-center gap-1 rounded-sm px-2 font-medium whitespace-nowrap text-muted-foreground aria-[current]:font-semibold aria-[current]:text-foreground",
                mobile
                  ? "h-11 justify-center px-1.5 text-xs min-[375px]:text-[13px] aria-[current=page]:bg-(--nav-soft)"
                  : "h-7 text-[13px] aria-[current=page]:bg-card aria-[current=page]:shadow-field",
              )}
            >
              {label}
              {count ? (
                <span className="text-xs tabular-nums">
                  {countText(count)}
                  {fullName && <span className="sr-only"> 项</span>}
                </span>
              ) : null}
            </Link>
            {fullName && <span id={fullName} hidden>{g.label}</span>}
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
      <GroupLinks mod={mod} mobile compact short />
    </nav>
  );
}

/**
 * 指到、聚焦或按下订单、工单入口时，先取不带筛选的列表首屏，和列表页同一份 key，进页面直接显示；页面代码仍由 Link 预取。
 * 只取本角色有权限的那一个，只发一次、失败不重试；缓存里已有这份列表（包括翻过多页的）或预取失败过的不再取，留给列表页按自己的规则刷新
 */
function useWarmList({ me, permissions }: NavProps) {
  const qc = useQueryClient();
  return (id: NavModuleId) => {
    if (!me || !permissions) return;
    const unread = (queryKey: readonly unknown[]) => {
      const state = qc.getQueryState(queryKey);
      return state?.data === undefined && state?.status !== "error";
    };
    if (id === "orders" && permissions.includes("orders.use")) {
      const options = ordersListQuery("", true);
      if (unread(options.queryKey)) void qc.prefetchInfiniteQuery({ ...options, retry: false });
    }
    if (id === "tickets" && permissions.includes("tickets.own")) {
      const options = ticketsListQuery(ticketsDefaultQs(me.active.role === "agent"), true);
      if (unread(options.queryKey)) void qc.prefetchInfiniteQuery({ ...options, retry: false });
    }
  };
}

function ModuleLink({ mod, active, iconOnly, compact, short, warm }: { mod: NavModule; active: boolean; iconOnly: boolean; compact: boolean; short: boolean; warm: (id: NavModuleId) => void }) {
  const Icon = ICON[mod.id];
  const intent = active ? undefined : () => warm(mod.id);
  const link = (
    <Link
      href={mod.href}
      prefetch={!constrainedNetwork()}
      onPointerEnter={intent}
      onFocus={intent}
      aria-current={active && !mod.groups.length ? "page" : undefined}
      aria-label={withCount(mod.label, active ? undefined : mod.badge)}
      style={navTone(mod.id)}
      // 当前模块的底色和边线画在外层那一块上；链接自己不再叠悬停层，否则两块圆角矩形对不齐
      className={cn(TOOL, !iconOnly && "w-auto gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap", active ? "font-semibold text-foreground after:hidden" : "text-muted-foreground")}
    >
      <Icon className="nav-glyph size-5 shrink-0" />
      {!iconOnly && (mod.id === "orders" ? "订单" : mod.label)}
      {mod.badge && !active ? (
        iconOnly ? <Dot /> : <span className="rounded-sm bg-(--nav-strong) px-1.5 text-foreground text-xs tabular-nums">{countText(mod.badge)}</span>
      ) : null}
    </Link>
  );
  if (active) return (
    <div style={navTone(mod.id)} className={cn("nav-current flex min-w-0 items-center gap-0.5 rounded-md bg-(--nav-soft) inset-ring inset-ring-(--nav-strong) forced-colors:outline", mod.groups.length > 0 && "pr-1")}>
      {link}
      {mod.groups.length > 0 && <GroupLinks mod={mod} compact={compact} short={short} />}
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

/** iconOnly：桌面上位置紧时触发器只留图标，名称改由提示给出 */
function MoreMenu({ mods, me, unread, mobile = false, iconOnly = false }: { mods: NavModule[]; me?: Me; unread?: number; mobile?: boolean; iconOnly?: boolean }) {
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
  const name = attention ? "更多入口，有待处理" : "更多入口";
  const trigger = {
    "aria-label": name,
    "aria-current": selected ? true : undefined,
    style: navTone(selected?.id ?? "knowledge"),
    className: cn(
      mobile ? cn(TAB, "md:hidden") : cn(TOOL, "text-muted-foreground", !iconOnly && "w-auto gap-1.5 px-2 text-sm font-medium whitespace-nowrap"),
      "aria-expanded:bg-(--nav-soft) aria-expanded:text-foreground aria-expanded:shadow-field aria-expanded:aria-[current]:bg-(--nav-strong)",
    ),
  };
  const glyph = (
    <span className="relative"><LayoutGridIcon className="nav-glyph size-5" />{attention ? <Dot onIcon /> : null}</span>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {iconOnly ? (
        // 弹层触发器在外、提示触发器在内：按钮上的 data-slot 与展开状态仍是弹层触发器的
        <Tooltip>
          <PopoverTrigger asChild ref={triggerRef} {...trigger}>
            <TooltipTrigger>{glyph}</TooltipTrigger>
          </PopoverTrigger>
          <TooltipContent side="top" sideOffset={8}>{name}</TooltipContent>
        </Tooltip>
      ) : (
        <PopoverTrigger ref={triggerRef} {...trigger}>
          {glyph}
          更多
        </PopoverTrigger>
      )}
      <PopoverContent side="top" align="end" sideOffset={8} className="nav-focus scroll-y max-h-(--radix-popover-content-available-height) w-64 gap-1 p-1">
        <ul>
          {mods.map((mod) => {
            const Icon = ICON[mod.id];
            return (
              <li key={mod.id}>
                <Link href={mod.href} prefetch={!constrainedNetwork()} aria-current={current === mod.id ? "page" : undefined} style={navTone(mod.id)} className={row} onClick={() => setOpen(false)}>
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
                <Link href={dialogHref(key)} prefetch={autoPrefetch()} scroll={false} className={row} onClick={(e) => (setOpen(false), openDialogClick(e))}>
                  <Icon className="size-5 shrink-0 text-(--semantic-color-text-secondary)" />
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
  // 离开那个地址就清掉记录，之后回到原地址不会自己再弹出来
  if (openAt !== null && openAt !== pathname) setOpenAt(null);
  const open = openAt === pathname;
  const setOpen = (o: boolean) => setOpenAt(o ? pathname : null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  // 每次打开都把光标放进输入框，不等弹层重新挂载来触发
  useEffect(() => {
    openRef.current = open;
    if (open) inputRef.current?.focus();
  }, [open]);
  useSearchShortcut(() => {
    setOpen(true);
    // 已经开着时再按一次，光标回到输入框
    inputRef.current?.focus();
  });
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
        className="bar-search w-[min(26rem,calc(100vw-1rem))] p-1"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
        // 收起后把焦点还给按钮这一步晚一拍才执行；这时已经重新打开，就不把焦点从输入框拿走
        onCloseAutoFocus={(e) => {
          if (openRef.current) e.preventDefault();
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
  const warm = useWarmList({ me, permissions });
  const activeId = moduleOf(pathname);
  // 手机入口的选中底色滑到新入口；桌面换模块时各入口挪位（motion.css 的 vt-dock）
  const slide = useMarkerSlide<HTMLElement>(".nav-tab[aria-current]");
  const dock = useContext(ModuleSwitch) ? "vt-dock" : "none";
  const c = summary?.counts;
  const idle = mods.filter((m) => m.id !== activeId);
  const level = useFit(
    navRef,
    `${mods.map((m) => m.id).join()}|${activeId}`,
    `${c ? Object.values(c).join() : ""}|${summary?.ticketsBadge}|${summary?.knowledgeBadge}|${summary?.qualityTodo}|${summary?.vocSpikes}|${summary?.shopsAttention}`,
    idle.length + 3,
  );
  // 名称全收成图标之后的三级：非常用模块进「更多」；「更多」只留图标、工作台分组用短名称；只留当前模块和「更多」
  const more = level > idle.length;
  const tight = level > idle.length + 1;
  const solo = level > idle.length + 2;
  const iconOnly = new Set(
    idle
      .map((m) => m.id)
      .sort((a, b) => LABEL_KEEP.indexOf(a) - LABEL_KEEP.indexOf(b))
      .slice(idle.length - Math.min(level, idle.length)),
  );
  // 「更多」里留下的锚点：当前模块；当前地址不属于可见模块时留工作台
  const anchor = mods.some((m) => m.id === activeId) ? activeId : "wb";
  const primary = mods.filter((m) => ["wb", "tickets", "orders"].includes(m.id));
  const shown = more ? mods.filter((m) => m.id === anchor || (!solo && primary.includes(m))) : mods;
  const hidden = more ? mods.filter((m) => !shown.includes(m)) : [];
  // 收进「更多」的模块和「管理」合并掉的页面没有渲染成链接，Link 不会预取，这里各补一次。
  // 地址来自按权限算出的模块，本角色进不去的页面不在其中；已经渲染成链接的入口仍由 Link 预取，当前模块不用预取。
  // 省流量模式或 2G 下不补，底栏的 Link 也都关掉预取，页面等点了再取。
  const router = useRouter();
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    if (constrainedNetwork()) return;
    const desktop = Boolean(navRef.current?.getClientRects().length);
    const linked = new Set((desktop ? shown : primary).map((m) => m.href));
    const current = mods.find((m) => m.id === activeId);
    if (current) for (const href of [current.href, ...current.groups.map((g) => g.href)]) linked.add(href);
    for (const href of workspaceHrefs(mods)) {
      if (linked.has(href) || prefetched.current.has(href)) continue;
      prefetched.current.add(href);
      router.prefetch(href);
    }
  });
  const unread = summary?.unreadNotifications ?? 0;
  const account = me ? `账号与商户切换：${me.user.name}，${me.active.merchantName} · ${ROLE_LABEL[me.active.role]}` : "账号与商户切换";

  return (
    <nav
      ref={slide}
      aria-label="主导航"
      className={cn(
        "app-dock nav-focus box-content flex h-14 shrink-0 items-center border-t border-(--semantic-color-dashboard-blue-strong) bg-(--semantic-color-dashboard-blue-tint) pr-[max(0.5rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(0.5rem,env(safe-area-inset-left))] text-foreground md:h-12 md:gap-2",
        // 输入框失焦发生在按钮按下与抬起之间。只按可用高度收起，避免工具栏在点击途中移位。
        pathname.startsWith("/wb/") && "max-md:[@media(height<32rem)]:hidden",
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={dialogHref("account")} prefetch={autoPrefetch()} scroll={false} onClick={openDialogClick} aria-label={account} className={cn(TOOL, "size-8 rounded-full bg-(--semantic-color-dashboard-teal-strong) text-sm font-semibold text-foreground max-md:hidden")}>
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
          <ul className={cn("mx-auto flex items-center gap-1", solo && "min-w-0")}>
            {shown.map((m) => (
              <ViewTransition key={m.id} name={`dock-${m.id}`} update={dock} default="none">
                <li className={cn("flex items-center", m.id === activeId && solo ? "min-w-0" : "shrink-0")}>
                  <ModuleLink mod={m} active={m.id === activeId} iconOnly={iconOnly.has(m.id)} compact={solo} short={tight} warm={warm} />
                </li>
              </ViewTransition>
            ))}
            {/* 只剩当前模块和「更多」时分组可以横向滚动让出位置，「更多」的名称照常显示 */}
            {hidden.length > 0 && (
              <ViewTransition name="dock-more" update={dock} default="none">
                <li className="shrink-0"><MoreMenu mods={hidden} iconOnly={tight && !solo} /></li>
              </ViewTransition>
            )}
          </ul>
        )}
      </div>
      {primary.map((mod) => {
        const Icon = ICON[mod.id];
        const label = mod.id === "orders" ? "订单" : mod.label;
        const intent = mod.id === activeId ? undefined : () => warm(mod.id);
        return (
          <Link
            key={mod.id}
            href={mod.href}
            prefetch={!constrainedNetwork()}
            onPointerEnter={intent}
            onFocus={intent}
            aria-current={mod.id === activeId ? "page" : undefined}
            style={navTone(mod.id)}
            className={cn(TAB, "md:hidden")}
          >
            {/* 名称由内容读出，依次是模块名、计数、单位：模块名在前，图标行靠 order-first 仍排在它上方。 */}
            <span>{label}</span>
            {/* 图标始终在标签的中轴上。计数排在图标右上角，离入口右缘留 4px；放不下时向左压住图标一角，99+ 仍在当前入口里。 */}
            <span className="relative order-first flex w-full justify-center">
              <Icon className="nav-glyph size-5 shrink-0" />
              {mod.badge ? (
                <span className="absolute -top-1 right-1 left-[calc(50%+2px)] flex text-xs font-medium text-foreground tabular-nums before:w-2.5">
                  <span className={cn("shrink-0 rounded-sm px-0.5 ring-1", mod.id === activeId ? "bg-card ring-(--nav-strong)" : "bg-(--nav-strong) ring-(--semantic-color-dashboard-blue-tint)")}>{countText(mod.badge)}</span>
                  <span className="sr-only"> 项待处理</span>
                </span>
              ) : null}
            </span>
          </Link>
        );
      })}
      <BarSearch />
      <MoreMenu mods={mods.filter((m) => !primary.includes(m))} me={me} unread={unread} mobile />
      <div className="hidden shrink-0 items-center gap-1 md:flex">
        <Link href={dialogHref("notifications")} prefetch={autoPrefetch()} scroll={false} onClick={openDialogClick} className={TOOL} aria-label={unread ? `通知，${unread} 条未读` : "通知"}>
          <BellIcon className="size-5 text-(--semantic-color-dashboard-orange-text)" />
          {unread > 0 && <Dot />}
        </Link>
        <Link href={dialogHref("help")} prefetch={autoPrefetch()} scroll={false} onClick={openDialogClick} className={TOOL} aria-label="帮助">
          <CircleHelpIcon className="size-5 text-(--semantic-color-dashboard-cyan-text)" />
        </Link>
        {/* 窄于 xl 时这段宽度留给模块名称。 */}
        <span className="hidden px-2 text-base font-semibold tracking-tight xl:block">Shopilot</span>
      </div>
    </nav>
  );
}
