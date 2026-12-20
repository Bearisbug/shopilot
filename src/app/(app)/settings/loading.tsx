"use client";

import { LoadingRows, RequirePerm, SkeletonReveal } from "@/components/shell/page";
import { SettingsFrame } from "./settings-frame";

// 分组页的脚本和载荷还没到时显示：挂的是各分组页同一个 SettingsFrame，页头和分组导航留在原位，只有内容区是占位行（TC-SET-020）
export default function SettingsLoading() {
  return (
    <RequirePerm perm="settings.manage">
      {(me) => (
        <SkeletonReveal>
          <SettingsFrame me={me}>
            <span className="sr-only">正在打开页面</span>
            <LoadingRows />
          </SettingsFrame>
        </SkeletonReveal>
      )}
    </RequirePerm>
  );
}
