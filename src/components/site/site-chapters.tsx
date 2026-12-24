import { Fragment, type CSSProperties } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VOICES, type SiteCopy } from "./content";
import { ordersFigure } from "./site-figures";
import { SiteGlow } from "./site-glow";
import { Hi, MARKETS } from "./site-hi";
import { SiteHours } from "./site-hours";
import { SiteQueue } from "./site-queue";

/**
 * 官网的各章。规则和文字都在服务端输出，没有脚本时整页照样能读。
 * 章节带 tabIndex -1：从顶栏和页脚跳过来时，键盘焦点跟着落到这一章。
 */
type Chapter = { copy: SiteCopy };

const nth = (i: number) => ({ "--i": i }) as CSSProperties;

/** 按文案里的换行符分行。行与行之间补一个空格，读屏和复制出来的英文不会粘在一起 */
function Lines({ text }: { text: string }) {
  return text.split("\n").map((line, i) => (
    <span key={i} className="site-line">
      {i ? " " : ""}
      {line}
    </span>
  ));
}

/** 正文在每个中文标点后补一个换行点。Safari 的 word-break: keep-all 只在空格处换行，不补的话整句中文会从任意一个字断开 */
const breaks = (text: string) =>
  text.split(/(?<=[，。、；：！？])/).map((part, i) => (
    <Fragment key={i}>
      {i ? <wbr /> : null}
      {part}
    </Fragment>
  ));

/** 方括号里的字点亮 */
const lit = (text: string) => text.split(/[[\]]/).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));

export function SignupLink({ label, className }: { label: string; className?: string }) {
  return (
    <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "site-btn", className)}>
      {label}
    </a>
  );
}

export function Hero({ copy }: Chapter) {
  const h = copy.hero;
  return (
    <section id="intro" aria-labelledby="site-hero-title" className="site-hero">
      <SiteGlow at="hero" />
      <div data-lead className="site-hero-lead">
        <div aria-hidden="true" className="site-stack">
          {[3, 2, 1, 0].map((i) => (
            <i key={i} style={nth(i)} />
          ))}
        </div>
        <div aria-hidden="true" className="site-hi">
          {MARKETS.map((from, i) => (
            <Hi key={from} from={from} style={nth(i)} />
          ))}
        </div>
        <h1 id="site-hero-title">
          <Lines text={h.title} />
        </h1>
        <p>{breaks(h.lead)}</p>
        <SignupLink label={h.signup} />
      </div>
    </section>
  );
}

/** 一句话说清：滚到哪儿亮到哪儿。宽屏两段一行，窄屏一段一行 */
export function Statement({ copy }: Chapter) {
  return (
    <section id="why" aria-labelledby="site-why" tabIndex={-1} className="site-wrap site-why">
      <h2 id="site-why">
        {copy.statement.map((part, i) => (
          <Fragment key={i}>
            {i && copy.htmlLang === "en" ? " " : ""}
            <span style={nth(i)}>{part}</span>
            {i < 5 ? <br className={i % 2 ? undefined : "site-narrow"} /> : null}
          </Fragment>
        ))}
      </h2>
    </section>
  );
}

export function Queue({ copy }: Chapter) {
  const q = copy.queue;
  return (
    <section id="features" aria-labelledby="site-features" tabIndex={-1} className="site-wrap">
      <div className="site-split">
        <h2 id="site-features" className="site-title">
          <Lines text={q.title} />
        </h2>
        <p className="site-body">{breaks(q.body)}</p>
      </div>
      <SiteQueue copy={q} />
    </section>
  );
}

/** 六种文字在左，读成一种在右 */
export function Voices({ copy }: Chapter) {
  const v = copy.voices;
  return (
    <section id="languages" aria-labelledby="site-languages" tabIndex={-1} className="site-wrap">
      <div className="site-split">
        <h2 id="site-languages" className="site-title">
          <Lines text={v.title} />
        </h2>
        <p className="site-body">{breaks(v.body)}</p>
      </div>
      <div aria-hidden="true" className="voices-head">
        <span>{v.said}</span>
        <span>{v.read}</span>
      </div>
      <ul role="list" className="voices">
        {VOICES.map(({ market, lang, said }, i) => (
          <li key={market}>
            <p className="voice-from">
              {v.places[i]}
              <span>{v.tongues[i]}</span>
            </p>
            <p lang={lang} className="voice-said">
              {said}
            </p>
            <p className="voice-read">{v.reads[i]}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 接待档位：四个原生单选。连线图和说明都看选中的是哪一档（样式里的 :has），不需要脚本 */
export function Modes({ copy }: Chapter) {
  const m = copy.modes;
  const [ai, agent, buyer] = m.nodes;
  return (
    <section id="modes" aria-labelledby="site-modes" tabIndex={-1} className="site-wrap modes">
      <h2 id="site-modes" className="site-title">
        <Lines text={m.title} />
      </h2>
      <p className="site-body">{breaks(m.body)}</p>
      <div aria-hidden="true" className="modes-map">
        <span className="node node-ai">{ai}</span>
        <span className="link link-ai">
          <b>{m.links.compare}</b>
          <b>{m.links.draft}</b>
        </span>
        <span className="node node-agent">{agent}</span>
        <span className="link link-agent">
          <b>{m.links.reply}</b>
        </span>
        <span className="node node-buyer">{buyer}</span>
        <span className="hop">
          <b>{m.links.reply}</b>
        </span>
      </div>
      <fieldset>
        <legend className="sr-only">{m.legend}</legend>
        {m.tiers.map((t, i) => (
          <label key={i} className="site-key">
            <input type="radio" name="site-tier" value={i} defaultChecked={i === 2} aria-describedby={`site-tier-${i}`} className="sr-only" />
            {t.name}
          </label>
        ))}
        <div aria-hidden="true" className="modes-reach">
          <span>Shopee</span>
          <span>TikTok Shop</span>
        </div>
      </fieldset>
      <ul role="list" className="modes-notes">
        {m.tiers.map((t, i) => (
          <li key={i} id={`site-tier-${i}`}>
            <strong>{t.name}</strong>
            <p>
              {breaks(t.ai)}
              {copy.htmlLang === "en" ? " " : <wbr />}
              {breaks(t.you)}
            </p>
          </li>
        ))}
      </ul>
      <p className="site-note">{breaks(m.note)}</p>
    </section>
  );
}

export function Hours({ copy }: Chapter) {
  const h = copy.hours;
  return (
    <section id="hours" aria-labelledby="site-hours" tabIndex={-1} className="site-wrap hours">
      <h2 id="site-hours" className="site-title">
        <Lines text={h.title} />
      </h2>
      <p className="site-body">{breaks(h.body)}</p>
      <SiteHours copy={h} />
      <p className="site-note">{breaks(h.note)}</p>
    </section>
  );
}

/** 出处：一条回复拆成四段，每段往下引到它用的资料 */
export function Knowledge({ copy }: Chapter) {
  const k = copy.knowledge;
  return (
    <section id="knowledge" aria-labelledby="site-knowledge" tabIndex={-1} className="site-wrap">
      <div className="site-split">
        <h2 id="site-knowledge" className="site-title">
          <Lines text={k.title} />
        </h2>
        <p className="site-body">{breaks(k.body)}</p>
      </div>
      <p className="ask">{k.ask}</p>
      <ol role="list" className="reply" data-reveal>
        {k.reply.map((r, i) => (
          <li key={r.title} style={nth(i)}>
            <p>{r.say}</p>
            <h3>{r.title}</h3>
            <p>{breaks(r.body)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Handoff({ copy }: Chapter) {
  const h = copy.handoff;
  return (
    <section id="handoff" aria-labelledby="site-handoff" tabIndex={-1} className="site-wrap">
      <h2 id="site-handoff" className="site-head">
        {breaks(h.title)}
      </h2>
      <p className="site-head">{breaks(h.body)}</p>
      <ul role="list" className="triggers">
        {h.triggers.map((t) => (
          <li key={t.title} className="site-card">
            <p>{lit(t.say)}</p>
            <h3>{t.title}</h3>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ORDERS = ordersFigure();

export function Orders({ copy }: Chapter) {
  const o = copy.orders;
  return (
    <section id="orders" aria-labelledby="site-orders" tabIndex={-1} className="site-wrap orders">
      <h2 id="site-orders" className="site-title">
        {o.title}
      </h2>
      <p className="site-body">{breaks(o.body)}</p>
      <div className="layers" data-reveal>
        <div dangerouslySetInnerHTML={{ __html: ORDERS }} />
        <ul role="list">
          {o.layers.map((l, i) => (
            <li key={l.title} style={nth(i)}>
              <h3>{l.title}</h3>
              <p>{breaks(l.body)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Security({ copy }: Chapter) {
  const s = copy.security;
  return (
    <section id="security" aria-labelledby="site-security" tabIndex={-1} className="site-wrap">
      <h2 id="site-security" className="site-title security-title">
        <Lines text={s.title} />
      </h2>
      <ol role="list" className="marks" data-reveal>
        {s.marks.map((m, i) => (
          <li key={i} style={nth(i)}>
            <time>{m.at}</time>
            <span>{m.what}</span>
          </li>
        ))}
      </ol>
      <ul role="list" className="guards">
        {s.items.map((x) => (
          <li key={x.title}>
            <h3>{x.title}</h3>
            <p>{breaks(x.body)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Faq({ copy }: Chapter) {
  return (
    <section id="faq" aria-labelledby="site-faq" tabIndex={-1} className="site-wrap faq">
      <h2 id="site-faq" className="site-head">
        {copy.faq.title}
      </h2>
      <div>
        {copy.faq.items.map((x) => (
          <details key={x.q} name="site-faq">
            <summary className="focus-ring">{x.q}</summary>
            <p>{breaks(x.a)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Closing({ copy }: Chapter) {
  const c = copy.closing;
  return (
    <section aria-labelledby="site-closing" className="site-closing">
      <img src="/site/symbol-1.webp" srcSet="/site/symbol-1.webp 1x, /site/symbol-2.webp 2x" alt="" width={208} height={207} loading="lazy" draggable={false} data-reveal className="site-mark" />
      <h2 id="site-closing" className="site-title">
        {c.title}
      </h2>
      <p className="site-body">{breaks(c.lead)}</p>
      <SignupLink label={c.signup} />
      <a href="/login" className="site-text-link focus-ring">
        {c.login}
      </a>
      {c.langNote && <p className="site-note">{c.langNote}</p>}
    </section>
  );
}
