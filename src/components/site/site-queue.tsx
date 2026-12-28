"use client";

import { useState, type CSSProperties } from "react";
import type { SiteCopy } from "./content";
import { Hi, MARKETS } from "./site-hi";

const COUNT = 72;

/** 固定的一串伪随机数。只用整数运算，服务端和各家浏览器算出来一样 */
const RANDOM = (() => {
  let x = 4021;
  return Array.from({ length: COUNT * 2 }, () => (x = (x * 9301 + 49297) % 233280));
})();
/** 第 i 位等了多久，折成线的高度，从长到短 */
const WAIT = RANDOM.slice(0, COUNT)
  .map((n) => Math.round((8 + (92 * n * n) / 233280 ** 2) * 10) / 1000)
  .sort((a, b) => b - a);
/** 入场前站在哪一位：先乱着，再按等待时间排好 */
const MESS = RANDOM.slice(COUNT)
  .map((n, i) => ({ n, i }))
  .sort((a, b) => a.n - b.n)
  .map(({ i }) => i);

/** 排队认领：一根线是一位买家，排头那位举着气泡。点「认领」接走 TA，后面的往前补 */
export function SiteQueue({ copy }: { copy: SiteCopy["queue"] }) {
  const [taken, setTaken] = useState(0);
  return (
    <div className="queue" data-reveal>
      <Hi key={taken} from={MARKETS[taken % MARKETS.length]} loading="lazy" className="queue-hi" />
      <ul role="presentation" className="queue-bars">
        {Array.from({ length: COUNT + 2 }, (_, n) => {
          // 刚接走的那位和下一位新来的也在，只是看不见，这样补位时才有东西可动
          const i = n - 1;
          const at = Math.min(Math.max(i, 0), COUNT - 1);
          return <li key={taken + n} aria-hidden="true" data-off={i === at ? undefined : ""} data-next={i ? undefined : ""} style={{ "--i": i, "--from": MESS[at], "--h": WAIT[at] } as CSSProperties} />;
        })}
      </ul>
      <div className="queue-foot">
        <span className="queue-first">{copy.first}</span>
        <button type="button" className="site-key focus-ring" onClick={() => setTaken(taken + 1)}>
          {copy.claim}
        </button>
        <span role="status">{taken ? copy.claimed.replace("{n}", String(taken)) : ""}</span>
        <span className="queue-last">{copy.last}</span>
      </div>
    </div>
  );
}
