// 问答语言版本的状态（REQ-KB-017）：列表标签、员工能不能补、员工能看到哪些版本。纯函数，组长与员工两个视图共用
import { liveVariant, type QaVariant } from "@/contracts/knowledge";
import type { QuickReplyLang } from "@/contracts/reception";

export type VariantTone = "warning" | "neutral" | "info";
export type VariantTag = { lang: QaVariant["lang"]; state: string | null; tone: VariantTone };

/**
 * 每个语言版本一个标签：待审（等组长审）、已退回、未看（客服补的已生效、组长还没看过，只在组长视角出）。
 * 员工视角只列已生效的和自己补的：别人还没生效的版本与他无关
 */
export function variantTags(variants: QaVariant[], viewer: { lead: true } | { lead: false; me: string }): VariantTag[] {
  return variants
    .filter((v) => viewer.lead || liveVariant(v) || v.by === viewer.me)
    .map((v) => {
      const status = v.status ?? "live";
      if (status === "review") return { lang: v.lang, state: "待审", tone: "warning" };
      if (status === "returned") return { lang: v.lang, state: "已退回", tone: "neutral" };
      if (viewer.lead && v.by && !v.seen) return { lang: v.lang, state: "未看", tone: "info" };
      return { lang: v.lang, state: null, tone: "neutral" };
    });
}

/** 缺这种语言版本：没有这个语言的版本，或只有被退回的（与服务端 library 的 missing 筛选同一口径） */
export function missingLangs(variants: QaVariant[], langs: QuickReplyLang[]): QuickReplyLang[] {
  return langs.filter((l) => !variants.some((v) => v.lang === l && (v.status ?? "live") !== "returned"));
}

/**
 * 员工能不能补或改这种语言：没有这一版、是自己补的、或别的客服补的还没生效（等审或已退回）都能；
 * 组长、管理员写的（没有 by）和别的客服已生效的不能（服务端 409 not_yours）
 */
export function canContribute(variants: QaVariant[], lang: string, me: string): boolean {
  const v = variants.find((x) => x.lang === lang);
  if (!v) return true;
  // AI 补的、合并带来的在等组长看，别再写一份
  if (!v.by || (v.from && v.status === "review")) return false;
  return v.by === me || !liveVariant(v);
}

/** 员工详情里能切换查看的版本：已生效的，加上自己补的（等审、已退回也给自己看） */
export function visibleVariants(variants: QaVariant[], me: string): QaVariant[] {
  return variants.filter((v) => liveVariant(v) || v.by === me);
}
