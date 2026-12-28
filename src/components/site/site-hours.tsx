"use client";

import { useRef, useState, type CSSProperties } from "react";
import type { SiteCopy } from "./content";

/** 一格 15 分钟，一天 96 格。示例的工作时间是 9 点到 18 点 */
const DAY = 96;
const OPEN = 36;
const CLOSE = 72;
const two = (n: number) => String(n).padStart(2, "0");
const clock = (t: number) => `${two(Math.floor(t / 4))}:${two((t % 4) * 15)}`;

/** 工作时间内外：拖动时刻，看这会儿由谁接。读数和说明随时刻变，刻度在指针附近升高（site-chapters.css） */
export function SiteHours({ copy }: { copy: SiteCopy["hours"] }) {
  const [t, setT] = useState(86);
  // 手指按在指针上往上滑时，浏览器会先挪一下时刻，再接管成滚动。接管时退回按下之前的时刻
  const before = useRef(t);
  const now = t >= OPEN && t < CLOSE ? copy.day : copy.night;
  return (
    <div className="dial" data-night={now === copy.night ? "" : undefined} style={{ "--t": t } as CSSProperties}>
      <p aria-hidden="true" className="dial-time">
        {clock(t)}
      </p>
      <p aria-hidden="true" className="dial-who">
        {now.who}
      </p>
      <div className="dial-rule">
        <div aria-hidden="true" className="dial-ticks">
          {Array.from({ length: DAY + 1 }, (_, i) => (
            <i key={i} data-open={i >= OPEN && i <= CLOSE ? "" : undefined} data-hour={i % 4 ? undefined : ""} style={{ "--i": i } as CSSProperties} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={DAY - 1}
          value={t}
          onChange={(e) => setT(Number(e.target.value))}
          onPointerDown={() => (before.current = t)}
          onPointerCancel={() => setT(before.current)}
          aria-label={copy.dial}
          aria-valuetext={`${clock(t)}, ${now.when}, ${now.mode}. ${now.who}`}
        />
      </div>
      <ul role="list" className="dial-shifts">
        {[copy.night, copy.day].map((shift) => (
          <li key={shift.when} data-on={shift === now ? "" : undefined}>
            {shift.when}
            <strong>{shift.mode}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
