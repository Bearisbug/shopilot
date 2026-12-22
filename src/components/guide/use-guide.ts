"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import type { GuideBody, GuideState } from "@/contracts/guide";
import { useMe } from "@/hooks/use-me";
import { api, errorText } from "@/lib/api";
import type { Role } from "@/lib/permissions";

/** 每个角色一份：角色被改后按新角色重取，不先显示旧清单 */
const guideKey = (role: Role | undefined) => ["guide", role] as const;

/** 三种角色都有新手指南；待删除的商户不显示 */
export function useGuideEligible() {
  const me = useMe().data;
  return me?.active.merchantStatus === "active";
}

/**
 * 指南状态（API-GUIDE-001）。各项是不是做完了由服务端按真实数据判定，这里只负责及时重取：
 * 页面上任何一次提交成功（认领、发送、提交学习、我知道了……）后重取；还有没做完的项时每 15 秒取一次，兜住不走 mutation 的记录（快捷回复使用）
 */
export function useGuide() {
  const eligible = useGuideEligible();
  const role = useMe().data?.active.role;
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: guideKey(role),
    queryFn: () => api.get<GuideState>("/api/v1/me/guide"),
    enabled: eligible,
    refetchInterval: (query) => {
      const d = query.state.data;
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      return !d || d.view === "closed" || hidden || d.tasks.every((t) => t.status !== "todo") ? false : 15_000;
    },
  });
  const watching = eligible && q.data !== undefined && q.data.view !== "closed";
  useEffect(() => {
    if (!watching) return;
    let timer = 0;
    const unsubscribe = qc.getMutationCache().subscribe((e) => {
      if (e.type !== "updated" || e.mutation.state.status !== "success" || e.mutation.options.mutationKey?.[0] === "guide") return;
      clearTimeout(timer);
      timer = window.setTimeout(() => qc.invalidateQueries({ queryKey: ["guide"] }), 400);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [qc, watching]);
  return q;
}

/** API-GUIDE-002：改显示状态先改本地，失败时回滚并提示 */
export function useUpdateGuide() {
  const qc = useQueryClient();
  const key = guideKey(useMe().data?.active.role);
  return useMutation({
    mutationKey: ["guide"],
    mutationFn: (body: GuideBody) => api.patch<GuideState>("/api/v1/me/guide", body),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<GuideState>(key);
      if (prev) {
        const next =
          "view" in body
            ? { ...prev, view: body.view }
            : "skip" in body
              ? { ...prev, tasks: prev.tasks.map((t) => (t.id === body.skip && t.status === "todo" ? { ...t, status: "skipped" as const } : t)) }
              : prev;
        qc.setQueryData(key, next);
      }
      return { key, prev };
    },
    onError: (e, _body, c) => {
      if (c?.prev) qc.setQueryData(c.key, c.prev);
      toast.error("新手指南没有更新", { description: errorText(e) });
    },
    onSuccess: (data) => qc.setQueryData(guideKey(data.role), data),
  });
}

/** 从帮助、账号菜单重新打开新手指南：完成或关掉过的也能再打开 */
export function useOpenGuide() {
  const update = useUpdateGuide();
  return () => update.mutate({ view: "open" });
}
