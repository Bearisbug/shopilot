"use client";

// 员工的「待我确认」（PAGE-KNOWLEDGE，RULE-KB-010）：交给自己确认的学习任务，每条写已等几个工作日；下面列自己确认过、转走、超时转走的
import { GraduationCapIcon, HistoryIcon } from "lucide-react";
import type { Me } from "@/contracts/auth";
import { KB_CONFIRM_TIMEOUT_BUSINESS_DAYS, KB_SAMPLE_PERCENT } from "@/contracts/kb-policy";
import { EmptyState, HintIcon, Panel } from "@/components/shell/page";
import { TaskList } from "./learning-tab";

export function ConfirmTab({ me }: { me: Me }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="kb-learning-title">
        <div className="min-w-0">
          <div className="flex min-h-8 items-center gap-1.5">
            <h2 id="kb-learning-title" tabIndex={-1} className="type-section-title focus-visible:outline-none">
              待我确认
            </h2>
            <HintIcon label="待我确认说明">
              看一遍、需要时改，复测通过后确认发布，组长按 {KB_SAMPLE_PERCENT}% 抽查。拿不准就交给组长；超过 {KB_CONFIRM_TIMEOUT_BUSINESS_DAYS} 个工作日没确认会自动转给组长。
            </HintIcon>
          </div>
          <p className="max-w-prose text-xs text-muted-foreground">AI 从你处理过的会话里学出的新经验卡，先交给你确认</p>
        </div>
        <TaskList me={me} qs="lane=agents" empty={<EmptyState icon={GraduationCapIcon} title="没有等你确认的学习任务" description="你在工作台会话里点「提交学习」、或 Agent 从你处理过的会话里学出新卡时，会出现在这里。" />} />
      </Panel>
      <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="kb-learning-history">
        <h2 id="kb-learning-history" className="type-section-title">
          你处理过、转走的
        </h2>
        <TaskList
          me={me}
          qs=""
          keep={(t) => !(t.status === "pending_review" && t.assignee?.id === me.active.membershipId)}
          empty={<EmptyState size="row" icon={HistoryIcon} title="还没有处理过的学习任务" />}
        />
      </Panel>
    </div>
  );
}
