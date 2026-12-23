"use client";

// PAGE-SEARCH：从底栏搜索进入；分类 tab 写进 URL（?type=），关键词少于 2 个字时只提示不搜索（REQ-SEARCH-001）。
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon, ClipboardListIcon, MessageSquareTextIcon, PackageIcon, SearchIcon, SearchXIcon, UserRoundIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { STATUS_GROUP_LABEL } from "@/contracts/orders";
import { buyerMatches, SEARCH_LIMIT, SEARCH_MAX_CHARS, SEARCH_MIN_CHARS, type SearchConversationHit, type SearchOrderBuyerHit, type SearchOrderHit, type SearchResponse, type SearchTicketHit } from "@/contracts/search";
import { OPEN_TICKET_STATUSES, TYPE_LABEL, statusText } from "@/contracts/tickets";
import { EmptyState, ErrorState, LoadingRows, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs as TabsPrimitive } from "radix-ui";
import { Tabs, TabsContent, TabsList } from "@/components/ui/tabs";
import { useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { PLATFORM_LABEL, inTz, money } from "@/lib/format";
import { cn } from "@/lib/utils";

// 结果是一行一条的列表：面板再宽，行尾的「查看会话」离标题也太远，所以限到 64rem
const PANEL = "max-w-5xl";

const TABS = [
  { value: "all", label: "全部" },
  { value: "buyer", label: "买家" },
  { value: "order", label: "订单" },
  { value: "ticket", label: "工单" },
  { value: "message", label: "消息正文命中" },
] as const;
type Tab = (typeof TABS)[number]["value"];

/** 分类写进 URL（INT-020）；非法值回「全部」 */
function useTab(): [Tab, (v: Tab) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("type");
  const value = TABS.find((t) => t.value === raw)?.value ?? "all";
  const set = (v: Tab) => {
    const next = new URLSearchParams(params.toString());
    if (v === "all") next.delete("type");
    else next.set("type", v);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  return [value, set];
}

/** 关键词第一次出现处加底色 */
function Hit({ text, q }: { text: string; q: string }) {
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0 || !q) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-(--semantic-color-dashboard-amber-strong) text-foreground">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

const RESULT_STYLE = {
  buyer: { icon: UserRoundIcon, hue: "blue" },
  orderBuyer: { icon: UserRoundIcon, hue: "teal" },
  message: { icon: MessageSquareTextIcon, hue: "blue" },
  order: { icon: PackageIcon, hue: "teal" },
  ticket: { icon: ClipboardListIcon, hue: "orange" },
};

/**
 * 结果行第二行的补充信息，与 common/facts 同一种排法：一项一个词组，项与项之间只留间距，不用中点；一行放不下时整项换到下一行。
 * 这里的项里有关键词高亮（ReactNode），common/facts 只收字符串，所以就地写一份。
 * tail 是收尾信息：窄屏独占一行，宽屏接在同一行
 */
function Facts({ items, tail }: { items: React.ReactNode[]; tail?: React.ReactNode }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {items.filter(Boolean).map((x, i) => (
        <span key={i} className="max-w-full min-w-0">
          {x}
        </span>
      ))}
      {tail && <span className="min-w-0 basis-full @md:basis-auto">{tail}</span>}
    </span>
  );
}

function Row({ href, kind, title, meta, action }: { href: string; kind: keyof typeof RESULT_STYLE; title: React.ReactNode; meta: React.ReactNode; action?: string }) {
  const { icon: Icon, hue } = RESULT_STYLE[kind];
  const tone = `--semantic-color-dashboard-${hue}`;
  return (
    <li className="border-b border-border last:border-0">
      <Link href={href} prefetch={false} className="state-layer focus-ring -mx-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 rounded-lg px-2 py-3 [overflow-wrap:anywhere] @md:gap-x-3">
        <span className="row-span-2 grid size-8 place-items-center self-start rounded-lg @md:size-9 @md:self-center" style={{ color: `var(${tone}-text)`, backgroundColor: `var(${tone}-tint)` }} aria-hidden="true">
          <Icon className="size-4" />
        </span>
        <span className="text-sm leading-5 font-medium">{title}</span>
        <span className="col-span-2 col-start-2 row-start-2 text-xs leading-5 text-foreground/65 tabular-nums @md:col-span-1 @md:col-start-2">{meta}</span>
        <span className="col-start-3 row-start-1 flex items-center gap-0.5 text-xs whitespace-nowrap text-foreground/50 @md:row-span-2 @md:row-start-1">
          {action && <span className="font-medium text-(--semantic-color-text-link)">{action}</span>}
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </span>
      </Link>
    </li>
  );
}

function BuyerRow({ h, q, tz }: { h: SearchConversationHit; q: string; tz: string }) {
  const byId = !h.buyerName.toLowerCase().includes(q.toLowerCase()) && h.buyerExternalId.toLowerCase().includes(q.toLowerCase());
  return (
    <Row
      href={`/wb/${h.conversationId}`}
      kind="buyer"
      action="查看会话"
      title={<Hit text={h.buyerName} q={q} />}
      meta={
        <Facts
          items={[
            PLATFORM_LABEL[h.platform],
            h.market,
            h.shopName,
            h.orderCount !== null && `${h.orderCount} 单`,
            h.matchedOrder && <>订单 <Hit text={h.matchedOrder.externalOrderId} q={q} /></>,
            byId && <>买家 ID <Hit text={h.buyerExternalId} q={q} /></>,
          ]}
          tail={<>最近消息 {h.lastMessageAt ? <time dateTime={h.lastMessageAt}>{inTz(h.lastMessageAt, tz)}</time> : "—"}</>}
        />
      }
    />
  );
}

function OrderBuyerRow({ h, q }: { h: SearchOrderBuyerHit; q: string }) {
  return (
    <Row
      href={`/orders?order=${h.orderId}`}
      kind="orderBuyer"
      action="查看订单"
      title={<Hit text={h.buyerName || "买家未提供昵称"} q={q} />}
      meta={<Facts items={[PLATFORM_LABEL[h.platform], h.market, h.shopName]} tail={<>订单 <Hit text={h.externalOrderId} q={q} /></>} />}
    />
  );
}

function MessageRow({ h, q, tz }: { h: SearchConversationHit; q: string; tz: string }) {
  return (
    <Row
      href={`/wb/${h.conversationId}`}
      kind="message"
      title={
        <>
          「<Hit text={h.message?.snippet ?? ""} q={q} />」
        </>
      }
      meta={<Facts items={[h.buyerName, h.message?.fromBuyer ? "买家发" : "本方发", inTz(h.message?.sentAt, tz)]} />}
    />
  );
}

function OrderRow({ h, q }: { h: SearchOrderHit; q: string }) {
  return (
    <Row
      href={`/orders?order=${h.id}`}
      kind="order"
      title={
        <span className="line-clamp-2">
          <Hit text={h.externalOrderId} q={q} />
          {h.itemsText && ` · ${h.itemsText}`}
        </span>
      }
      meta={
        <Facts
          items={[
            PLATFORM_LABEL[h.platform],
            h.shopName,
            STATUS_GROUP_LABEL[h.statusGroup] ?? `未知（${h.statusGroup}）`,
            money(h.total, h.currency),
            h.buyerName && <Hit text={h.buyerName} q={q} />,
          ]}
        />
      }
    />
  );
}

function TicketRow({ h, q, tz }: { h: SearchTicketHit; q: string; tz: string }) {
  const open = OPEN_TICKET_STATUSES.includes(h.status);
  return (
    <Row
      href={`/tickets/${h.id}`}
      kind="ticket"
      title={
        <>
          <Hit text={h.number} q={q} /> · {TYPE_LABEL[h.type] ?? `未知（${h.type}）`}
          {h.buyerName && (
            <>
              {" · "}
              <Hit text={h.buyerName} q={q} />
            </>
          )}
        </>
      }
      meta={
        <Facts
          items={[
            PLATFORM_LABEL[h.platform],
            h.market,
            h.shopName,
            statusText(h),
            open && h.dueAt && `截止 ${inTz(h.dueAt, tz)}`,
            h.externalOrderId && <>订单 <Hit text={h.externalOrderId} q={q} /></>,
          ]}
        />
      }
    />
  );
}

/** 结果页自己的搜索框：改关键词不用回底栏；回车换地址里的 q，分类页签保持不变 */
function QueryBox({ q }: { q: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [text, setText] = useState(q);
  const [synced, setSynced] = useState(q);
  if (synced !== q) {
    setSynced(q);
    setText(q);
  }
  return (
    <form
      role="search"
      className={cn(PANEL, "mb-4")}
      onSubmit={(e) => {
        e.preventDefault();
        const next = new URLSearchParams(params.toString());
        next.set("q", text.trim());
        router.push(`/search?${next.toString()}`);
      }}
    >
      <InputGroup className="h-11 bg-card md:h-10">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput type="search" value={text} onChange={(e) => setText(e.target.value)} maxLength={SEARCH_MAX_CHARS} enterKeyHint="search" placeholder="买家名、订单号、工单号或消息里的词" aria-label="搜索买家、订单号、工单号、消息，回车查看结果" />
      </InputGroup>
    </form>
  );
}

export function SearchClient() {
  const params = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const [tab, setTab] = useTab();
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  const length = Array.from(q).length;
  const ok = length >= SEARCH_MIN_CHARS && length <= SEARCH_MAX_CHARS;
  const res = useQuery({ queryKey: ["search", me.data?.active.membershipId, q], queryFn: () => api.get<SearchResponse>(`/api/v1/search?q=${encodeURIComponent(q)}`), enabled: ok && !!me.data });
  const d = res.data;

  const active = me.data?.active;
  const scope = !active ? "" : active.shopIds === null ? `全部 ${active.shops.length} 家店` : `负责的 ${active.shops.length} 家店${!active.permissions.includes("tickets.manage") ? "，工单只含指派给你的" : ""}`;
  const facts = !ok ? (
    " "
  ) : (
    <span className="block [overflow-wrap:anywhere]">
      <Facts items={[`关键词「${q}」`, scope]} />
    </span>
  );

  return (
    <PageScroll>
      <PageHeader title="搜索结果" facts={facts} />
      <QueryBox q={q} />
      {!ok ? (
        // 整页只剩一句提示：不套面板，居中一组
        <EmptyState size="page" icon={SearchIcon} title={length > SEARCH_MAX_CHARS ? `关键词最多 ${SEARCH_MAX_CHARS} 个字` : q ? `至少输入 ${SEARCH_MIN_CHARS} 个字` : "输入关键词搜索"} description="在上面的搜索框里输入买家名、订单号、工单号或消息里的词。" />
      ) : res.isError ? (
        <Panel className={PANEL}>
          <ErrorState error={res.error} onRetry={() => res.refetch()} />
        </Panel>
      ) : !d ? (
        <Panel className={PANEL}>
          <LoadingRows rows={5} />
        </Panel>
      ) : d.counts.all === 0 ? (
        <EmptyState size="page" icon={SearchXIcon} title={`没有符合「${q}」的结果`} description="换个关键词，或确认店铺在你的可见范围内。" />
      ) : (
        <Panel className={cn(PANEL, "@container px-3 sm:px-5")}>
          <Results d={d} q={q} tz={tz} tab={tab} setTab={setTab} />
          <p className="mt-3 text-xs leading-5 text-muted-foreground">仅搜索 Shopilot 已保存的内容，每类最多显示 {SEARCH_LIMIT} 条。</p>
        </Panel>
      )}
    </PageScroll>
  );
}

function Results({ d, q, tz, tab, setTab }: { d: SearchResponse; q: string; tz: string; tab: Tab; setTab: (v: Tab) => void }) {
  const buyers = buyerMatches(d);
  const messages = d.conversations.filter((h) => h.match === "message");
  const count: Record<Tab, number> = { all: d.counts.all, buyer: d.counts.buyers, order: d.counts.orders, ticket: d.counts.tickets, message: d.counts.messages };
  const shown: Record<Tab, number> = { all: buyers.length + messages.length + d.orders.length + d.tickets.length, buyer: buyers.length, order: d.orders.length, ticket: d.tickets.length, message: messages.length };
  // 四类结果各成一组；「全部」里每组带小标题和条数，单类页签只显示自己那一组、不重复标题
  const groups: Array<{ key: Exclude<Tab, "all">; label: string; rows: React.ReactNode[] }> = [
    {
      key: "buyer",
      label: "买家",
      rows: buyers.map((h) => ("conversationId" in h ? <BuyerRow key={`b${h.conversationId}`} h={h} q={q} tz={tz} /> : <OrderBuyerRow key={`ob${h.orderId}`} h={h} q={q} />)),
    },
    { key: "order", label: "订单", rows: d.orders.map((h) => <OrderRow key={h.id} h={h} q={q} />) },
    { key: "ticket", label: "工单", rows: d.tickets.map((h) => <TicketRow key={h.id} h={h} q={q} tz={tz} />) },
    { key: "message", label: "消息正文命中", rows: messages.map((h) => <MessageRow key={`m${h.message?.id}`} h={h} q={q} tz={tz} />) },
  ];
  const rows = (t: Tab) =>
    t === "all" ? (
      groups
        .filter((g) => g.rows.length > 0)
        .map((g) => (
          <div key={g.key} className="mt-4 first:mt-3">
            <h2 className="flex items-baseline gap-1.5 text-xs font-medium text-foreground/70">
              {g.label}
              <span className="font-normal tabular-nums">{count[g.key]}</span>
            </h2>
            <ul>{g.rows}</ul>
          </div>
        ))
    ) : (
      <ul>{groups.find((g) => g.key === t)?.rows}</ul>
    );
  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
      {/* 共享 TabsTrigger 的 line 变体用 ::after 画指示线，会与 state-layer 的 ::after 冲突，所以这里直接用 Radix 触发器画底边线 */}
      <TabsList variant="line" aria-label="结果分类" className="scroll-nav w-full justify-between gap-1 overflow-x-auto rounded-none border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto @md:justify-start @md:gap-4">
        {TABS.map((t) => (
          <TabsPrimitive.Trigger
            key={t.value}
            value={t.value}
            className="state-layer focus-ring flex shrink-0 flex-col items-center rounded-t-sm border-b-2 border-transparent px-1 py-1.5 text-xs whitespace-nowrap text-foreground/65 focus-visible:-outline-offset-2 data-[state=active]:border-(--semantic-color-text-link) data-[state=active]:font-semibold data-[state=active]:text-(--semantic-color-text-link) @md:h-9 @md:flex-row @md:gap-1"
          >
            {t.label} <span className="tabular-nums">{count[t.value]}</span>
          </TabsPrimitive.Trigger>
        ))}
      </TabsList>
      {TABS.map((t) => (
        <TabsContent key={t.value} value={t.value} className="mt-1">
          {shown[t.value] === 0 ? (
            <EmptyState
              icon={SearchXIcon}
              title={t.value === "message" ? "消息正文中没有这个关键词" : `「${t.label}」里没有匹配的结果`}
              description={t.value === "message" && buyers.some((h) => "conversationId" in h) ? "可从「买家」查看会话。" : undefined}
            />
          ) : (
            <>
              {rows(t.value)}
              {count[t.value] > shown[t.value] && (
                <p className="mt-2 text-xs leading-5 text-foreground/65 tabular-nums">
                  共 {count[t.value]} 条，只显示了 {shown[t.value]} 条；加长关键词可以缩小范围。
                </p>
              )}
            </>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}
