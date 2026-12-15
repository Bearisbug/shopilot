import type { CSSProperties } from "react";
import {
  Boxes,
  ChartColumn,
  ChevronDown,
  DatabaseBackup,
  GraduationCap,
  Images,
  Inbox,
  Info,
  Languages,
  ListChecks,
  type LucideIcon,
  MessageSquareShare,
  MessagesSquare,
  Package,
  Receipt,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Store,
  Ticket,
  TriangleAlert,
  Undo2,
  UserRound,
  UserRoundCheck,
  Users,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SiteCopy } from "./content";
import { ModesDemo } from "./modes-demo";
import "./site-sections.css";

/* 官网首屏之后的区块（REQ-SITE-001、PAGE-SITE）。界面文字全部来自 copy；区块 id 是顶栏导航的锚点。
   背景按 PlatformsStrip → FAQ 交替 background / muted；muted 底上的细线由 .site-on-muted 换成看得见的颜色。 */

const FEATURE_ICONS: Record<string, LucideIcon> = {
  inbox: Inbox,
  translate: Languages,
  draft: Sparkles,
  handoff: UserRoundCheck,
  feishu: MessageSquareShare,
  media: Images,
};
const ORDER_ICONS: Record<string, LucideIcon> = { order: Package, refund: Undo2, invoice: Receipt, ticket: Ticket };
const KNOWLEDGE_ICONS: Record<string, LucideIcon> = { qa: MessagesSquare, products: Boxes, cards: ListChecks, learn: GraduationCap };
const SECURITY_ICONS: Record<string, LucideIcon> = {
  roles: Users,
  shops: Store,
  twoFactor: ShieldCheck,
  audit: ScrollText,
  dashboard: ChartColumn,
  retention: DatabaseBackup,
};

const LINK = "text-(--semantic-color-text-link)";

/** 区块标题与导语：左对齐；half 用在左右分栏里，标题宽屏停在 48px */
function Heading({ id, title, lead, half }: { id: string; title: string; lead?: string; half?: boolean }) {
  return (
    <div className={cn("site-reveal", !half && "max-w-4xl")}>
      <h2 id={id} className={cn("site-headline", half && "site-headline-half")}>
        {title}
      </h2>
      {lead && <p className={cn("site-lead mt-5 text-muted-foreground", !half && "max-w-2xl")}>{lead}</p>}
    </div>
  );
}

/** 图标在左、标题与正文在右的一行；图标与标题首行垂直居中 */
function IconItem({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-6 first:pt-0 last:pb-0">
      <span className={cn("flex h-lh items-center text-lg", LINK)}>
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
      </div>
    </li>
  );
}

function IconList({ items, icons, className }: { items: { key: string; title: string; body: string }[]; icons: Record<string, LucideIcon>; className?: string }) {
  return (
    <ul className={cn("site-reveal site-divided", className)}>
      {items.map((item) => (
        <IconItem key={item.key} icon={icons[item.key] ?? Info} title={item.title} body={item.body} />
      ))}
    </ul>
  );
}

export function PlatformsStrip({ copy }: { copy: SiteCopy }) {
  const p = copy.platforms;
  return (
    <section aria-labelledby="platforms-title" className="bg-background">
      <div className="mx-auto max-w-6xl px-6">
        <div className="site-rule-t grid gap-8 py-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16 lg:py-12">
          <div>
            <h2 id="platforms-title" className="text-sm font-semibold text-muted-foreground">
              {p.title}
            </h2>
            <ul className="mt-3 flex flex-wrap gap-x-8 gap-y-1 text-3xl font-bold tracking-tight">
              {p.names.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
          <div>
            <ul className="flex flex-wrap gap-2">
              {p.markets.map(([code, name]) => (
                <li key={code} className="site-chip inline-flex h-8 items-center gap-2 rounded-full px-3 text-sm">
                  <span className="font-semibold">{code}</span>
                  <span className="text-muted-foreground">{name}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted-foreground">{p.note}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

export function FeaturesSection({ copy }: { copy: SiteCopy }) {
  const f = copy.features;
  return (
    <section id="features" aria-labelledby="features-title" className="site-section site-on-muted bg-muted">
      <div className="mx-auto grid max-w-6xl gap-12 px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        {/* 宽屏标题吸在顶栏下方，右栏六项滚过它 */}
        <div className="lg:sticky lg:top-28 lg:self-start">
          <Heading id="features-title" title={f.title} lead={f.lead} half />
        </div>
        <IconList items={f.items} icons={FEATURE_ICONS} />
      </div>
    </section>
  );
}

export function ModesSection({ copy }: { copy: SiteCopy }) {
  const m = copy.modes;
  // 窄容器里表格改成每档一组，列名经自定义属性注入到每格前面（RESP-034）
  const labels = { "--site-col-ai": JSON.stringify(m.table.ai), "--site-col-agent": JSON.stringify(m.table.agent) } as CSSProperties;
  return (
    <section id="modes" aria-labelledby="modes-title" className="site-section bg-background">
      <div className="mx-auto max-w-6xl px-6">
        <div className="grid gap-12 lg:grid-cols-2 lg:items-start lg:gap-16">
          <div>
            <Heading id="modes-title" title={m.title} lead={m.lead} half />
            <p className="site-reveal mt-6 flex gap-2 text-sm leading-relaxed text-muted-foreground">
              <span className={cn("flex h-lh shrink-0 items-center", LINK)}>
                <Info aria-hidden="true" className="size-4" />
              </span>
              <span>{m.note}</span>
            </p>
          </div>
          <ModesDemo copy={m} />
        </div>
        <div className="site-reveal site-modes-table mt-16 lg:mt-20">
          <table style={labels} className="text-sm">
            <caption>{m.table.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{m.table.tier}</th>
                <th scope="col">{m.table.ai}</th>
                <th scope="col">{m.table.agent}</th>
              </tr>
            </thead>
            <tbody>
              {m.tiers.map((t) => (
                <tr key={t.key}>
                  <th scope="row">{t.name}</th>
                  <td data-col="ai">{t.ai}</td>
                  <td data-col="agent">{t.agent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** 买家与订单栏的静态示意：整块是一张图（role="img" + aria-label），按钮只是外观，不可点、不可聚焦 */
function OrdersFigure({ copy }: { copy: SiteCopy }) {
  const f = copy.orders.figure;
  const stages = copy.demo.panel.stages;
  const at = stages.indexOf(f.stage);
  return (
    <figure role="img" aria-label={f.label} className="site-reveal site-panel p-5 sm:p-6">
      <div aria-hidden="true" className="flex flex-col gap-5 text-sm">
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <UserRound className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-lg font-semibold">{f.buyer}</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="site-chip inline-flex h-5 items-center gap-1 rounded-sm px-1.5">
                <span>{f.platform}</span>
                <span>{f.market}</span>
              </span>
              <span>{f.shop}</span>
            </p>
          </div>
        </div>

        <div>
          <p className="text-xs text-muted-foreground">{copy.demo.panel.stage}</p>
          <ol className="site-stages mt-2 grid grid-cols-4 gap-1.5 text-xs">
            {stages.map((s, i) => (
              <li key={s} data-done={i <= at ? "" : undefined} className={cn("pt-2", i === at ? cn("font-semibold", LINK) : "text-muted-foreground")}>
                {s}
              </li>
            ))}
          </ol>
        </div>

        <div className="rounded-lg bg-muted p-4">
          <p className="font-semibold">{f.requestTitle}</p>
          <p className="mt-1 text-muted-foreground">{f.requestReason}</p>
          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-(--semantic-color-feedback-warning)">
            <TriangleAlert className="size-4 shrink-0" />
            <span>{f.deadlineLabel}</span>
            <span className="font-semibold tabular-nums">{f.deadline}</span>
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {f.actions.map((a, i) => (
              <span key={a} className={cn(buttonVariants({ variant: i === 0 ? "default" : "outline", size: "sm" }), "site-fake")}>
                {a}
              </span>
            ))}
          </div>
        </div>

        <div className="site-rule-t pt-4">
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="font-semibold">{f.orderLabel}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{f.orderId}</span>
          </p>
          <p className="mt-2 flex items-baseline justify-between gap-3">
            <span className="min-w-0">{f.orderItem}</span>
            <span className="shrink-0 font-semibold tabular-nums">{f.orderTotal}</span>
          </p>
          <span className={cn(buttonVariants({ variant: "outline", size: "sm" }), "site-fake mt-3 w-full")}>
            <Receipt />
            {f.invoice}
          </span>
        </div>

        <div className="site-rule-t pt-4">
          <p className="font-semibold">{f.ticketLabel}</p>
          <p className="mt-1 flex gap-2 text-muted-foreground">
            <span className="flex h-lh shrink-0 items-center">
              <Ticket className="size-4" />
            </span>
            <span>{f.ticket}</span>
          </p>
        </div>
      </div>
    </figure>
  );
}

export function OrdersSection({ copy }: { copy: SiteCopy }) {
  const o = copy.orders;
  return (
    <section id="orders" aria-labelledby="orders-title" className="site-section site-on-muted bg-muted">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 lg:grid-cols-2 lg:gap-16">
        <div>
          <Heading id="orders-title" title={o.title} lead={o.lead} half />
          <IconList items={o.items} icons={ORDER_ICONS} className="mt-10" />
        </div>
        <OrdersFigure copy={copy} />
      </div>
    </section>
  );
}

/** 经验卡示意：第一步是起点，后面三步是按情况分支，用连线挂在第一步下面 */
function KnowledgeCard({ copy }: { copy: SiteCopy }) {
  const c = copy.knowledge.card;
  return (
    <figure className="site-reveal site-panel p-5 sm:p-6 lg:order-first">
      <figcaption>
        <span className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <ListChecks aria-hidden="true" className={cn("size-4", LINK)} />
          <span>{c.label}</span>
        </span>
        <span className="mt-2 block text-lg font-semibold">{c.title}</span>
      </figcaption>
      <ul className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
        {c.scope.map((s) => (
          <li key={s} className="site-chip inline-flex h-6 items-center rounded-full px-2.5">
            {s}
          </li>
        ))}
      </ul>
      <ol className="site-steps site-rule-t mt-5 pt-5 text-sm">
        {c.steps.map((step, i) => (
          <li key={step.when} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold", i === 0 ? cn("bg-accent", LINK) : "bg-muted text-muted-foreground")}>
              {step.when}
            </span>
            <span className={cn(i === 0 && "font-semibold")}>{step.then}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function KnowledgeSection({ copy }: { copy: SiteCopy }) {
  const k = copy.knowledge;
  return (
    <section id="knowledge" aria-labelledby="knowledge-title" className="site-section bg-background">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 lg:grid-cols-2 lg:gap-16">
        <div>
          <Heading id="knowledge-title" title={k.title} lead={k.lead} half />
          <IconList items={k.items} icons={KNOWLEDGE_ICONS} className="mt-10" />
        </div>
        {/* 正文在前、图在后；宽屏把图排到左栏（图里没有可聚焦元素，A11Y-019） */}
        <KnowledgeCard copy={copy} />
      </div>
    </section>
  );
}

export function SecuritySection({ copy }: { copy: SiteCopy }) {
  const s = copy.security;
  return (
    <section id="security" aria-labelledby="security-title" className="site-section site-on-muted bg-muted">
      <div className="mx-auto max-w-6xl px-6">
        <Heading id="security-title" title={s.title} lead={s.lead} />
        <dl className="site-reveal mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:mt-16 lg:grid-cols-3">
          {s.items.map((item) => {
            const Icon = SECURITY_ICONS[item.key] ?? Info;
            return (
              <div key={item.key} className="site-topline pt-6">
                <dt className="flex items-center gap-3 text-lg font-semibold">
                  <Icon aria-hidden="true" className={cn("size-4 shrink-0", LINK)} />
                  <span>{item.title}</span>
                </dt>
                <dd className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</dd>
              </div>
            );
          })}
        </dl>
      </div>
    </section>
  );
}

/** 常见问题：原生 details，零脚本，答案写在 HTML 里；默认全部收起，互不排斥（INT-094） */
export function FaqSection({ copy }: { copy: SiteCopy }) {
  const q = copy.faq;
  return (
    <section id="faq" aria-labelledby="faq-title" className="site-section bg-background">
      <div className="mx-auto grid max-w-6xl gap-10 px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <Heading id="faq-title" title={q.title} half />
        <div className="site-reveal site-divided site-faq">
          {q.items.map((item) => (
            <details key={item.q} className="py-2">
              <summary className="state-layer focus-ring -mx-3 flex cursor-pointer items-start gap-3 rounded-lg px-3 py-4 text-lg font-semibold">
                <span className="flex h-lh shrink-0 items-center">
                  <ChevronDown aria-hidden="true" className="site-faq-icon size-4" />
                </span>
                <span>{item.q}</span>
              </summary>
              <p className="pb-4 pl-7 text-sm leading-relaxed text-muted-foreground">{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
