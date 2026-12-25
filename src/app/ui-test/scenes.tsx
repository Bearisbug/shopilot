"use client";

import { ActionButton } from "@/components/ds/controls";
import { Ms, type MsName } from "@/components/ds/icons";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { type Scene, setScene } from "./store";

/** 一栏的非正常状态：加载中放占位（和真内容同宽同位），没有数据和加载失败放提示；正常时返回 null */
export function sceneView(scene: Scene, { icon, empty, text, loading }: { icon: MsName; empty: string; text: string; loading: React.ReactNode }) {
  if (scene === "normal") return null;
  if (scene === "loading")
    return (
      <div aria-busy="true" aria-label="加载中">
        {loading}
      </div>
    );
  return (
    <div className="grid h-full place-items-center p-4">
      {scene === "empty" ? (
        <EmptyState bare icon={<Ms name={icon} className="size-6" />} title={empty} text={text} />
      ) : (
        <EmptyState bare icon={<Ms name={icon} className="size-6" />} title="没有加载出来" text="网络或服务出了问题，稍后再试一次。" action={<ActionButton onClick={() => setScene("normal")}>重试</ActionButton>} />
      )}
    </div>
  );
}

export function Bone({ className }: { className?: string }) {
  return <Skeleton className={cn("rounded-md", className)} />;
}
