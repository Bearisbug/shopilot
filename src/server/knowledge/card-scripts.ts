// 经验卡步骤话术的中文释义（REQ-KB-011）：保存时补，话术没变就沿用上一版的释义；中文话术的释义就是原文。
// 翻译失败不挡保存，释义留空，下次保存再补。
import type { CardContent, CardScript } from "@/contracts/cards";
import { translateText } from "@/server/ai/translate";

const key = (s: Pick<CardScript, "lang" | "text">) => `${s.lang}\u0000${s.text}`;

export async function fillScriptMeanings(prev: CardContent | null, next: CardContent): Promise<CardContent> {
  const known = new Map<string, string>();
  for (const st of prev?.steps ?? []) for (const s of st.scripts ?? []) if (s.zh) known.set(key(s), s.zh);
  const steps = await Promise.all(
    next.steps.map(async (st) => {
      if (!st.scripts?.length) return st;
      const scripts = await Promise.all(
        st.scripts.map(async (s): Promise<CardScript> => {
          if (s.lang === "zh") return { lang: s.lang, text: s.text, zh: s.text };
          const zh = known.get(key(s)) ?? (await translateText(s.text, "zh").catch(() => null));
          return { lang: s.lang, text: s.text, zh: zh || null };
        }),
      );
      return { ...st, scripts };
    }),
  );
  return { ...next, steps };
}
