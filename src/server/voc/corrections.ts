// 纠错回给提取当示例（FLOW-VOC、REQ-OPS-002）：组长、管理员在买家之声改过的问题类别、二级或标的「不是买家的问题」，
// 取最近几条拼进问题提取提示词的示例部分。这里只查数据；怎么拼进提示词由问题提取（src/server/issues/extract.ts）负责。
import { aliasedTable, and, desc, eq, isNotNull, or } from "drizzle-orm";
import { db, schema } from "@/server/db/client";

/**
 * 一条纠错示例：summary 是 AI 写的问题总结；from 原类别名、to 改成的类别名（只改了二级或只标了不是买家的问题时为 null）；
 * subcategory 是改成的二级名（没改二级时为 null）
 */
export type VocPromptCorrection = { summary: string; from: string | null; to: string | null; subcategory: string | null; notBuyer: boolean; correctedAt: string };

const K = schema.vocCorrection;
const G = schema.segment;
const From = aliasedTable(schema.issueCategory, "from_category");
const To = aliasedTable(schema.issueCategory, "to_category");

/** 本商户最近改过类别、二级或标了不是买家问题的纠错，新的在前；只改了产品的不算（提取不判产品） */
export async function getRecentCorrectionsForPrompt(merchantId: string, limit = 10): Promise<VocPromptCorrection[]> {
  const rows = await db()
    .select({ summary: G.issueSummary, from: From.name, to: To.name, subcategory: schema.issueSubcategory.name, notBuyer: K.notBuyer, at: K.correctedAt })
    .from(K)
    .innerJoin(G, eq(G.id, K.segmentId))
    .leftJoin(From, eq(From.id, G.issueCategoryId))
    .leftJoin(To, eq(To.id, K.categoryId))
    .leftJoin(schema.issueSubcategory, eq(schema.issueSubcategory.id, K.subcategoryId))
    .where(and(eq(K.merchantId, merchantId), isNotNull(G.issueSummary), or(isNotNull(K.categoryId), isNotNull(K.subcategoryId), eq(K.notBuyer, true))))
    .orderBy(desc(K.correctedAt), desc(K.id))
    .limit(Math.max(0, Math.min(limit, 50)));
  return rows.flatMap((r) => (!r.summary?.trim() ? [] : [{ summary: r.summary.trim(), from: r.from, to: r.notBuyer ? null : r.to, subcategory: r.notBuyer ? null : r.subcategory, notBuyer: r.notBuyer, correctedAt: r.at.toISOString() }]));
}
