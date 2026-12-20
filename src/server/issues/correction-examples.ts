// 提取时带上的人工纠错示例：组长、管理员在买家之声里把 AI 打错的段改对后，之后的提取拿最近几条当例子。
// 接口与 VOC 线约定的 getRecentCorrectionsForPrompt(merchantId, limit) 同名同形；VOC 线合入后改从 src/server/voc/ 引用，删掉这份。
import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/server/db/client";

/** 一条纠错示例：summary 是 AI 写的一句问题总结；aiCategory 是 AI 原来归的一级，category / subcategory 是人工改成的；notBuyer 表示人工标了「不是买家的问题」 */
export type CorrectionExample = { summary: string; aiCategory: string | null; category: string | null; subcategory: string | null; notBuyer: boolean };

/** 最近改过问题类别、二级或标了「不是买家的问题」的纠错（只改产品的不算），新的在前；没有总结的段跳过 */
export async function getRecentCorrectionsForPrompt(merchantId: string, limit: number): Promise<CorrectionExample[]> {
  const VC = schema.vocCorrection;
  const G = schema.segment;
  const ai = alias(schema.issueCategory, "ai_category");
  const fixed = alias(schema.issueCategory, "fixed_category");
  const rows = await db()
    .select({ summary: G.issueSummary, aiCategory: ai.name, category: fixed.name, subcategory: schema.issueSubcategory.name, notBuyer: VC.notBuyer })
    .from(VC)
    .innerJoin(G, eq(G.id, VC.segmentId))
    .leftJoin(ai, eq(ai.id, G.issueCategoryId))
    .leftJoin(fixed, eq(fixed.id, VC.categoryId))
    .leftJoin(schema.issueSubcategory, eq(schema.issueSubcategory.id, VC.subcategoryId))
    .where(and(eq(VC.merchantId, merchantId), isNotNull(G.issueSummary), or(isNotNull(VC.categoryId), isNotNull(VC.subcategoryId), eq(VC.notBuyer, true))))
    .orderBy(desc(VC.correctedAt))
    .limit(limit);
  return rows.map((r) => ({ summary: r.summary!, aiCategory: r.aiCategory, category: r.category, subcategory: r.subcategory, notBuyer: r.notBuyer }));
}
