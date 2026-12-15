import { ArrowRight, Info } from "lucide-react";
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
    <div lang={copy.htmlLang} className="site-root min-h-dvh bg-card text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(siteJsonLd(locale)) }} />
      <a href="#main" className="focus-ring sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-40 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium">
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

const LANGUAGE_LINKS: { locale: Locale; label: string; hrefLang: string }[] = [
  { locale: "zh", label: "中文", hrefLang: "zh-CN" },
  { locale: "en", label: "EN", hrefLang: "en" },
];

/** 语言切换：两个普通链接，换到另一种语言的地址，刷新与分享都停在该语言；当前语言标 aria-current */
function LanguageSwitch({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <nav aria-label={copy.nav.languages} className="flex shrink-0 items-center rounded-md bg-muted p-0.5">
      {LANGUAGE_LINKS.map((l) => (
        <a
          key={l.locale}
          href={LOCALE_PATH[l.locale]}
          hrefLang={l.hrefLang}
          lang={l.hrefLang}
          aria-current={l.locale === locale ? "page" : undefined}
          className={cn("state-layer focus-ring inline-flex min-h-7 items-center rounded-sm px-2 text-xs font-medium sm:px-2.5", l.locale === locale ? "bg-card text-foreground shadow-field" : "text-muted-foreground")}
        >
          {l.label}
        </a>
      ))}
    </nav>
  );
}

const ANCHORS = ["features", "modes", "orders", "knowledge", "security"] as const;

function SiteHeader({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <header className="site-rule-b sticky top-0 z-30 bg-card">
      <div className="mx-auto flex min-h-14 max-w-[75rem] items-center gap-2 px-4 py-2 sm:min-h-16 sm:px-6 lg:gap-6">
        <a href={LOCALE_PATH[locale]} className="focus-ring shrink-0 rounded-sm">
          <Lockup className="hidden h-5 min-[360px]:block sm:h-6" />
          <Symbol className="size-7 min-[360px]:hidden" />
        </a>
        <nav aria-label={copy.nav.label} className="hidden flex-1 items-center justify-center gap-1 lg:flex">
          {ANCHORS.map((id) => (
            <a key={id} href={`#${id}`} className="state-layer focus-ring inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:text-foreground">
              {copy.nav[id]}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <LanguageSwitch copy={copy} locale={locale} />
          <a href="/login" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            {copy.nav.login}
          </a>
          <a href="/signup" className={buttonVariants({ variant: "outline", size: "sm" })}>
            {copy.nav.signup}
          </a>
        </div>
      </div>
    </header>
  );
}

function AccountLinks({ signup, login }: { signup: string; login: string }) {
  return (
    <div className="flex flex-wrap gap-2 max-sm:w-full">
      <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "max-sm:flex-auto max-sm:px-3")}>
        {signup}
        <ArrowRight aria-hidden />
      </a>
      <a href="/login" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "max-sm:flex-auto max-sm:px-3")}>
        {login}
      </a>
    </div>
  );
}

function Hero({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const h = copy.hero;
  return (
    <section aria-labelledby="site-hero-title" className="mx-auto max-w-[75rem] px-4 pt-9 pb-10 sm:px-6 sm:pt-14 lg:pt-16 lg:pb-14">
      <div className="mb-9 grid gap-y-5 sm:mb-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-end lg:gap-x-12 lg:gap-y-6">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{h.kicker}</p>
          <h1 id="site-hero-title" className="site-hero mt-4">
            <span className="block">{h.title[0]}</span>{" "}
            <span className="block">{h.title[1]}</span>
          </h1>
        </div>
        <p className="site-lead max-w-2xl self-center text-muted-foreground lg:mt-8">{h.lead}</p>
        <AccountLinks signup={h.signup} login={h.login} />
        <p className="flex max-w-2xl items-start gap-2 self-center text-sm text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {h.note}
        </p>
      </div>
      <WorkbenchDemo copy={copy.demo} conversations={demoConversations(locale)} />
    </section>
  );
}

/** 收尾：居中（VIS-004 允许 final CTA 居中），注册与登录，英文版说明注册页与工作台目前是中文 */
function Closing({ copy }: { copy: SiteCopy }) {
  const c = copy.closing;
  return (
    <section aria-labelledby="site-closing" className="site-rule-t bg-background px-4 py-14 text-center sm:px-6 lg:py-20">
      <div className="mx-auto max-w-3xl">
        <h2 id="site-closing" className="site-headline">
          {c.title}
        </h2>
        <p className="site-lead mx-auto mt-3 max-w-2xl text-muted-foreground">{c.lead}</p>
        <div className="mt-6 flex justify-center">
          <AccountLinks signup={c.signup} login={c.login} />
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
      <div className="mx-auto grid max-w-[75rem] grid-cols-2 gap-8 px-4 py-10 sm:px-6 md:grid-cols-[2fr_1fr_1fr]">
        <div className="col-span-2 flex flex-col items-start gap-4 md:col-span-1">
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
      <p className="mx-auto max-w-[75rem] px-4 pb-8 text-xs text-muted-foreground tabular-nums sm:px-6">{f.copyright}</p>
    </footer>
  );
}
