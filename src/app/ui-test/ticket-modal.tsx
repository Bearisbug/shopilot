"use client";

/* eslint-disable @next/next/no-img-element -- 飞书标是本地资产，原样显示 */
import { useState } from "react";
import { ActionButton, ActionTile, SelectTile } from "@/components/ds/controls";
import { ProgressBar, StatusSteps } from "@/components/ds/data";
import { Tag } from "@/components/ds/display";
import { Modal, ModalContent, ModalHeader, ModalSection } from "@/components/ds/modal";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import feishu from "./feishu.png";
import { toast } from "sonner";
import { addNote, dueAt, setTicketOwner, setTicketState, ticketState, useDemo, voidTicket } from "./store";
import { PLATFORM_LABEL, TICKET_DETAIL as D, TICKET_OWNERS, TICKET_STATES, TICKET_STEPS, type Ticket } from "./mock";

/** 工单详情：点列表里的一行打开。ticket 为空时关着 */
export function TicketModal({ ticket: given, onClose }: { ticket: Ticket | null; onClose: () => void }) {
  const { tickets } = useDemo();
  const ticket = given && (tickets.find((t) => t.id === given.id) ?? given);
  return (
    <Modal open={!!ticket} onOpenChange={(open) => !open && onClose()}>
      <ModalContent module="tickets">{ticket && <TicketDetail ticket={ticket} />}</ModalContent>
    </Modal>
  );
}

function TicketDetail({ ticket: t }: { ticket: Ticket }) {
  const [note, setNote] = useState("");
  const state = ticketState(t);
  const setState = (next: string) => next !== state && setTicketState(t, next);
  const owner = t.owner.name;
  const step = TICKET_STATES.find((s) => s.value === state)!.step;
  const overdue = t.used >= 1;

  return (
    <>
      <ModalHeader title={`${t.id} · ${t.type}`} description={`${t.buyer} · ${PLATFORM_LABEL[t.platform]} · ${t.owner.shop} · 订单 ${t.order}`}>
        <button type="button" onClick={() => toast.success("已发送到飞书", { description: "测试站不会真的发出去。" })} className="focus-ring mt-5.5 rounded-md text-right font-medium text-(--ui-primary-text) max-sm:mt-0 max-sm:mb-4 max-sm:text-left">
          <span className="flex items-center gap-1.5 text-xl/8 max-sm:text-base sm:justify-end">
            <img src={feishu.src} alt="" width={feishu.width} height={feishu.height} className="size-6" />
            发送到飞书
          </span>
          <span className="block text-sm/6">{t.order}</span>
        </button>
      </ModalHeader>

      <div className="grid md:grid-cols-2">
        <ModalSection title="进度" note={t.log?.[0]?.text.includes("从会话建单") ? "从会话建单，之后由负责人手动推进" : "由平台事件建单，之后由负责人手动推进"} className="border-b pb-3.75 md:border-r">
          <StatusSteps size="l" steps={TICKET_STEPS} current={step} className="mt-5.75" />
          <p className="t-body mt-5.75 font-light">平台状态 {t.item && !t.item.includes(" · ") ? "没有关联订单" : t.deadline[1] === "平台截止" ? "已签收" : t.deadline[1]}</p>
          <p className="t-body font-light">说明：{t.reason}</p>
        </ModalSection>
        <ModalSection title="时限" note="来源：平台截止" action={<ActionButton tone="outline" size="l">改时限</ActionButton>} className="border-b pb-3.75 md:px-7.5">
          <p className="mt-5 text-xl/7 font-medium">{t.deadline[0]}</p>
          <ProgressBar used={t.used} tone={overdue ? "overdue" : t.step === 0 ? "waiting" : "active"} className="mt-3" />
          <p className="t-body mt-3 font-light">平台截止 {t.left === undefined ? D.due : dueAt(t)}</p>
          <p className="t-body font-light">取自平台截止字段；截止前 6 小时提醒负责人</p>
        </ModalSection>

        <ModalSection title="关联" className="border-b pb-7 md:border-r">
          {[
            [`订单 ${t.order}`, t.item ?? D.item],
            ...(!t.item || t.type === "退货退款" ? [[`退货单 ${D.returnId}`, t.item ? `退货处理中 · 原因「${t.reason}」` : D.returnNote]] : []),
          ].map(([name, text], i) => (
            <div key={name} className={i ? "mt-3.5" : "mt-5"}>
              <h4 className="text-xl/7 font-medium break-all">{name}</h4>
              <p className="t-body mt-2.5 font-medium">{text}</p>
            </div>
          ))}
        </ModalSection>
        <section className="flex flex-col border-b">
          <h3 className="border-b px-6 pt-5 pb-4.75 text-xl/7 font-medium md:px-7.5">操作</h3>
          <div className="grid flex-1 grid-cols-[2fr_1fr_1fr]">
            <div className="grid min-w-0 grid-rows-2 divide-y border-r">
              <div>
                <SelectTile label="状态" accent options={TICKET_STATES} value={state} onValueChange={setState} />
              </div>
              <div>
                <SelectTile label="负责人" options={TICKET_OWNERS} value={owner} onValueChange={(name) => name !== owner && setTicketOwner(t, name)} hint={TICKET_OWNERS.find((o) => o.value === owner)?.role} />
              </div>
            </div>
            <ActionTile icon="edit_document" disabled={state === "已解决"} onClick={() => setState("已解决")} className="border-r">
              标为已解决
            </ActionTile>
            <ActionTile icon="delete" danger onClick={() => voidTicket(t.id)}>
              作废
            </ActionTile>
          </div>
        </section>
      </div>

      <ModalSection title="时间线" note="平台事件与人工操作按时间排列，右侧标来源，与审计日志「来源」一致" className="border-b pt-3 pb-5.75">
        <ul className="mt-6 grid gap-4">
          {[...(t.conv ? [] : D.timeline(t)), ...(t.log ?? [])].map((e, i) => (
            <li key={i} className="flex items-center gap-2">
              <span aria-hidden="true" className={cn("size-7.5 shrink-0 rounded-full border", e.source === "系统" ? "border-dotted border-(--ui-solid-line)" : "border-(--ui-solid) bg-(--ui-solid)")} />
              <span className="min-w-0 flex-1 text-xs/4.25">
                <span className="block">{e.text}</span>
                <span className="block text-(--ui-on-dock-muted)">{e.detail}</span>
              </span>
              <Tag size="l">{e.source}</Tag>
            </li>
          ))}
        </ul>
      </ModalSection>

      <section className="pt-3.75 pb-5">
        <label htmlFor="ticket-note" className="t-body block px-6 font-medium">
          内部备注
        </label>
        <Textarea id="ticket-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="仅 Shopilot 内部工作人员可见，不会发送至买家。" className="t-body mx-6 mt-1 min-h-41 w-[calc(100%-3rem)] resize-none rounded-none border-0 bg-transparent px-0 py-1.25 shadow-none outline-none! focus-visible:ring-0" />
        <ActionButton tone="outline" size="l" icon="edit_document" onClick={() => {
            if (!note.trim()) return;
            addNote(t, note.trim());
            setNote("");
          }} className="mx-6 mt-2.5 w-83.5 max-w-[calc(100%-3rem)]">
          贴个备注便条
        </ActionButton>
      </section>
    </>
  );
}
