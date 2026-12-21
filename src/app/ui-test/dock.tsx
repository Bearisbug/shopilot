"use client";

/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import { useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Ms } from "./icons";

const GROUPS = ["待认领", "我处理中", "他人处理"] as const;

function DockDivider() {
  return <Separator orientation="vertical" className="bg-white/30 data-[orientation=vertical]:h-3.5 data-[orientation=vertical]:self-center" />;
}

/** 底栏：账号、工作台三个分组、工单、看板；测试站里只切高亮，不跳页 */
export function Dock({ account }: { account: string }) {
  const [group, setGroup] = useState<string>("我处理中");
  return (
    <nav aria-label="主导航" data-hscroll="intended" className="scroll-nav flex h-12 shrink-0 items-center gap-2 overflow-x-auto bg-(--ui-dock) px-1 pr-5 text-white">
      <Avatar className="size-9 after:hidden">
        <AvatarFallback className="bg-(--ui-account) text-sm font-semibold text-white">{account}</AvatarFallback>
      </Avatar>
      <div className="flex h-9 shrink-0 items-center gap-3 rounded-full bg-primary pr-1.5 pl-4">
        <span aria-current="page" className="flex items-center gap-1.5 t-nav font-semibold">
          <Ms name="call_to_action" />
          工作台
        </span>
        <ToggleGroup type="single" value={group} onValueChange={(v) => v && setGroup(v)} spacing={0} aria-label="工作台分组">
          {GROUPS.map((g) => (
            <ToggleGroupItem
              key={g}
              value={g}
              className="h-8 rounded-full! px-2.5 text-sm font-medium text-white/70 data-[state=on]:bg-transparent data-[state=on]:text-white"
            >
              {g}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <DockDivider />
      <Button className="h-9 rounded-full bg-(--ui-dock-raised) px-3 t-nav font-semibold text-white shadow-none">
        <Ms name="assignment_turned_in" />
        工单
      </Button>
      <DockDivider />
      <Button className="h-9 rounded-full bg-(--ui-dock-raised) px-3 t-nav font-semibold text-white shadow-none">
        <Ms name="insert_chart" />
        看板
      </Button>
      <img src="/brand/wordmark-reverse.svg" alt="Shopilot" width={272} height={64} className="ml-auto h-4 w-auto shrink-0" />
    </nav>
  );
}
