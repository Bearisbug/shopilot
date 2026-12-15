import type { CSSProperties, ReactNode } from "react";
import { ChevronDown, Inbox, Info, ListChecks, Music2, ShoppingBag } from "lucide-react";
import type { SiteCopy } from "./content";
import { ModesDemo } from "./modes-demo";
import { Plate, type PlateKind, PlateStack } from "./site-figures";
import "./site-sections.css";

/* 官网首屏之后的区块（REQ-SITE-001、PAGE-SITE）。界面文字全部来自 copy；区块 id 是顶栏与页脚导航的锚点。
   #features 一条消息怎么进来；#modes 可操作的接待设置；#orders、#knowledge、#security 共用一摞薄片；#faq。
   细节默认收起，用原生 details 展开，内容一直在 HTML 里。 */

type SectionProps = { copy: SiteCopy };

/** 折叠行的方向图标：紧贴在文字前面，收起时指向行内末端，展开后朝下（INT-095） */
function FoldMark() {
  return <ChevronDown aria-hidden="true" className="site-fold-icon size-4" />;
}

/** 各站点的线汇成一条，落进同一个收件箱。线是装饰；平台、站点与接入说明是真实文字 */
function Lanes({ copy }: SectionProps) {
  const p = copy.platforms;
  // 每个站点一行、行高相等：线从每行的中线出发，汇到整块的中线（svg 按盒子拉伸，所以两边一定对得上）
  const height = p.markets.length * 20;
  const wires = p.markets.map(([code], i) => <path key={code} vectorEffect="non-scaling-stroke" d={`M0 ${10 + 20 * i}C52 ${10 + 20 * i} 48 ${height / 2} 100 ${height / 2}`} />);
  return (
    <div className="site-lanes">
      <ul role="list" className="site-lanes-platforms">
        <li>
          <ShoppingBag aria-hidden="true" className="size-4" />
          {p.names[0]}
        </li>
        <li>
          <Music2 aria-hidden="true" className="size-4" />
          {p.names[1]}
        </li>
      </ul>
      <div className="site-lanes-figure">
        <ul role="list" className="site-lanes-markets">
          {p.markets.map(([code, name]) => (
            <li key={code}>
              <span className="font-mono text-xs font-semibold">{code}</span>
              <span className="site-band-dim">{name}</span>
            </li>
          ))}
        </ul>
        <div aria-hidden="true" className="site-lanes-wires">
          <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" focusable="false">
            {wires}
          </svg>
          <div className="site-lanes-signal">
            <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" focusable="false">
              {wires}
            </svg>
          </div>
        </div>
        <span aria-hidden="true" className="site-lanes-inbox">
          <Inbox className="size-5" />
        </span>
      </div>
      <details className="site-fold site-fold-note">
        <summary className="state-layer focus-ring">
          <FoldMark />
          <span>{p.title}</span>
        </summary>
        <p>{p.note}</p>
      </details>
    </div>
  );
}

export function FeaturesSection({ copy }: SectionProps) {
  const f = copy.features;
  return (
    <section id="features" aria-labelledby="features-title" tabIndex={-1} className="site-section site-band site-band-screen outline-none">
      <div className="site-band-inner site-band-split">
        <div>
          <h2 id="features-title" className="site-headline">
            {f.title}
          </h2>
          <p className="site-lead site-band-dim mt-4 max-w-[30rem]">{f.lead}</p>
          <Lanes copy={copy} />
        </div>
        {/* 六件事排在一条轨上：只露标题，正文点开才出现；轨上的橙线跟着阅读位置往下走 */}
        <ul role="list" className="site-rail">
          {f.items.map((item) => (
            <li key={item.key}>
              <details className="site-fold">
                <summary className="state-layer focus-ring">
                  <span aria-hidden="true" className="site-node">
                    <FoldMark />
                  </span>
                  <span>{item.title}</span>
                </summary>
                <p>{item.body}</p>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function ModesSection({ copy }: SectionProps) {
  const m = copy.modes;
  // 窄容器里表格改成每档一组，列名经自定义属性注入到每格前面（RESP-034）
  const labels = { "--site-col-ai": JSON.stringify(m.table.ai), "--site-col-agent": JSON.stringify(m.table.agent) } as CSSProperties;
  return (
    <section id="modes" aria-labelledby="modes-title" tabIndex={-1} className="site-section site-band site-band-inverse site-band-screen outline-none">
      <div className="site-band-inner site-band-split">
        <div>
          <h2 id="modes-title" className="site-headline">
            {m.title}
          </h2>
          <p className="site-lead site-band-dim mt-4 max-w-[30rem]">{m.lead}</p>
          <p className="site-modes-note mt-8 max-w-[30rem]">
            <Info aria-hidden="true" className="size-4" />
            <span>{m.note}</span>
          </p>
          <details className="site-fold mt-4">
            <summary className="state-layer focus-ring">
              <FoldMark />
              <span>{m.table.caption}</span>
            </summary>
            <div className="site-modes-table">
              <table style={labels}>
                {/* 表名与上面的开关同文，开关已经可见，这里只留给读屏 */}
                <caption className="sr-only">{m.table.caption}</caption>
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
          </details>
        </div>
        {/* 可操作的店铺接待设置：面板自身不改，只把它放到反色场里的一圈轨道前面。轨道是外框、圆、指针三层，尺寸与转动见 site-sections.css */}
        <div className="site-modes-device">
          <div aria-hidden="true" className="site-modes-orbit">
            <div className="site-modes-ring">
              <div className="site-modes-arm">
                <i className="site-modes-sun" />
              </div>
            </div>
          </div>
          <ModesDemo copy={m} />
        </div>
      </div>
    </section>
  );
}

/** 经验卡示例：第一步是起点，后面几步按情况分支，用折线挂在第一步下面 */
function PlaybookSample({ copy }: SectionProps) {
  const c = copy.knowledge.card;
  return (
    <figure className="site-sample">
      <figcaption>
        <span className="site-sample-label">
          <ListChecks aria-hidden="true" className="size-4" />
          <span>{c.label}</span>
        </span>
        <span className="site-sample-title">{c.title}</span>
      </figcaption>
      <ul role="list" className="site-sample-scope">
        {c.scope.map((s) => (
          <li key={s} className="site-chip">
            {s}
          </li>
        ))}
      </ul>
      <ol role="list" className="site-steps">
        {c.steps.map((step, i) => (
          <li key={step.when}>
            <span className="site-chip" data-first={i === 0 ? "" : undefined}>
              {step.when}
            </span>
            <span>{step.then}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

const CHAPTERS = ["orders", "knowledge", "security"] as const satisfies readonly PlateKind[];

/** 一章：标题、一句导语、一行可展开的要点。要点的标题连成一行当开关，展开后逐条给说明 */
function Chapter({ kind, title, lead, items, separator, children }: { kind: PlateKind; title: string; lead: string; items: { key: string; title: string; body: string }[]; separator: string; children?: ReactNode }) {
  return (
    <section id={kind} aria-labelledby={`${kind}-title`} tabIndex={-1} className="site-chapter outline-none" data-chapter={kind}>
      {/* 窄屏每章自带一张薄片；宽屏换成左侧吸住的一整摞 */}
      <Plate kind={kind} className="site-chapter-plate" />
      <h2 id={`${kind}-title`} className="site-headline">
        {title}
      </h2>
      <p className="site-lead site-band-dim mt-4 max-w-[32rem]">{lead}</p>
      <details className="site-fold site-terms mt-5">
        <summary className="state-layer focus-ring">
          <FoldMark />
          <span>{items.map((item) => item.title).join(separator)}</span>
        </summary>
        <dl>
          {items.map((item) => (
            <div key={item.key}>
              <dt>{item.title}</dt>
              <dd>{item.body}</dd>
            </div>
          ))}
        </dl>
        {children}
      </details>
    </section>
  );
}

/** 订单售后、知识库、团队与安全三章共用一摞薄片（#orders、#knowledge、#security 都在这里） */
export function OperationsSection({ copy }: SectionProps) {
  return (
    <div className="site-section site-band site-band-tint site-chapters">
      <div className="site-band-inner site-chapters-grid">
        <div className="site-chapters-visual">
          <PlateStack />
          {/* 三章之间直接跳：宽屏随薄片悬停在一侧，窄屏排在三章前面。
              读到哪一章就标哪一条，记号与顶栏锚点同一套（site-anchors、site-nav-link，见 site.css） */}
          <ul role="list" className="site-jump site-anchors">
            {CHAPTERS.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className="site-nav-link state-layer focus-ring">
                  {copy.nav[id]}
                </a>
              </li>
            ))}
          </ul>
        </div>
        <div>
          {CHAPTERS.map((id) => {
            const c = copy[id];
            return (
              <Chapter key={id} kind={id} title={c.title} lead={c.lead} items={c.items} separator={copy.demo.listSep}>
                {id === "knowledge" && <PlaybookSample copy={copy} />}
              </Chapter>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 常见问题：原生 details，零脚本，答案写在 HTML 里；默认全部收起，互不排斥（INT-094） */
export function FaqSection({ copy }: SectionProps) {
  const q = copy.faq;
  return (
    <section id="faq" aria-labelledby="faq-title" tabIndex={-1} className="site-section site-band outline-none">
      <div className="site-band-inner site-band-split">
        {/* 宽屏这一栏只有标题：让它占满整行高度，标题在里面吸住，读到后面几问时还看得见这一节是什么 */}
        <div className="site-faq-head">
          <h2 id="faq-title" className="site-headline site-faq-title">
            {q.title}
          </h2>
        </div>
        <div className="site-faq">
          {q.items.map((item) => (
            <details key={item.q} className="site-fold">
              <summary className="state-layer focus-ring">
                <FoldMark />
                <span>{item.q}</span>
              </summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
