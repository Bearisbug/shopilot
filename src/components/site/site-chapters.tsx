import { Fragment } from "react";
import { ArrowDown, ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VOICES, type SiteCopy } from "./content";

/**
 * 官网的各章。每章是一段滚动行程，里面的画面钉住不动，随滚动推进。
 * 文字全部在这里输出；画布由 stage/player.ts 按 data-scene 放进来，再照 data-act 的位置画，
 * 它还会给当前读到的条目标 data-on，给标注写位置。没有脚本或画不了时，各章按普通段落排（site-chapters.css）。
 * 章节带 tabIndex -1：从顶栏和页脚跳过来时，键盘焦点跟着落到这一章。
 */
type Chapter = { copy: SiteCopy };

/** 按文案里的换行符分行。行与行之间补一个空格，读屏和复制出来的英文不会粘在一起 */
function Lines({ text }: { text: string }) {
  return text.split("\n").map((line, i) => (
    <span key={i} className="site-line" style={{ "--i": i } as React.CSSProperties}>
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

function Title({ id, text }: { id: string; text: string }) {
  return (
    <h2 id={id} className="site-title">
      <Lines text={text} />
    </h2>
  );
}

/** 长镜头：前五幕共用一块钉住的画布，文字叠在上面依次滚过 */
export function Film({ copy }: Chapter) {
  return (
    <div className="film" data-scene="film">
      <div className="film-rail">
        <div className="film-view">
          <picture>
            <source media="(prefers-color-scheme: dark) and (orientation: portrait)" srcSet="/site/hero-dark-tall.webp" />
            <source media="(prefers-color-scheme: dark)" srcSet="/site/hero-dark-wide.webp" />
            <source media="(orientation: portrait)" srcSet="/site/hero-light-tall.webp" />
            <img src="/site/hero-light-wide.webp" alt="" width={1440} height={900} fetchPriority="high" className="film-poster" />
          </picture>
        </div>
      </div>
      <Intro copy={copy} />
      <section id="why" aria-labelledby="site-why" tabIndex={-1} data-act="statement" className="act act-statement">
        <div className="act-view">
          <h2 id="site-why" className="statement">
            <Lines text={copy.statement} />
          </h2>
        </div>
      </section>
      <section id="features" aria-labelledby="site-features" tabIndex={-1} data-act="queue" className="act act-queue">
        <div className="act-view">
          <Title id="site-features" text={copy.queue.title} />
          <p className="site-lead">{breaks(copy.queue.body)}</p>
        </div>
      </section>
      <Voices copy={copy} />
      <Modes copy={copy} />
    </div>
  );
}

function Intro({ copy }: Chapter) {
  const h = copy.hero;
  return (
    <section id="intro" aria-labelledby="site-hero-title" className="intro">
      <h1 id="site-hero-title" className="intro-title">
        <Lines text={h.title} />
      </h1>
      <div className="intro-row">
        <p className="site-lead">{breaks(h.lead)}</p>
        <div className="intro-actions">
          <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "site-ink-btn site-start h-12 rounded-full px-6 text-base")}>
            {h.signup}
            <ArrowRight aria-hidden />
          </a>
          <a href="#why" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "site-down h-12 rounded-full px-5 text-base text-(--site-ink)")}>
            {h.more}
            <ArrowDown aria-hidden />
          </a>
        </div>
      </div>
    </section>
  );
}

/** 六句买家原话贴在玻璃上，译文在旁边。读到哪一句由滚动决定，站点代号是普通锚点，跳到那一句停留的位置 */
function Voices({ copy }: Chapter) {
  const v = copy.voices;
  return (
    <section id="languages" aria-labelledby="site-languages" tabIndex={-1} data-act="voices" className="act act-voices">
      {VOICES.map(({ market }, i) => (
        <span key={market} id={`voice-${market.toLowerCase()}`} className="voice-stop" style={{ "--i": i } as React.CSSProperties} />
      ))}
      <div className="act-view">
        <div className="voices-head">
          <Title id="site-languages" text={v.title} />
          <p className="site-lead">{breaks(v.body)}</p>
        </div>
        <ul role="list" className="voices">
          {VOICES.map(({ market, lang, said }, i) => (
            <li key={market} data-on={i ? undefined : ""} className="voice">
              <p className="voice-from">
                <span>{v.places[i]}</span>
                <span>{v.tongues[i]}</span>
              </p>
              <p className="voice-read">{v.reads[i]}</p>
              <p lang={lang} className="voice-said">
                {said}
              </p>
            </li>
          ))}
        </ul>
        <nav aria-label={v.jump} className="voice-jump">
          {VOICES.map(({ market }, i) => (
            <a key={market} href={`#voice-${market.toLowerCase()}`} aria-label={v.places[i]} aria-current={i ? undefined : "true"} className="state-layer focus-ring">
              {market}
            </a>
          ))}
        </nav>
      </div>
    </section>
  );
}

/** 接待档位：原生单选，方向键、点按、横向拖动都能换档；说明跟着选中项走，不需要脚本 */
function Modes({ copy }: Chapter) {
  const m = copy.modes;
  return (
    <section id="modes" aria-labelledby="site-modes" tabIndex={-1} data-act="modes" className="act act-modes">
      <div className="act-view">
        <div className="modes-copy">
          <Title id="site-modes" text={m.title} />
          <p className="site-lead">{breaks(m.body)}</p>
          <fieldset className="tiers">
            <legend className="sr-only">{m.legend}</legend>
            {m.tiers.map((t, i) => (
              <label key={i} className="tier">
                <input type="radio" name="site-tier" value={i} defaultChecked={i === 2} aria-describedby={`site-tier-${i}`} />
                <span>{t.name}</span>
              </label>
            ))}
          </fieldset>
          <div className="tier-notes">
            {m.tiers.map((t, i) => (
              <p key={i} id={`site-tier-${i}`}>
                <strong>{t.ai}</strong> {breaks(t.you)}
              </p>
            ))}
          </div>
          <p className="site-note">{breaks(m.note)}</p>
        </div>
      </div>
    </section>
  );
}

/** 下班：同一张台面从下午走到夜里，时钟跟着滚动，过了 18:00 换一档 */
export function Hours({ copy }: Chapter) {
  const h = copy.hours;
  return (
    <section id="hours" aria-labelledby="site-hours" tabIndex={-1} data-scene="lantern" className="act act-hours">
      <div className="act-view">
        <div className="hours-copy">
          <Title id="site-hours" text={h.title} />
          <p className="site-lead">{breaks(h.body)}</p>
        </div>
        <div className="hours-clock">
          <p aria-hidden="true" className="clock" data-time="16:00" />
          <ul role="list" className="shifts">
            {[h.day, h.night].map((shift, i) => (
              <li key={i} data-on={i ? undefined : ""}>
                <span>{shift.when}</span>
                <strong>{shift.mode}</strong>
              </li>
            ))}
          </ul>
          <p className="site-note">{breaks(h.note)}</p>
        </div>
      </div>
    </section>
  );
}

/** 出处：一面资料墙，气泡当透镜；照到哪条依据，左边对应的资料就亮 */
export function Knowledge({ copy }: Chapter) {
  const k = copy.knowledge;
  return (
    <section id="knowledge" aria-labelledby="site-knowledge" tabIndex={-1} data-scene="lens" className="act act-knowledge site-night">
      <div className="act-view">
        <div className="knowledge-copy">
          <Title id="site-knowledge" text={k.title} />
          <p className="site-lead">{breaks(k.body)}</p>
          <ul role="list" className="sources">
            {k.sources.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <p>{breaks(s.body)}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** 交接：从夜里到天亮，光从左边那只流到右边 */
export function Handoff({ copy }: Chapter) {
  const h = copy.handoff;
  return (
    <section id="handoff" aria-labelledby="site-handoff" tabIndex={-1} data-scene="dawn" className="act act-handoff site-night">
      <div className="act-view">
        <Title id="site-handoff" text={h.title} />
        <div className="handoff-copy">
          <p className="site-lead">{breaks(h.body)}</p>
          <ul role="list" className="triggers">
            {h.triggers.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** 订单：包裹一层层拆开，每层引出一条标注 */
export function Orders({ copy }: Chapter) {
  const o = copy.orders;
  return (
    <section id="orders" aria-labelledby="site-orders" tabIndex={-1} data-scene="parcel" className="act act-orders">
      <div className="act-view">
        <div className="orders-copy">
          <Title id="site-orders" text={o.title} />
          <p className="site-lead">{breaks(o.body)}</p>
        </div>
        <ul role="list" className="layers">
          {o.layers.map((l) => (
            <li key={l.title}>
              <h3>{l.title}</h3>
              <p>{breaks(l.body)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** 团队：操作一圈圈记下来，五个节点标着时间和动作 */
export function Security({ copy }: Chapter) {
  const s = copy.security;
  return (
    <section id="security" aria-labelledby="site-security" tabIndex={-1} data-scene="rings" className="act act-security">
      <div className="act-view">
        <Title id="site-security" text={s.title} />
        <ul role="list" className="guards">
          {s.items.map((x) => (
            <li key={x.title}>
              <h3>{x.title}</h3>
              <p>{breaks(x.body)}</p>
            </li>
          ))}
        </ul>
        <ol role="list" className="marks">
          {s.marks.map((m, i) => (
            <li key={i}>
              <time>{m.at}</time>
              <span>{m.what}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function Faq({ copy }: Chapter) {
  return (
    <section id="faq" aria-labelledby="site-faq" tabIndex={-1} className="faq">
      <h2 id="site-faq" className="site-title">
        {copy.faq.title}
      </h2>
      <div className="faq-list">
        {copy.faq.items.map((x) => (
          <details key={x.q}>
            <summary className="focus-ring">{x.q}</summary>
            <p>{x.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** 收尾：三片玻璃合成标志 */
export function Finale({ copy }: Chapter) {
  const c = copy.closing;
  return (
    <section aria-labelledby="site-closing" data-scene="finale" className="act act-finale">
      <div className="act-view">
        <div className="finale-copy">
          <h2 id="site-closing" className="finale-title">
            {c.title}
          </h2>
          <p className="site-lead">{breaks(c.lead)}</p>
          <div className="finale-actions">
            <a href="/signup" className={cn(buttonVariants({ size: "lg" }), "site-ink-btn site-start h-14 rounded-full px-8 text-lg")}>
              {c.signup}
              <ArrowRight aria-hidden />
            </a>
            <a href="/login" className="focus-ring inline-flex min-h-12 items-center rounded-sm text-sm font-medium underline-offset-4 hover:underline">
              {c.login}
            </a>
          </div>
          {c.langNote && <p className="site-note">{breaks(c.langNote)}</p>}
        </div>
      </div>
    </section>
  );
}
