import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AnchorSpy } from "./anchor-spy";
import { LOCALE_PATH, SITE_COPY, type Locale, type SiteCopy } from "./content";
import { jsonLdScript, siteJsonLd } from "./seo";
import { Faq, Film, Finale, Handoff, Hours, Knowledge, Orders, Security } from "./site-chapters";
import { SiteStage } from "./site-stage";
import "./site.css";
import "./site-chapters.css";

export { siteMetadata, siteViewport } from "./seo";

/** 能跑脚本时，赶在第一次绘制前给页面根标 data-film，样式据此把各章排成钉住的画面。
    不用媒体查询 (scripting: enabled)：Chrome 120 才认识它，不少手机自带的浏览器内核更旧 */
const FILM = 'if (CSS.supports("height: 1svh")) document.currentScript.parentElement.dataset.film = "";';

/** 官网首页（REQ-SITE-001、PAGE-SITE）：中文在 /，英文在 /en，两版同一结构、只换文案 */
export function SiteLanding({ locale }: { locale: Locale }) {
  const copy = SITE_COPY[locale];
  return (
    <div lang={copy.htmlLang} className="site-root min-h-dvh" suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: FILM }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(siteJsonLd(locale)) }} />
      <a href="#main" className="focus-ring sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-40 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium">
        {copy.nav.skip}
      </a>
      <SiteHeader copy={copy} locale={locale} />
      <main id="main" tabIndex={-1} className="site-main outline-none">
        <Film copy={copy} />
        <Hours copy={copy} />
        <Knowledge copy={copy} />
        <Handoff copy={copy} />
        <Orders copy={copy} />
        <Security copy={copy} />
        <Faq copy={copy} />
        <Finale copy={copy} />
      </main>
      <SiteFooter copy={copy} locale={locale} />
      <SiteStage copy={copy.motion} />
      <AnchorSpy />
    </div>
  );
}

/** 标志用原彩 SVG，深色模式换瓷白字。顶栏压在夜景上时，另叠一张瓷白字的盖住它（site.css 的 data-tone） */
function Brand({ className }: { className?: string }) {
  return (
    <span className={cn("site-brand", className)}>
      <picture>
        <source srcSet="/brand/lockup-reverse.svg" media="(prefers-color-scheme: dark)" />
        <img src="/brand/lockup.svg" alt="Shopilot" width={450} height={96} />
      </picture>
      <img src="/brand/lockup-reverse.svg" alt="" width={450} height={96} loading="lazy" className="site-brand-night" />
    </span>
  );
}

const LANGUAGE_LINKS: { locale: Locale; label: string; hrefLang: string }[] = [
  { locale: "zh", label: "中文", hrefLang: "zh-CN" },
  { locale: "en", label: "EN", hrefLang: "en" },
];

/** 语言切换：两个普通链接，换到另一种语言的地址，刷新与分享都停在该语言；当前语言标 aria-current */
function LanguageSwitch({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <nav aria-label={copy.nav.switch} className="site-lang flex shrink-0 items-center gap-0.5">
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

const HEADER_ANCHORS = ["modes", "knowledge", "orders", "security"] as const;

function SiteHeader({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <header className="site-header">
      <a href={LOCALE_PATH[locale]} className="focus-ring inline-flex min-w-0 items-center rounded-sm">
        <Brand className="w-24 sm:w-28" />
      </a>
      <nav aria-label={copy.nav.label} className="site-anchors hidden items-center gap-1 lg:ml-5 lg:flex">
        {HEADER_ANCHORS.map((id) => (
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

const FOOTER_ANCHORS = ["features", "languages", "modes", "knowledge", "orders", "security", "faq"] as const;

function SiteFooter({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const link = "focus-ring inline-flex min-h-10 items-center rounded-sm text-sm underline-offset-4 hover:underline";
  return (
    <footer className="site-footer">
      <div className="site-footer-row">
        <div className="flex flex-col items-start gap-3">
          <Brand className="w-28" />
          <p className="max-w-xs text-sm text-balance">{copy.footer.tagline}</p>
        </div>
        <nav aria-label={copy.nav.label}>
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
      </div>
      <div className="site-footer-row">
        <p className="text-xs tabular-nums">{copy.footer.copyright}</p>
        <LanguageSwitch copy={copy} locale={locale} />
      </div>
    </footer>
  );
}
