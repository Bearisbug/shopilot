"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { Me } from "@/contracts/auth";
import { api } from "@/lib/api";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

export function useMe() {
  // 流式下发的子页面可能晚于外壳完成水合。首帧沿用服务端的加载态，不提前读到外壳刚缓存的店铺与权限。
  const hydrated = useSyncExternalStore(subscribe, client, server);
  return useQuery({ queryKey: hydrated ? ["me"] : ["me-hydrating"], enabled: hydrated, queryFn: () => api.get<Me>("/api/v1/me"), staleTime: 30_000 });
}

export function useCan() {
  const { data } = useMe();
  return (perm: string) => Boolean(data?.active.permissions.includes(perm));
}
