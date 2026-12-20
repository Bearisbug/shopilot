"use client";

// 产品页、售后页里靠 AI 抽取的几块共用的数据（API-VOC-020）：同一组筛选只取一次，两个页签共用。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { VocQuery } from "@/contracts/voc";
import type { VocFacets, VocSubBreakdown } from "@/contracts/voc-facets";
import { api } from "@/lib/api";
import type { ProductInsightFigures } from "./product-tab";
import { overviewQs } from "./voc-lib";

export function useVocFacets(query: VocQuery, enabled = true) {
  const qs = overviewQs(query);
  return useQuery({ queryKey: ["voc", "facets", qs], queryFn: () => api.get<VocFacets>(`/api/v1/voc/facets?${qs}`), placeholderData: keepPreviousData, enabled });
}

/**
 * 一格（产品 × 问题类别）的二级拆分（API-VOC-023）：突增详情与格子抽屉用。productId 是这一格的产品（未识别产品传 VOC_NO_PRODUCT，整列传 undefined）；
 * dates 给了只看这几天（突增那周），否则按页面的时段
 */
export function useCellSubs(query: VocQuery, cell: { categoryId: string; productId: string | undefined; dates?: { from: string; to: string } }) {
  const s = new URLSearchParams(overviewQs({ ...query, productId: cell.productId, ...(cell.dates ?? {}) }));
  s.set("categoryId", cell.categoryId);
  const qs = s.toString();
  return useQuery({ queryKey: ["voc", "subcategories", qs], queryFn: () => api.get<VocSubBreakdown>(`/api/v1/voc/subcategories?${qs}`) });
}

/** 主要集中的二级：段数最多的 n 个设了的二级（不列「未细分」） */
export const topSubs = (b: VocSubBreakdown | undefined, n = 3) => (b?.rows ?? []).filter((r) => r.subcategoryId !== null && r.now > 0).slice(0, n);

/** 产品页后三张统计卡的数字；还没取到时为 undefined，卡上显示「—」 */
export function productInsights(f: VocFacets | undefined): ProductInsightFigures | undefined {
  if (!f) return undefined;
  return {
    needs: { items: f.needs.length, segments: f.needSegments, rising: f.needs.filter((n) => n.rising).length },
    features: { mentions: f.featureMentions },
    competitors: { segments: f.competitorSegments, brands: f.competitors.length },
  };
}

/** 平均每周的段数：整数照写，否则留一位小数 */
export const perWeek = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** 本期、前一段的简称：一周写「这周 / 上周」，几周写「近 N 周 / 前 N 周」，自选日期写「本期 / 上期」 */
export function periodWords(weeks: number): { now: string; prev: string } {
  if (weeks === 1) return { now: "这周", prev: "上周" };
  if (Number.isInteger(weeks)) return { now: `近 ${weeks} 周`, prev: `前 ${weeks} 周` };
  return { now: "本期", prev: "上期" };
}
