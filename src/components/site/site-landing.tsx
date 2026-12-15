import type { CSSProperties } from "react";
import { ArrowDown, ArrowRight, Music2, ShoppingBag } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LOCALE_PATH, SITE_COPY, type Locale, type SiteCopy } from "./content";
import { demoConversations } from "./demo-data";
import { AnchorSpy } from "./anchor-spy";
import { jsonLdScript, siteJsonLd } from "./seo";
import { FaqSection, FeaturesSection, ModesSection, OperationsSection } from "./site-sections";
import { BuyerQuestion } from "./buyer-question";
import { SignalSculpture } from "./signal-sculpture";
import { WorkbenchDemo } from "./workbench-demo";
import "./site.css";

export { siteMetadata } from "./seo";

/** 官网首页（REQ-SITE-001、PAGE-SITE）：中文在 /，英文在 /en，两版同一结构、只换文案 */
export function SiteLanding({ locale }: { locale: Locale }) {
  const copy = SITE_COPY[locale];
  return (
    <div lang={copy.htmlLang} className="site-root min-h-dvh">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(siteJsonLd(locale)) }} />
      <a href="#main" className="focus-ring sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-40 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium">
        {copy.nav.skip}
      </a>
      <SiteHeader copy={copy} locale={locale} />
      <main id="main" tabIndex={-1} className="site-main outline-none">
        <Hero copy={copy} locale={locale} />
        <DemoStage copy={copy} locale={locale} />
        <FeaturesSection copy={copy} />
        <ModesSection copy={copy} />
        <OperationsSection copy={copy} />
        <FaqSection copy={copy} />
        <Closing copy={copy} />
      </main>
      <SiteFooter copy={copy} locale={locale} />
      <AnchorSpy />
    </div>
  );
}

/** 标志用原彩 SVG：浅色底是深咖字，深色模式换瓷白字；reverse 用在始终是深色的收尾场景 */
function Brand({ reverse, className }: { reverse?: boolean; className?: string }) {
  return (
    <picture>
      {!reverse && <source srcSet="/brand/lockup-reverse.svg" media="(prefers-color-scheme: dark)" />}
      <img src={`/brand/lockup${reverse ? "-reverse" : ""}.svg`} alt="Shopilot" width={450} height={96} className={cn("h-6 w-auto", className)} />
    </picture>
  );
}

const LANGUAGE_LINKS: { locale: Locale; label: string; hrefLang: string }[] = [
  { locale: "zh", label: "中文", hrefLang: "zh-CN" },
  { locale: "en", label: "EN", hrefLang: "en" },
];

/** 语言切换：两个普通链接，换到另一种语言的地址，刷新与分享都停在该语言；当前语言标 aria-current */
function LanguageSwitch({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <nav aria-label={copy.nav.languages} className="site-lang flex shrink-0 items-center gap-0.5">
      {LANGUAGE_LINKS.map((l) => (
        <a
          key={l.locale}
          href={LOCALE_PATH[l.locale]}
          hrefLang={l.hrefLang}
          lang={l.hrefLang}
          aria-current={l.locale === locale ? "page" : undefined}
          className="state-layer focus-ring inline-flex min-h-7 items-center rounded-full px-2 text-xs font-medium sm:px-2.5"
        >
          {l.label}
        </a>
      ))}
    </nav>
  );
}

/** 顶栏与首屏底线共用的三个直达锚点：宽屏在顶栏，窄屏在首屏底线，同一视口只出现一处 */
const JUMP_ANCHORS = ["modes", "orders", "knowledge"] as const;

function SiteHeader({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <header className="site-header site-glass-sheet">
      <a href={LOCALE_PATH[locale]} className="focus-ring inline-flex min-w-0 items-center rounded-sm">
        <Brand className="h-auto w-24 sm:w-28" />
      </a>
      <nav aria-label={copy.nav.label} className="site-anchors hidden items-center gap-1 lg:ml-5 lg:flex">
        {JUMP_ANCHORS.map((id) => (
          <a key={id} href={`#${id}`} className="site-nav-link state-layer focus-ring inline-flex min-h-9 items-center rounded-full px-3 text-sm font-medium">
            {copy.nav[id]}
          </a>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <LanguageSwitch copy={copy} locale={locale} />
        <a href="/login" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "rounded-full text-(--site-ink)")}>
          {copy.nav.login}
        </a>
        <a href="/signup" className={cn(buttonVariants({ size: "sm" }), "site-ink-btn rounded-full")}>
          {copy.nav.signup}
        </a>
      </div>
    </header>
  );
}

/** 标题收尾的句读单独上强调色，其余文字原样输出 */
function Accented({ text }: { text: string }) {
  const m = /^(.*?)([。．.！!？?]+)$/u.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}
      <span className="site-hero-stop">{m[2]}</span>
    </>
  );
}

function Hero({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const h = copy.hero;
  return (
    <section id="intro" aria-labelledby="site-hero-title" className="site-intro">
      <div className="site-intro-stage">
        <div className="site-intro-copy">
          <h1 id="site-hero-title" className="site-hero">
            <span className="block">{h.title[0]}</span>{" "}
            <span className="block">
              <Accented text={h.title[1]} />
            </span>
          </h1>
          <p className="site-lead site-intro-lead">{h.lead}</p>
          <div className="site-intro-actions">
            <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "site-cta site-start h-12 rounded-full px-6 max-sm:flex-auto max-sm:px-4 sm:text-base")}>
              {h.signup}
              <ArrowRight aria-hidden />
            </a>
            <a href="#demo" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "site-quiet site-down h-12 rounded-full px-5 text-(--site-ink) max-sm:flex-auto max-sm:px-4 sm:text-base")}>
              {h.preview}
              <ArrowDown aria-hidden />
            </a>
          </div>
        </div>
        <div className="site-intro-art">
          <div className="site-intro-figure">
            <div className="site-sculpture">
              <SignalSculpture />
            </div>
            <BuyerQuestion locale={locale} translate={h.translate} original={h.original} />
          </div>
        </div>
      </div>
      <div className="site-intro-rail site-wrap text-sm">
        <a href="#demo" className="site-cue site-down state-layer focus-ring hidden min-h-11 items-center gap-2.5 rounded-full pr-3 font-medium lg:inline-flex">
          <span className="site-cue-ring">
            <ArrowDown aria-hidden className="size-4" />
          </span>
          {h.demoTitle}
        </a>
        <nav aria-label={copy.nav.label} className="site-anchors -mx-2 flex flex-wrap items-center lg:hidden">
          {JUMP_ANCHORS.map((id) => (
            <a key={id} href={`#${id}`} className="site-nav-link state-layer focus-ring inline-flex min-h-11 items-center rounded-full px-2 font-medium">
              {copy.nav[id]}
            </a>
          ))}
        </nav>
        <ul role="list" aria-label={copy.platforms.title} className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <li className="inline-flex items-center gap-1.5">
            <ShoppingBag aria-hidden className="size-4" />
            {copy.platforms.names[0]}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <Music2 aria-hidden className="size-4" />
            {copy.platforms.names[1]}
          </li>
        </ul>
      </div>
    </section>
  );
}

/** 工作台场景：首屏之后升起的一整块暖色台面，里面是可以操作的工作台示例（示例内部不在这里改） */
function DemoStage({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <section id="demo" aria-labelledby="site-demo-title" tabIndex={-1} className="site-stage outline-none">
      <div className="site-stage-frame">
        <div className="site-stage-inner">
          <div className="site-stage-head">
            <h2 id="site-demo-title" className="site-headline">
              {copy.hero.demoTitle}
            </h2>
            <p className="site-stage-note text-sm leading-relaxed">{copy.demo.sample}</p>
          </div>
          <div className="site-stage-bench">
            <WorkbenchDemo copy={copy.demo} conversations={demoConversations(locale)} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Closing({ copy }: { copy: SiteCopy }) {
  const c = copy.closing;
  return (
    <section aria-labelledby="site-closing" className="site-closing site-outro">
      <div className="site-closing-grid site-wrap">
        <h2 id="site-closing" className="site-closing-title">
          {c.title}
        </h2>
        <div>
          <p className="site-lead max-w-[26rem]">{c.lead}</p>
          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "site-cta site-start h-12 rounded-full px-6 sm:text-base")}>
              {c.signup}
              <ArrowRight aria-hidden />
            </a>
            <a href="/login" className="site-outro-link focus-ring inline-flex min-h-12 items-center rounded-sm text-sm font-medium underline-offset-4 hover:underline">
              {c.login}
            </a>
          </div>
          {c.langNote && <p className="site-outro-soft mt-4 text-sm">{c.langNote}</p>}
        </div>
      </div>
    </section>
  );
}

const FOOTER_ANCHORS = ["features", "modes", "orders", "knowledge", "security", "faq"] as const;

/* 字标作遮罩，颜色由样式给；地址写在行内，不经样式表的 url() 解析 */
const WORDMARK_MASK: CSSProperties = { WebkitMaskImage: "url(/brand/wordmark.svg)", maskImage: "url(/brand/wordmark.svg)" };

function SiteFooter({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const f = copy.footer;
  const link = "focus-ring inline-flex min-h-10 items-center rounded-sm text-sm underline-offset-4 hover:underline";
  return (
    <footer className="site-footer site-outro">
      <div className="site-wrap">
        <div className="site-footer-row site-rule-t">
          <div className="flex flex-col items-start gap-3">
            <Brand reverse />
            <p className="site-outro-soft max-w-xs text-sm">{f.tagline}</p>
          </div>
          <nav aria-label={f.product}>
            <ul role="list" className="site-footer-links">
              {FOOTER_ANCHORS.map((id) => (
                <li key={id}>
                  <a href={`#${id}`} className={link}>
                    {copy.nav[id]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label={f.account}>
            <ul role="list" className="site-footer-links">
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
        <div className="site-footer-meta">
          <p className="site-outro-soft text-xs tabular-nums">{f.copyright}</p>
          <LanguageSwitch copy={copy} locale={locale} />
        </div>
      </div>
      <div className="site-wordmark-box site-wrap" aria-hidden="true">
        <div className="site-wordmark" style={WORDMARK_MASK} />
      </div>
    </footer>
  );
}
