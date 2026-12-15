"use client";

import { Languages } from "lucide-react";
import { useState } from "react";
import type { Locale } from "./content";
import { SHIPPING_QUESTION } from "./demo-data";

/** 首屏悬浮的买家问题：点一下在马来语原文和当前语言的译文之间切换，不自动切换 */
export function BuyerQuestion({ locale, translate, original }: { locale: Locale; translate: string; original: string }) {
  const [translated, setTranslated] = useState(false);
  const lang = translated ? locale : "ms";

  return (
    <button
      type="button"
      className="site-question site-glass state-layer focus-ring grid gap-1.5 px-4 py-3 text-start"
      onClick={() => setTranslated(!translated)}
    >
      <span className="flex items-center justify-between gap-4 text-xs font-medium">
        <span className="site-question-from">
          <span>{SHIPPING_QUESTION.buyer}</span>
          <span aria-hidden className="site-question-sep" />
          <span>{SHIPPING_QUESTION.market}</span>
        </span>
        <span className="site-question-switch inline-flex items-center gap-1">
          <Languages aria-hidden className="size-4" />
          {translated ? original : translate}
        </span>
      </span>
      <span aria-live="polite" aria-atomic="true" className="text-sm font-medium">
        <span lang={lang} key={lang} className="block">
          {SHIPPING_QUESTION[lang]}
        </span>
      </span>
    </button>
  );
}
