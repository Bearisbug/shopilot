import type { CSSProperties } from "react";
import { ArrowRight } from "lucide-react";
import { Lockup, Symbol } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LOCALE_PATH, SITE_COPY, type Locale, type SiteCopy } from "./content";
import { demoConversations } from "./demo-data";
import { jsonLdScript, siteJsonLd } from "./seo";
import { FaqSection, FeaturesSection, KnowledgeSection, ModesSection, OrdersSection, PlatformsStrip, SecuritySection } from "./site-sections";
import { WorkbenchDemo } from "./workbench-demo";
import "./site.css";

export { siteMetadata } from "./seo";

/** 官网首页（REQ-SITE-001、PAGE-SITE）：中文在 /，英文在 /en，两版同一结构、只换文案 */
export function SiteLanding({ locale }: { locale: Locale }) {
  const copy = SITE_COPY[locale];
  return (
    <div lang={copy.htmlLang} className="site-root min-h-dvh bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(siteJsonLd(locale)) }} />
      <a href="#main" className="focus-ring sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-40 focus:rounded-full focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium">
        {copy.nav.skip}
      </a>
      <SiteHeader copy={copy} locale={locale} />
      <main id="main" tabIndex={-1} className="outline-none">
        <Hero copy={copy} locale={locale} />
        <PlatformsStrip copy={copy} />
        <FeaturesSection copy={copy} />
        <ModesSection copy={copy} />
        <OrdersSection copy={copy} />
        <KnowledgeSection copy={copy} />
        <SecuritySection copy={copy} />
        <FaqSection copy={copy} />
        <Closing copy={copy} />
      </main>
      <SiteFooter copy={copy} locale={locale} />
    </div>
  );
}

function delay(ms: number): CSSProperties {
  return { "--site-delay": `${ms}ms` } as CSSProperties;
}

const LANGUAGE_LINKS: { locale: Locale; label: string; hrefLang: string }[] = [
  { locale: "zh", label: "中文", hrefLang: "zh-CN" },
  { locale: "en", label: "EN", hrefLang: "en" },
];

/** 语言切换：两个普通链接，换到另一种语言的地址，刷新与分享都停在该语言；当前语言标 aria-current */
function LanguageSwitch({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <nav aria-label={copy.nav.languages} className="flex shrink-0 items-center rounded-full border border-input p-0.5">
      {LANGUAGE_LINKS.map((l) => (
        <a
          key={l.locale}
          href={LOCALE_PATH[l.locale]}
          hrefLang={l.hrefLang}
          lang={l.hrefLang}
          aria-current={l.locale === locale ? "page" : undefined}
          className={cn("state-layer focus-ring inline-flex min-h-7 items-center rounded-full px-2.5 text-sm font-medium", l.locale === locale ? "bg-accent text-(--semantic-color-text-link)" : "text-muted-foreground")}
        >
          {l.label}
        </a>
      ))}
    </nav>
  );
}

const ANCHORS = ["features", "modes", "orders", "knowledge", "security"] as const;

/** 顶栏：浮在页面上的玻璃胶囊。主按钮（芒果）留给首屏的「注册商户」，顶栏的注册用描边按钮 */
function SiteHeader({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <header className="fixed inset-x-0 top-0 z-30 px-3 pt-3 sm:px-4 sm:pt-4">
      <div className="site-glass mx-auto flex min-h-14 max-w-6xl items-center gap-3 rounded-full py-2 pr-2 pl-4 sm:pl-5 lg:gap-6">
        <a href={LOCALE_PATH[locale]} className="focus-ring shrink-0 rounded-sm">
          <Lockup className="hidden sm:block" />
          <Symbol className="size-7 sm:hidden" />
        </a>
        <nav aria-label={copy.nav.label} className="hidden flex-1 items-center justify-center gap-1 lg:flex">
          {ANCHORS.map((id) => (
            <a key={id} href={`#${id}`} className="state-layer focus-ring inline-flex min-h-9 items-center rounded-full px-3 text-sm font-medium text-muted-foreground">
              {copy.nav[id]}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <LanguageSwitch copy={copy} locale={locale} />
          <a href="/login" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "rounded-full")}>
            {copy.nav.login}
          </a>
          <a href="/signup" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "rounded-full")}>
            {copy.nav.signup}
          </a>
        </div>
      </div>
    </header>
  );
}

/** 首屏：左对齐的大标题与导语，注册与登录并排，下面是可以操作的工作台示例 */
function Hero({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const h = copy.hero;
  const [before, after] = h.title[1].split(h.titleMark);
  return (
    <section aria-labelledby="site-hero-title" className="relative isolate px-6 pt-28 pb-16 sm:pt-36 lg:pt-40 lg:pb-24">
      <div className="mx-auto max-w-6xl">
        <p className="site-enter text-sm font-semibold text-(--semantic-color-text-link)">{h.kicker}</p>
        <h1 id="site-hero-title" className="site-hero mt-5 max-w-5xl">
          <span className="site-rise block" style={delay(60)}>
            {h.title[0]}
          </span>
          <span className="site-rise block" style={delay(140)}>
            {before}
            <span className="site-gradient">{h.titleMark}</span>
            {after}
          </span>
        </h1>
        <div className="mt-8 grid gap-8 lg:mt-10 lg:grid-cols-12 lg:items-end">
          <p className="site-lead site-enter max-w-3xl text-muted-foreground lg:col-span-7" style={delay(220)}>
            {h.lead}
          </p>
          <div className="site-enter lg:col-span-5 lg:justify-self-end" style={delay(300)}>
            <div className="flex flex-wrap gap-3">
              <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "rounded-full px-6")}>
                {h.signup}
                <ArrowRight />
              </a>
              <a href="/login" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "rounded-full px-6")}>
                {h.login}
              </a>
            </div>
            <p className="mt-3 max-w-sm text-sm text-muted-foreground">{h.note}</p>
          </div>
        </div>
      </div>
      <div className="site-enter mx-auto mt-14 max-w-6xl lg:mt-20" style={delay(380)}>
        <div className="site-aura">
          <WorkbenchDemo copy={copy.demo} conversations={demoConversations(locale)} />
        </div>
      </div>
    </section>
  );
}

/** 收尾：居中（VIS-004 允许 final CTA 居中），注册与登录，英文版说明注册页与工作台目前是中文 */
function Closing({ copy }: { copy: SiteCopy }) {
  const c = copy.closing;
  return (
    <section aria-labelledby="site-closing" className="relative isolate px-6 py-24 text-center lg:py-32">

      <div className="site-reveal mx-auto max-w-3xl">
        <h2 id="site-closing" className="site-headline">
          {c.title}
        </h2>
        <p className="site-lead mx-auto mt-5 max-w-2xl text-muted-foreground">{c.lead}</p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "rounded-full px-6")}>
            {c.signup}
            <ArrowRight />
          </a>
          <a href="/login" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "rounded-full px-6")}>
            {c.login}
          </a>
        </div>
        {c.langNote && <p className="mt-4 text-sm text-muted-foreground">{c.langNote}</p>}
      </div>
    </section>
  );
}

const FOOTER_ANCHORS = [...ANCHORS, "faq"] as const;

function SiteFooter({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const f = copy.footer;
  const link = "focus-ring rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";
  return (
    <footer className="site-rule-t">
      <div className="mx-auto grid max-w-6xl gap-10 px-6 pt-12 pb-8 md:grid-cols-[2fr_1fr_1fr]">
        <div className="flex flex-col items-start gap-4">
          <Lockup />
          <p className="max-w-xs text-sm text-muted-foreground">{f.tagline}</p>
          <LanguageSwitch copy={copy} locale={locale} />
        </div>
        <nav aria-labelledby="site-footer-product">
          <h2 id="site-footer-product" className="text-sm font-semibold">
            {f.product}
          </h2>
          <ul className="mt-3 flex flex-col gap-2">
            {FOOTER_ANCHORS.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className={link}>
                  {copy.nav[id]}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-labelledby="site-footer-account">
          <h2 id="site-footer-account" className="text-sm font-semibold">
            {f.account}
          </h2>
          <ul className="mt-3 flex flex-col gap-2">
            <li>
              <a href="/signup" className={link}>
                {copy.nav.signup}
              </a>
            </li>
            <li>
              <a href="/login" className={link}>
                {copy.nav.login}
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <p className="mx-auto max-w-6xl px-6 pb-10 text-sm text-muted-foreground tabular-nums">{f.copyright}</p>
    </footer>
  );
}
