"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, LockIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ASSIGNEES,
  ASSIGNEE_LABEL,
  AUTO_CLOSE_DAYS,
  DUE_OPTIONS,
  MANUAL_ONLY_TYPES,
  REMIND_KIND,
  REMIND_OPTIONS,
  TICKET_TYPE_LABEL,
  dueKey,
  dueLabel,
  remindLabel,
  type Assignee,
  type MerchantDue,
  type Remind,
  type TicketTypeKey,
  type TicketTypeRow,
  type TicketTypesResponse,
} from "@/contracts/reception";
import { PageActions } from "@/components/shell/app-shell";
import { ErrorState, LoadingRows, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ReceptionFrame, UnsavedMark } from "../reception-frame";

const DUE_NOTE: Partial<Record<TicketTypeKey, string>> = {
  cancel_request: "仅 Shopee，且不晚于最晚发货",
  logistics: "平台没有截止时间时",
  stock: "没有关联订单时",
  handover: "下个工作时段开始后",
};
const PLATFORM_DUE_REASON = "平台给了截止时间，以平台为准；只能改提醒阈值";
/**
 * 表头与每一行共用同一组列。lg 起五列；以下每类一块，类型说明占整行，四项设置按宽度排：
 * 360px 以下一列（两列时「截止前 12 小时」放不下），360px 起两列，md 起四项一行。
 */
const ROW_GRID = "grid grid-cols-1 gap-x-4 min-[360px]:grid-cols-2 md:grid-cols-4 lg:grid-cols-[minmax(0,1fr)_10rem_10rem_9rem_5rem]";
/** 每格第一行与下拉同高，开关、「以平台为准」「仅手动」和类型名都在这一行里垂直居中 */
const CONTROL_LINE = "flex min-h-8 items-center pointer-coarse:min-h-11";
const ROW_SELECT = "w-full pointer-coarse:min-h-11";
const CELL_NOTE = "mt-1 text-xs leading-snug text-pretty text-muted-foreground";

/** 窄屏时给每个设置项一个小标题；宽屏由表头说明，隐藏 */
function CellLabel({ children }: { children: React.ReactNode }) {
  return <span className="mb-1 block text-xs font-medium lg:hidden">{children}</span>;
}

export function TicketsConfigClient() {
  const data = useQuery({ queryKey: ["ticket-types"], queryFn: () => api.get<TicketTypesResponse>("/api/v1/reception/ticket-types") });
  if (data.isError)
    return (
      <ReceptionFrame>
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      </ReceptionFrame>
    );
  if (!data.data)
    return (
      <ReceptionFrame>
        <LoadingRows />
      </ReceptionFrame>
    );
  return <TicketTypesEditor config={data.data} />;
}

type RowDraft = Partial<Pick<TicketTypeRow, "autoCreate" | "merchantDue" | "defaultAssignee" | "remind">>;

function TicketTypesEditor({ config }: { config: TicketTypesResponse }) {
  const qc = useQueryClient();
  // 只记改动；保存成功后清空，显示回落到服务端数据
  const [draft, setDraft] = useState<Partial<Record<TicketTypeKey, RowDraft>>>({});
  const [autoClose, setAutoClose] = useState<number | null | undefined>(undefined);
  const row = (r: TicketTypeRow): TicketTypeRow => ({ ...r, ...draft[r.type] });
  const changedTypes = config.types.filter((r) => {
    const d = draft[r.type];
    return d && (Object.keys(d) as Array<keyof RowDraft>).some((k) => JSON.stringify(d[k]) !== JSON.stringify(r[k]));
  });
  const autoCloseValue = autoClose === undefined ? config.autoCloseDays : autoClose;
  const dirty = changedTypes.length > 0 || autoCloseValue !== config.autoCloseDays;

  const patch = (type: TicketTypeKey, p: RowDraft) => setDraft((d) => ({ ...d, [type]: { ...d[type], ...p } }));

  const save = useMutation({
    mutationFn: () => {
      const body = { types: changedTypes.map((r) => ({ type: r.type, ...draft[r.type] })), autoCloseDays: autoCloseValue };
      return api.put("/api/v1/reception/ticket-types", body);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["ticket-types"] });
      setDraft({});
      setAutoClose(undefined);
      toast.success("已保存，只影响之后新建的工单");
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const autoCount = config.types.filter((r) => r.autoCreate && !MANUAL_ONLY_TYPES.includes(r.type)).length;

  return (
    <ReceptionFrame facts={`${config.types.length} 类工单 · ${autoCount} 类自动建单 · 平台给了截止时间的以平台为准`} dirty={dirty}>
      <PageActions>
        <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
          {save.isPending ? <Spinner /> : <CheckIcon />}
          保存
        </Button>
      </PageActions>

      <Panel>
        <PanelHeader title="工单类型" description="平台给了截止时间的以平台为准，只能改提醒；没有平台时限的类型用商户时限" />
        <div role="table" aria-label="工单类型设置">
          <div role="rowgroup" className="hidden lg:block">
            <div role="row" className={cn(ROW_GRID, "border-b border-border py-2 text-sm font-medium text-muted-foreground")}>
              <span role="columnheader">类型 · 触发 · 时限来源</span>
              <span role="columnheader">商户时限</span>
              <span role="columnheader">默认负责人</span>
              <span role="columnheader">提醒</span>
              <span role="columnheader">自动建单</span>
            </div>
          </div>
          <ul role="rowgroup">
            {config.types.map((saved) => {
              const r = row(saved);
              const label = TICKET_TYPE_LABEL[r.type];
              const dueOptions = DUE_OPTIONS[r.type];
              const kind = REMIND_KIND[r.type];
              const changed = changedTypes.includes(saved);
              return (
                <li key={r.type} role="row" className={cn(ROW_GRID, "gap-y-3 border-b border-border py-4 last:border-0 lg:items-start")}>
                  <div role="cell" className="col-span-full min-w-0 lg:col-span-1">
                    <p className={cn(CONTROL_LINE, "flex-wrap gap-x-2 font-medium")}>
                      {label}
                      <UnsavedMark show={changed} />
                    </p>
                    {/* 小标题一列、内容一列；sm 以下小标题排进行内，把宽度留给内容。平台字段名这类长串可在任意处断行 */}
                    <dl className="mt-0.5 flex flex-col gap-1 text-xs leading-relaxed">
                      {[
                        ["触发", r.trigger],
                        ["时限来源", r.dueSourceLabel],
                      ].map(([term, text]) => (
                        <div key={term} className="text-pretty [overflow-wrap:anywhere] sm:grid sm:grid-cols-[3.5rem_minmax(0,1fr)] sm:gap-x-2">
                          <dt className="me-1.5 inline text-muted-foreground sm:me-0">{term}</dt>
                          <dd className="inline">{text}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div role="cell" className="min-w-0">
                    <CellLabel>商户时限</CellLabel>
                    {dueOptions === null ? (
                      <div className={CONTROL_LINE}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span tabIndex={0} className="focus-ring inline-flex items-center gap-1.5 rounded-sm text-sm">
                              <LockIcon className="size-3.5 text-muted-foreground" />
                              以平台为准
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{PLATFORM_DUE_REASON}</TooltipContent>
                        </Tooltip>
                      </div>
                    ) : (
                      <>
                        <Select value={r.merchantDue ? dueKey(r.merchantDue) : undefined} onValueChange={(v) => patch(r.type, { merchantDue: dueOptions.find((o) => dueKey(o) === v) as MerchantDue })}>
                          <SelectTrigger size="sm" className={ROW_SELECT} aria-label={`${label}的商户时限`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {dueOptions.map((o) => (
                              <SelectItem key={dueKey(o)} value={dueKey(o)}>
                                {dueLabel(o)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {DUE_NOTE[r.type] && <p className={CELL_NOTE}>{DUE_NOTE[r.type]}</p>}
                      </>
                    )}
                  </div>
                  <div role="cell" className="min-w-0">
                    <CellLabel>默认负责人</CellLabel>
                    <Select value={r.defaultAssignee} onValueChange={(v) => patch(r.type, { defaultAssignee: v as Assignee })}>
                      <SelectTrigger size="sm" className={ROW_SELECT} aria-label={`${label}的默认负责人`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ASSIGNEES.map((a) => (
                          <SelectItem key={a} value={a}>
                            {ASSIGNEE_LABEL[a]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {r.defaultAssignee === "claimer" && <p className={CELL_NOTE}>没有会话时为店铺组长</p>}
                  </div>
                  <div role="cell" className="min-w-0">
                    <CellLabel>提醒</CellLabel>
                    <Select value={String(r.remind[kind] ?? "")} onValueChange={(v) => patch(r.type, { remind: { [kind]: Number(v) } as Remind })}>
                      <SelectTrigger size="sm" className={ROW_SELECT} aria-label={`${label}的提醒阈值`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {REMIND_OPTIONS[kind].map((v) => (
                          <SelectItem key={v} value={String(v)}>
                            {remindLabel({ [kind]: v })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div role="cell" className="min-w-0">
                    <CellLabel>自动建单</CellLabel>
                    <div className={CONTROL_LINE}>
                      {MANUAL_ONLY_TYPES.includes(r.type) ? (
                        <span className="text-sm">仅手动</span>
                      ) : (
                        <Switch checked={r.autoCreate} onCheckedChange={(on) => patch(r.type, { autoCreate: on })} aria-label={`${label} 自动建单`} />
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="全局设置" description="对所有工单类型生效" />
        {/* 两项都是「名称、取值、说明」三行，并排时逐行对齐；编号前缀只读，取值画成凹下的一格，和下拉同高 */}
        <div className="grid grid-cols-1 items-start gap-x-10 gap-y-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <Field>
            <FieldLabel htmlFor="rcp-autoclose">已解决后自动关闭</FieldLabel>
            <Select value={autoCloseValue === null ? "never" : String(autoCloseValue)} onValueChange={(v) => setAutoClose(v === "never" ? null : Number(v))}>
              <SelectTrigger id="rcp-autoclose" className="w-full max-w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AUTO_CLOSE_DAYS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d} 天后
                  </SelectItem>
                ))}
                <SelectItem value="never">不自动关闭</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription className="text-pretty">已解决的工单过了这个天数自动变为已关闭</FieldDescription>
          </Field>
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm leading-none font-medium">编号前缀</p>
            <p className="flex h-9 w-fit max-w-full items-center rounded-md bg-muted px-2.5 font-mono text-sm">{config.numberPrefix}</p>
            <p className="text-sm leading-normal text-pretty text-muted-foreground">例如 {config.numberPrefix}1024，商户内连续编号</p>
          </div>
        </div>
        <p className="mt-4 border-t border-border pt-3 text-xs leading-relaxed text-pretty text-muted-foreground">保存只影响之后新建的工单，已建工单的截止时间不回改；改动写入审计日志。</p>
      </Panel>
    </ReceptionFrame>
  );
}
