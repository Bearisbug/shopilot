"use client";

// 买家之声各页的取数（API-VOC-001、020、026–045）：页面只通过这里的 hook 读写，地址和查询键集中在这一个文件。
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import type { VocOverview, VocQuery, VocSegmentDetail, VocSegmentList } from "@/contracts/voc";
import type { VocAskAnswer, VocAskHistory, VocAskIntent, VocBrief } from "@/contracts/voc-ai";
import type { MemberOption } from "@/contracts/team";
import type { VocFacets } from "@/contracts/voc-facets";
import type { VocDiagnosis, VocPage, VocPageData, VocSayText, VocSceneSay, VocWeekPages } from "@/contracts/voc-pages";
import type { VocAnnotation, VocIssueDetail, VocIssueDim, VocIssueList, VocItemDetail, VocItemEvent, VocItemList, VocItemStatus, VocTeamContact, vocAnnotationBody, vocItemPatch, vocTeamContactsBody } from "@/contracts/voc-v2";
import { vocApi } from "./voc-api";
import { overviewQs, segmentsQs, type Evidence } from "./voc-lib";

const BASE = "/api/v1/voc";

/** 概览：名称清单、页头的会话数与生成时间；insights 要场景与售前洞察时带上 */
export function useOverview(query: VocQuery, opts: { insights?: boolean; enabled?: boolean } = {}) {
  const qs = overviewQs(query, opts.insights);
  return useQuery({ queryKey: ["voc", "overview", qs], queryFn: () => vocApi.get<VocOverview>(`${BASE}?${qs}`), placeholderData: keepPreviousData, enabled: opts.enabled ?? true });
}

/** 问题表的行（API-VOC-026） */
export function useIssues(query: VocQuery, dim: VocIssueDim, enabled = true) {
  const qs = `${overviewQs(query)}&dim=${dim}`;
  return useQuery({ queryKey: ["voc", "issues", qs], queryFn: () => vocApi.get<VocIssueList>(`${BASE}/issues?${qs}`), placeholderData: keepPreviousData, enabled });
}

/** 详情抽屉：一个键的全部内容（API-VOC-027） */
export function useIssueDetail(query: VocQuery, key: string | null) {
  const qs = `${overviewQs(query)}&key=${encodeURIComponent(key ?? "")}`;
  return useQuery({ queryKey: ["voc", "issue-detail", qs], queryFn: () => vocApi.get<VocIssueDetail>(`${BASE}/issues/detail?${qs}`), enabled: key !== null });
}

/** 功能口碑、买家想要的、竞品、诉求（API-VOC-020） */
export function useFacets(query: VocQuery, enabled = true) {
  const qs = overviewQs(query);
  return useQuery({ queryKey: ["voc", "facets", qs], queryFn: () => vocApi.get<VocFacets>(`${BASE}/facets?${qs}`), placeholderData: keepPreviousData, enabled });
}

/** 市场、产品、售后的一整页（API-VOC-040） */
export function usePageData<P extends VocPage>(page: P, query: VocQuery) {
  const qs = overviewQs(query);
  return useQuery({ queryKey: ["voc", "page", page, qs], queryFn: () => vocApi.get<Extract<VocPageData, { page: P }>>(`${BASE}/pages/${page}?${qs}`), placeholderData: keepPreviousData });
}

/** 一个问题是怎么来的（API-VOC-041） */
export function useDiagnosis(query: VocQuery, key: string) {
  const qs = `${overviewQs(query)}&key=${encodeURIComponent(key)}`;
  return useQuery({ queryKey: ["voc", "diagnosis", qs], queryFn: () => vocApi.get<VocDiagnosis>(`${BASE}/pages/diagnosis?${qs}`), placeholderData: keepPreviousData });
}

/** 本周页的三张卡（API-VOC-042）：和周简报同一周、同一组筛选 */
export function useWeekPages(week: string, query: VocQuery) {
  const s = new URLSearchParams({ week });
  if (query.market) s.set("market", query.market);
  if (query.shopId) s.set("shopId", query.shopId);
  if (query.productIds?.length) s.set("productIds", query.productIds.join(","));
  if (query.categoryId) s.set("categoryId", query.categoryId);
  const qs = s.toString();
  return useQuery({ queryKey: ["voc", "week-pages", qs], queryFn: () => vocApi.get<VocWeekPages>(`${BASE}/pages/week?${qs}`), placeholderData: keepPreviousData });
}

/** 场景的说法：起草、改、确认（API-VOC-043 至 045） */
export function useSay(scene: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { do: "draft" } | { do: "edit"; text: VocSayText } | { do: "confirm"; updatedAt: string }) => {
      const url = `${BASE}/says/${scene}`;
      return a.do === "draft" ? vocApi.post<VocSceneSay>(`${url}/draft`) : a.do === "edit" ? vocApi.put<VocSceneSay>(url, a.text) : vocApi.post<VocSceneSay>(`${url}/confirm`, { updatedAt: a.updatedAt });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["voc", "page", "market"] }),
  });
}

/** 周简报（API-VOC-036）；AI 版还在生成时每 3 秒再取一次，最多等 30 秒 */
export function useBrief(week: string, query: VocQuery, enabled = true) {
  const s = new URLSearchParams({ week });
  if (query.team) s.set("team", query.team);
  if (query.market) s.set("market", query.market);
  if (query.shopId) s.set("shopId", query.shopId);
  if (query.productIds?.length) s.set("productIds", query.productIds.join(","));
  if (query.categoryId) s.set("categoryId", query.categoryId);
  const qs = s.toString();
  return useQuery({
    queryKey: ["voc", "brief", qs],
    queryFn: () => vocApi.get<VocBrief>(`${BASE}/brief?${qs}`),
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: (q) => (q.state.data?.generating && q.state.dataUpdateCount < 10 ? 3000 : false),
  });
}

export function useRegenerateBrief() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (week: string) => vocApi.post<{ generating: boolean; regenerateLeft: number }>(`${BASE}/brief/regenerate`, { week }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["voc", "brief"] }),
  });
}

export type ItemFilter = { status?: VocItemStatus[]; team?: string; assignee?: string };
/** 事项清单与各状态的件数（API-VOC-029） */
export function useItems(filter: ItemFilter = {}, enabled = true) {
  const s = new URLSearchParams();
  if (filter.status?.length) s.set("status", filter.status.join(","));
  if (filter.team) s.set("team", filter.team);
  if (filter.assignee) s.set("assignee", filter.assignee);
  const qs = s.toString();
  return useQuery({ queryKey: ["voc", "items", qs], queryFn: () => vocApi.get<VocItemList>(`${BASE}/items${qs ? `?${qs}` : ""}`), placeholderData: keepPreviousData, enabled });
}

export function useItem(id: string | null) {
  return useQuery({ queryKey: ["voc", "item", id], queryFn: () => vocApi.get<VocItemDetail>(`${BASE}/items/${id}`), enabled: id !== null });
}

/** 事项改了以后：清单、详情、周简报里的三件事、问题行上的状态、侧栏角标都要跟着变 */
function useItemsChanged() {
  const qc = useQueryClient();
  return (item?: VocItemDetail) => {
    if (item) qc.setQueryData(["voc", "item", item.id], item);
    for (const key of ["items", "item", "brief", "issues", "issue-detail", "page", "week-pages"]) void qc.invalidateQueries({ queryKey: ["voc", key] });
    void qc.invalidateQueries({ queryKey: ["nav-summary"] });
  };
}

/** 认领、转交、改团队、标已解决、不处理、重新打开（API-VOC-032） */
export function useItemAction() {
  const changed = useItemsChanged();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & z.input<typeof vocItemPatch>) => vocApi.patch<VocItemDetail>(`${BASE}/items/${id}`, body),
    onSuccess: (item) => changed(item),
  });
}

/** 能接手事项的人：本商户的组长和管理员（API-TEAM-012 的成员选项里去掉员工） */
export function useAssignees(enabled = true) {
  return useQuery({
    queryKey: ["voc", "assignees"],
    queryFn: async () => (await vocApi.get<{ items: MemberOption[] }>("/api/v1/members/options")).items.filter((m) => m.role !== "agent"),
    enabled,
    staleTime: 60_000,
  });
}

/** 加入跟进（API-VOC-030）：同一个键已有未关闭的事项时返回那一件 */
export function useCreateItem() {
  const changed = useItemsChanged();
  return useMutation({ mutationFn: (body: { key: string; note?: string }) => vocApi.post<VocItemDetail>(`${BASE}/items`, body), onSuccess: (item) => changed(item) });
}

export function useItemNote() {
  const changed = useItemsChanged();
  return useMutation({ mutationFn: ({ id, text }: { id: string; text: string }) => vocApi.post<VocItemEvent>(`${BASE}/items/${id}/notes`, { text }), onSuccess: () => changed() });
}

/** 原话列表（API-VOC-001 原文查询）：带对账数 counted、duplicates、moved */
export function useSegments(query: VocQuery, e: Evidence | null) {
  const qs = e ? segmentsQs(query, e) : "";
  return useInfiniteQuery({
    queryKey: ["voc", "segments", qs],
    queryFn: ({ pageParam }) => vocApi.get<VocSegmentList>(`${BASE}/segments?${qs}${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: e !== null,
  });
}

export function useSegment(id: string) {
  return useQuery({ queryKey: ["voc", "segment", id], queryFn: () => vocApi.get<VocSegmentDetail>(`${BASE}/segments/${id}`) });
}

/** 提问（API-VOC-038、039） */
export function useAskHistory(enabled = true) {
  return useQuery({ queryKey: ["voc", "ask-history"], queryFn: () => vocApi.get<VocAskHistory>(`${BASE}/ask/history`), enabled, staleTime: 30_000 });
}
export function useAskAnswer(id: string | null) {
  return useQuery({ queryKey: ["voc", "ask", id], queryFn: () => vocApi.get<VocAskAnswer>(`${BASE}/ask/${id}`), enabled: id !== null, staleTime: Infinity });
}
export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { question: string; context: Partial<VocQuery> }) => vocApi.post<VocAskAnswer>(`${BASE}/ask`, body),
    onSuccess: (a) => {
      qc.setQueryData(["voc", "ask", a.id], a);
      void qc.invalidateQueries({ queryKey: ["voc", "ask-history"] });
    },
  });
}
/** 改了「我是这样理解的」标签后重算，不调模型 */
export function useAskRerun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, intent }: { id: string; intent: VocAskIntent }) => vocApi.post<VocAskAnswer>(`${BASE}/ask/${id}/rerun`, { intent }),
    onSuccess: (a) => qc.setQueryData(["voc", "ask", a.id], a),
  });
}
export function useAskFeedback() {
  return useMutation({ mutationFn: ({ id, feedback }: { id: string; feedback: "up" | "down" }) => vocApi.post<void>(`${BASE}/ask/${id}/feedback`, { feedback }) });
}

/** 团队对接人（API-VOC-034） */
export function useTeamContacts(enabled = true) {
  return useQuery({ queryKey: ["voc", "team-contacts"], queryFn: () => vocApi.get<{ items: VocTeamContact[] }>(`${BASE}/team-contacts`), enabled });
}
export function useSaveTeamContacts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof vocTeamContactsBody>) => vocApi.put<{ items: VocTeamContact[] }>(`${BASE}/team-contacts`, body),
    onSuccess: (data) => qc.setQueryData(["voc", "team-contacts"], data),
  });
}

/** 趋势图标注（API-VOC-035） */
export function useAddAnnotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof vocAnnotationBody>) => vocApi.post<VocAnnotation>(`${BASE}/annotations`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["voc", "issue-detail"] }),
  });
}
export function useRemoveAnnotation() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => vocApi.delete<void>(`${BASE}/annotations/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["voc", "issue-detail"] }) });
}
