import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AnchorSpy } from "./anchor-spy";
import { LOCALE_PATH, SITE_COPY, type Locale, type SiteCopy } from "./content";
import { jsonLdScript, siteJsonLd } from "./seo";
import { Closing, Faq, Handoff, Hero, Hours, Knowledge, Modes, Orders, Queue, Security, Statement, Voices } from "./site-chapters";
import { SiteGlow } from "./site-glow";
import { SiteReveal } from "./site-reveal";
import "./site.css";
import "./site-chapters.css";

export { siteMetadata, siteViewport } from "./seo";

/** 能跑脚本时，赶在第一次绘制前给页面根标 data-js：等着播的入场只写在它下面。
    不用媒体查询 (scripting: enabled)：Chrome 120 才认识它，不少手机自带的浏览器内核更旧 */
const JS = 'document.currentScript.parentElement.dataset.js = "";';

/** 官网首页（REQ-SITE-001、PAGE-SITE）：中文在 /，英文在 /en，两版同一结构、只换文案。
    只有深色一套：data-theme 让里面的组件也取深色的 token */
export function SiteLanding({ locale }: { locale: Locale }) {
  const copy = SITE_COPY[locale];
  return (
    <div lang={copy.htmlLang} data-theme="dark" className="site-root" suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: JS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(siteJsonLd(locale)) }} />
      <a href="#main" className="focus-ring sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-40 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium">
        {copy.nav.skip}
      </a>
      <SiteHeader copy={copy} locale={locale} />
      <main id="main" tabIndex={-1}>
        <Hero copy={copy} />
        <Statement copy={copy} />
        <Queue copy={copy} />
        <Voices copy={copy} />
        <Modes copy={copy} />
        <Hours copy={copy} />
        <Knowledge copy={copy} />
        <Handoff copy={copy} />
        <Orders copy={copy} />
        <Security copy={copy} />
        <Faq copy={copy} />
        <Closing copy={copy} />
      </main>
      <SiteFooter copy={copy} locale={locale} />
      <AnchorSpy />
      <SiteReveal />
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
    <nav aria-label={copy.nav.switch} className="site-lang">
      {LANGUAGE_LINKS.map((l) => (
        <a key={l.locale} href={LOCALE_PATH[l.locale]} hrefLang={l.hrefLang} lang={l.hrefLang} aria-current={l.locale === locale ? "page" : undefined} className="focus-ring">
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
      <a href={LOCALE_PATH[locale]} className="site-brand focus-ring">
        <img src="/brand/lockup-reverse.svg" alt="Shopilot" width={450} height={96} />
      </a>
      <nav aria-label={copy.nav.label} className="site-anchors">
        {HEADER_ANCHORS.map((id) => (
          <a key={id} href={`#${id}`} className="focus-ring">
            {copy.nav[id]}
          </a>
        ))}
      </nav>
      <div className="site-entry">
        <LanguageSwitch copy={copy} locale={locale} />
        <a href="/login" className="site-text-link focus-ring">
          {copy.nav.login}
        </a>
        <a href="/signup" className={cn(buttonVariants(), "site-btn")}>
          {copy.nav.signup}
        </a>
      </div>
    </header>
  );
}

const FOOTER_ANCHORS = ["features", "languages", "modes", "knowledge", "orders", "security", "faq"] as const;

function SiteFooter({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <footer className="site-footer">
      <SiteGlow at="end" />
      <div className="site-wrap">
        <img src="/brand/symbol-reverse.svg" alt="" width={96} height={96} loading="lazy" />
        <p>
          {copy.footer.tagline}
          <span>{copy.footer.copyright}</span>
        </p>
        <nav aria-label={copy.nav.label}>
          <ul role="list">
            {FOOTER_ANCHORS.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className="focus-ring">
                  {copy.nav[id]}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <LanguageSwitch copy={copy} locale={locale} />
      </div>
    </footer>
  );
}
