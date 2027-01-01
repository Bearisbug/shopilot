"use client";

import { useState } from "react";
import { ActionButton } from "@/components/ds/controls";
import { BlockTitle } from "@/components/ds/data";
import { DatePicker } from "@/components/ds/date-range-picker";
import { CountedTextarea, Field, FilledSelect, FormCell, FormTable, RemovableTag, Segments, Switch } from "@/components/ds/form";
import type { MsName } from "@/components/ds/icons";
import { Modal, ModalContent, ModalHeader, ModalSplit } from "@/components/ds/modal";

/* 设置页表单件的样例，各自记值 */

export function SwitchDemo({ start, disabled }: { start: boolean; disabled?: boolean }) {
  const [on, setOn] = useState(start);
  return <Switch aria-label="示例开关" checked={on} onCheckedChange={setOn} disabled={disabled} />;
}

const MODES = ["不接待", "影子", "辅助", "自动"].map((label) => ({ value: label, label }));
export function SegmentsDemo({ kind }: { kind?: "blocked" | "mark" }) {
  const [value, setValue] = useState("辅助");
  const options = MODES.map((o) => ({ ...o, blocked: kind === "blocked" && o.value === "自动" ? "这个平台不允许自动回复" : undefined, mark: kind === "mark" && o.value === "影子" }));
  return <Segments label="示例分段选择" options={options} value={value} onValueChange={setValue} />;
}

const REMIND = ["5 分钟后", "10 分钟后", "15 分钟后", "不提醒"].map((label) => ({ value: label, label }));
export function FilledSelectDemo() {
  const [value, setValue] = useState("10 分钟后");
  return <FilledSelect label="示例填色下拉" options={REMIND} value={value} onValueChange={setValue} />;
}

export function DateTagsDemo() {
  const [days, setDays] = useState<readonly string[]>(["2026-12-25", "2027-01-01"]);
  return (
    <div>
      <ul aria-label="示例日期" className="mb-3 flex flex-wrap gap-2">
        {days.map((d) => (
          <RemovableTag key={d} name={d} onRemove={() => setDays((list) => list.filter((x) => x !== d))} />
        ))}
      </ul>
      <DatePicker label="选一天" today="2026-12-07" taken={days} onPick={(d) => setDays((list) => [...list, d].sort())}>
        添加日期
      </DatePicker>
    </div>
  );
}

export function CountedDemo() {
  const [value, setValue] = useState("语气亲切、简洁，先确认买家的问题，再给步骤。");
  return <CountedTextarea aria-label="示例带字数的输入框" value={value} max={40} onChange={(e) => setValue(e.target.value)} className="min-h-20" />;
}

export function FieldDemo({ error }: { error?: string }) {
  const [value, setValue] = useState("10 分钟后");
  return (
    <Field label="待认领提醒" info="超过这个时长，通知负责这家店的组长一次。" note="只在工作时间内提醒" error={error} className="w-full">
      <FilledSelect label="待认领提醒" options={REMIND} value={value} onValueChange={setValue} />
    </Field>
  );
}

export function FormTableDemo() {
  const [rows, setRows] = useState([
    { name: "物流异常", note: "平台没有截止时间时", remind: "10 分钟后", on: true },
    { name: "开票", note: undefined, remind: "不提醒", on: false },
  ]);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <FormTable
      label="示例设置表"
      columns={[{ name: "类型", width: "minmax(0,1fr)" }, { name: "提醒", width: "12rem" }, { name: "自动建单", width: "4rem" }]}
      rows={rows.map((r, i) => ({
        key: r.name,
        cells: [
          <FormCell key="name">{r.name}</FormCell>,
          <FormCell key="remind" note={r.note}>
            <FilledSelect label={`${r.name}的提醒`} options={REMIND} value={r.remind} onValueChange={(remind) => set(i, { remind })} />
          </FormCell>,
          <FormCell key="on">
            <Switch aria-label={`${r.name}自动建单`} checked={r.on} onCheckedChange={(on) => set(i, { on })} />
          </FormCell>,
        ],
      }))}
    />
  );
}

const PAGES: readonly { value: string; label: string; note: string; icon: MsName }[] = [
  { value: "shops", label: "店铺", note: "每家店的模式", icon: "storefront" },
  { value: "hours", label: "时间", note: "排班和节假日", icon: "schedule" },
  { value: "types", label: "类型", note: "时限和负责人", icon: "assignment" },
];
export function SplitDemo() {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState("shops");
  return (
    <>
      <ActionButton onClick={() => setOpen(true)}>打开左右布局</ActionButton>
      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent module="wb" size="l">
          <ModalSplit label="示例设置" header={<ModalHeader title="示例设置" description="标题和左边导航不动，右边自己滚" />} items={PAGES.map((p) => ({ ...p, mark: p.value === "hours" }))} value={page} onValueChange={setPage}>
            {["第一块", "第二块", "第三块"].map((t) => (
              <section key={t} className="border-b px-6 pt-5 pb-6 last:border-b-0">
                <BlockTitle title={t} note="块与块之间一条线" className="mb-4" />
                <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
                  <FieldDemo />
                  <FieldDemo />
                </div>
              </section>
            ))}
          </ModalSplit>
        </ModalContent>
      </Modal>
    </>
  );
}
