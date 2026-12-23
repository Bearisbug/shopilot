"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRingIcon, CheckIcon, ShieldCheckIcon, UserRoundIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { NotificationRuleRow, NotificationRules } from "@/contracts/settings";
import { PageActions } from "@/components/shell/app-shell";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card-clean";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorText } from "@/lib/api";
import { SettingsCard, SettingsFrame, settingsReads } from "../settings-frame";
import { FeishuSection } from "./feishu-section";

const EVENT_TEXT: Record<NotificationRuleRow["event"], { label: string; desc: string }> = {
  unclaimed_timeout: { label: "待认领超过提醒时长", desc: "提醒负责该店、能改派会话的人；时长在接待设置的工作时间页改" },
  handoff: { label: "买家要求人工 / AI 转人工", desc: "附会话链接与转人工原因" },
  auth_expiring: { label: "店铺授权即将到期", desc: "到期前 30 天、7 天各提醒一次" },
  shop_disconnected: { label: "店铺被取消授权或断开", desc: "店主在平台上取消授权，或授权刷新失败" },
  platform_metric_low: { label: "平台客服指标不达标", desc: "按平台口径的店铺客服指标低于平台要求时" },
  shop_scope_unassigned: { label: "新接的店还没分配负责人", desc: "某个国家和平台第一次接店时提醒管理员分配成员和主负责人" },
  ticket_due_soon: { label: "工单即将到期", desc: "到达工单类型设定的提醒阈值时通知负责人" },
  ticket_overdue: { label: "工单已超时", desc: "通知负责人和能管该店全部工单的人" },
  ticket_assigned: { label: "工单指派或改派给我", desc: "通知新的负责人" },
  usage_threshold: { label: "出稿用量跨过提醒阈值", desc: "阈值与接收人在用量与套餐里设置" },
  agent_autoapply_paused: { label: "Agent 自动改卡暂停", desc: "AI 质量周指标连续两周回落时，Agent 改卡改为先审；管理员在知识库「经验卡」页签恢复" },
  voc_spike: { label: "买家之声确认突增", desc: "每周一判定上一周，一条突增一条通知，发给范围内有这条突增、能看买家之声的成员" },
  voc_monthly: { label: "买家之声月报已出", desc: "每月 1 日出上个月的月报，通知能看买家之声的成员，打开后可分享给产品、市场团队" },
  voc_item: { label: "买家之声事项有变化", desc: "事项转给你、解决后回看出了结论、解决后又升了时通知" },
  voc_item_stale: { label: "买家之声事项没人认领", desc: "确认突增的事项 3 天没人认领时提醒管理员一次" },
  quality_rule_hit: { label: "质检：平台规则命中", desc: "客服发出的通知本人和该店能复核质检的人，AI 发出的通知管理员，没人回复的通知该店能复核质检的人" },
  quality_result: { label: "质检：复核结果要我看", desc: "组长复核确认答错且归到本人，或原样发出的 AI 草稿答错时提示客服；客服对命中提出异议时提醒该店能复核质检的人" },
  quality_ai_issue: { label: "质检：AI 回答记进问题清单", desc: "复核确认 AI 没按知识回答时通知管理员" },
  knowledge_review: { label: "知识库确认与审核", desc: "AI 学出的新卡交给你确认、你确认发布的卡被组长撤回、你补的语言版本被退回" },
};

/** 规则按对象分组显示，组内保持接口给的顺序；不在表里的事件排在最后的「其他」 */
const EVENT_GROUPS: Array<{ label: string; events: Array<NotificationRuleRow["event"]> }> = [
  { label: "会话", events: ["unclaimed_timeout", "handoff"] },
  { label: "店铺", events: ["auth_expiring", "shop_disconnected", "platform_metric_low", "shop_scope_unassigned"] },
  { label: "工单", events: ["ticket_due_soon", "ticket_overdue", "ticket_assigned"] },
  { label: "AI 与用量", events: ["usage_threshold", "agent_autoapply_paused"] },
  { label: "质检与知识库", events: ["quality_rule_hit", "quality_result", "quality_ai_issue", "knowledge_review"] },
  { label: "买家之声", events: ["voc_spike", "voc_monthly", "voc_item", "voc_item_stale"] },
];

function groupRules(rows: NotificationRuleRow[]) {
  const known = new Set(EVENT_GROUPS.flatMap((g) => g.events));
  const groups = EVENT_GROUPS.map((g) => ({ label: g.label, rows: rows.filter((r) => g.events.includes(r.event)) }));
  groups.push({ label: "其他", rows: rows.filter((r) => !known.has(r.event)) });
  return groups.filter((g) => g.rows.length > 0);
}

export function NotifyClient({ me }: { me: Me }) {
  const rules = useQuery(settingsReads.notificationRules.query);
  const facts = rules.data
    ? `通知规则 ${rules.data.rules.length} 条 · 站内开 ${rules.data.rules.filter((r) => r.inApp).length} 条 · 邮件开 ${rules.data.rules.filter((r) => r.email).length} 条`
    : undefined;
  return (
    <SettingsFrame me={me} facts={facts}>
      {rules.isError ? (
        <SettingsCard>
          <CardContent className="text-sm">
            <ErrorState error={rules.error} onRetry={() => rules.refetch()} />
          </CardContent>
        </SettingsCard>
      ) : !rules.data ? (
        <SettingsCard>
          <LoadingRows rows={9} />
        </SettingsCard>
      ) : (
        <RulesEditor key={JSON.stringify(rules.data.rules)} saved={rules.data.rules} />
      )}
      <FeishuSection tz={me.active.timezone} />
      <SettingsCard
        icon={UserRoundIcon}
        title="我的通知"
        description="浏览器桌面通知与提示音只对你自己生效，在账号安全页设置"
        wideAction={
          <Button asChild variant="outline" size="sm">
            <Link href="/account/security">
              <ShieldCheckIcon />
              去账号安全
            </Link>
          </Button>
        }
      />
    </SettingsFrame>
  );
}

// 数据刷新后按新的已保存值重建（key），编辑中的状态只在这里
function RulesEditor({ saved }: { saved: NotificationRuleRow[] }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState(saved);
  const dirty = rows.some((r, i) => r.inApp !== saved[i].inApp || r.email !== saved[i].email);
  const save = useMutation({
    mutationFn: () => api.put<NotificationRules>("/api/v1/notification-rules", { rules: rows }),
    onSuccess: (next) => {
      qc.setQueryData(["notification-rules"], next);
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
      toast.success("通知规则已保存，之后发生的事件按新规则投递");
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const set = (event: string, key: "inApp" | "email", value: boolean) => setRows((prev) => prev.map((r) => (r.event === event ? { ...r, [key]: value } : r)));

  return (
    <SettingsCard icon={BellRingIcon} title="通知规则" description="站内通知进右上角铃铛；邮件写入发件箱" hint="同一事件 10 分钟内不重复提醒同一个人">
      <PageActions>
        <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? <Spinner /> : <CheckIcon />}
          保存
        </Button>
      </PageActions>
      <CardContent className="text-sm">
        {/* 两列开关各占等宽的一列，表头是小号的列名，和开关上下对齐 */}
        <Table stickyHead>
          <TableHeader>
            <TableRow>
              <TableHead className="h-9 pl-0 text-xs font-medium">事件</TableHead>
              <TableHead className="h-9 w-16 text-center text-xs font-medium sm:w-20">站内</TableHead>
              <TableHead className="h-9 w-16 pr-0 text-center text-xs font-medium sm:w-20">邮件</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groupRules(rows).map((g) => (
              <Fragment key={g.label}>
                {/* 组标题行：同组的规则靠这一行和组间留白聚在一起 */}
                <TableRow className="border-b-0">
                  <TableHead scope="colgroup" colSpan={3} className="h-auto pt-group pb-1 pl-0 type-note font-medium">
                    {g.label}
                  </TableHead>
                </TableRow>
                {g.rows.map((r) => {
                  const text = EVENT_TEXT[r.event] ?? { label: `未知（${r.event}）`, desc: "" };
                  return (
                    <TableRow key={r.event}>
                      <TableCell className="py-3 pl-0 whitespace-normal">
                        <p className="font-medium">{text.label}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-pretty text-muted-foreground">{text.desc}</p>
                      </TableCell>
                      <TableCell className="text-center">
                        <Switch checked={r.inApp} onCheckedChange={(v) => set(r.event, "inApp", v)} aria-label={`${text.label} · 站内`} />
                      </TableCell>
                      <TableCell className="pr-0 text-center">
                        <Switch checked={r.email} onCheckedChange={(v) => set(r.event, "email", v)} aria-label={`${text.label} · 邮件`} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </SettingsCard>
  );
}
