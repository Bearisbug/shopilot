"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ActionButton, FilledInput, TextLink } from "@/components/ds/controls";
import { BlockTitle, CellPair, Footnotes, StatCell } from "@/components/ds/data";
import { DatePicker } from "@/components/ds/date-range-picker";
import { CountedTextarea, Field, FilledSelect, FixedText, FormCell, FormTable, RemovableTag, Segments, Switch, TermList } from "@/components/ds/form";
import { Ms, type MsName } from "@/components/ds/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ds/menu";
import { Modal, ModalContent, ModalHeader, ModalSplit } from "@/components/ds/modal";
import { Slider } from "@/components/ds/slider";
import { InfoTip } from "@/components/ds/tip";
import { TIMEZONES } from "@/contracts/common";
import { BRAND_VOICE_MAX_LENGTH, HOLIDAYS_MAX, KEYWORD_MAX_LENGTH, KEYWORDS_MAX, PROMPT_MAX_LENGTH, PROMPT_STAGE_KEYS, type PromptStageKey, RECEPTION_MODE_LABEL, RECEPTION_MODES, SHOPEE_AUTO_BLOCKED, TICKET_TYPE_LABEL, type TicketTypeKey, WEEK_DAYS, type WeekDay } from "@/contracts/reception";
import { TIMEZONE_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DEFAULT_PROMPTS, GUARDRAILS, UNKNOWN_STAGE_PROMPT } from "@/server/ai/prompts";
import { SHOPS } from "./dashboard-global-data";
import { PLATFORM_LABEL } from "./mock";
import type { ReceptionPage } from "./place";
import { ASSIGNEE_OPTIONS, changedIn, CLOSE_OPTIONS, DAY_LABEL, endsAfter, factsOf, ladderOf, MODE_HELP, type Reception, REMINDS, STAGE_LABEL, STAGE_RULES, STARTS, TODAY, TYPE_ROWS, VARIABLES } from "./reception-data";
import { editReception, openReception, saveReception, useDemo } from "./store";

const PAGES: readonly { value: ReceptionPage; label: string; note: string; icon: MsName }[] = [
  { value: "modes", label: "店铺模式", note: "各店工作时间内外的模式", icon: "storefront" },
  { value: "hours", label: "工作时间与转人工", note: "排班、转人工、时限", icon: "schedule" },
  { value: "prompts", label: "语气与提示词", note: "语气、阶段提示词", icon: "chat" },
  { value: "types", label: "工单类型与时限", note: "时限、负责人、提醒", icon: "assignment" },
];
const BODY: Record<ReceptionPage, (p: PageProps) => React.ReactNode> = { modes: Modes, hours: Hours, prompts: Prompts, types: Types };
type PageProps = { draft: Reception; saved: Reception };

/** 接待设置：从左下角头像菜单打开，在哪一页都能开。四页共用一个「保存」；没保存就关掉，改动留着，再打开接着改 */
export function ReceptionModal() {
  const { reception: page, receptionSaved: saved, receptionDraft } = useDemo();
  const draft = receptionDraft ?? saved;
  const dirty = PAGES.some((p) => changedIn(p.value, draft, saved));
  return (
    <Modal
      open={page !== null}
      onOpenChange={(open) => {
        if (open) return;
        openReception(null);
        if (dirty) toast("改动还没保存", { description: "再打开「接待设置」可以接着改，保存后才生效。" });
      }}
    >
      <ModalContent module="wb" size="l">
        <Settings page={page ?? "modes"} draft={draft} saved={saved} dirty={dirty} />
      </ModalContent>
    </Modal>
  );
}

function Settings({ page, draft, saved, dirty }: PageProps & { page: ReceptionPage; dirty: boolean }) {
  const Body = BODY[page];
  const long = [...draft.voice].length > BRAND_VOICE_MAX_LENGTH || PROMPT_STAGE_KEYS.some((s) => [...draft.stages[s]].length > PROMPT_MAX_LENGTH);
  const empty = PROMPT_STAGE_KEYS.some((s) => !draft.stages[s].trim());
  const save = () => {
    if (long || empty) {
      openReception("prompts");
      return void toast.error(long ? "提示词超过字数上限" : "阶段提示词不能为空", { description: empty ? "要用内置默认，请点「恢复默认」。" : undefined });
    }
    saveReception();
    toast.success("已保存", { description: changedIn("types", draft, saved) ? "下一条进来的消息起生效；工单设置只影响之后新建的。" : "下一条进来的消息起生效。" });
  };
  return (
    <ModalSplit
      label="接待设置"
      header={
        <ModalHeader title="接待设置" description={factsOf(page, saved)}>
          <ActionButton size="l" icon="check" disabled={!dirty} onClick={save} className="mt-5.5">
            保存
          </ActionButton>
        </ModalHeader>
      }
      items={PAGES.map((p) => ({ ...p, mark: changedIn(p.value, draft, saved) }))}
      value={page}
      onValueChange={openReception}
    >
      <Body draft={draft} saved={saved} />
    </ModalSplit>
  );
}

/** 一块设置：标题和内容之间隔 16，块与块之间一条线 */
function Block({ title, note, info, className, children }: { title: string; note?: string; info?: string; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={cn("border-b px-6 pt-5 pb-6 last:border-b-0", className)}>
      <BlockTitle title={title} note={note} info={info} className="mb-4" />
      {children}
    </section>
  );
}
/** 两栏的表单：左右各一半，中间隔 40；窄了上下排 */
const PAIR = "grid gap-x-10 gap-y-6 @min-[44rem]:grid-cols-2";

// ── 店铺模式 ──

function Modes({ draft, saved }: PageProps) {
  const set = (name: string, patch: Partial<Reception["shops"][string]>) => editReception((r) => ({ shops: { ...r.shops, [name]: { ...r.shops[name], ...patch } } }));
  return (
    <div className="@container">
      <section aria-label="放量阶梯" className="border-b">
        <BlockTitle title="放量阶梯" note={`${SHOPS.length} 家店当前所处的阶段，按已保存的算`} info="按「影子 → 辅助 → 部分时段自动 → 全店自动」逐步放开，由管理员在下面逐店调。" className="px-6 pt-5 pb-4" />
        <div className="grid grid-cols-2 border-y *:border-border *:even:border-l @max-[44rem]:*:nth-[n+3]:border-t @min-[44rem]:grid-cols-4 @min-[44rem]:*:not-first:border-l">
          {ladderOf(saved).map((l) => (
            <StatCell key={l.label} label={l.label} value={`${l.count} 家`} note={l.note} detail={l.names} className="px-6 pb-4" />
          ))}
        </div>
        <Footnotes className="px-6 py-3.5">{["Shopee 平台规则不允许机器人自动回复，Shopee 店最高到辅助：AI 写草稿，客服确认后发送。"]}</Footnotes>
      </section>

      <section aria-label="店铺模式">
        <div className="border-b px-6 pt-5 pb-5">
          <BlockTitle title="店铺模式" note="每家店的工作时间内、外各选一种模式；工作时间在「工作时间与转人工」里设" className="mb-4" />
          <TermList items={MODE_HELP} split />
        </div>
        <FormTable
          label="店铺接待模式"
          columns={[{ name: "店铺", width: "minmax(0,1fr)" }, { name: "工作时间内", width: "clamp(13rem,26cqw,15rem)", wide: true }, { name: "工作时间外", width: "clamp(13rem,26cqw,15rem)", wide: true }, { name: "AI 读图片和卡片", width: "6.5rem" }]}
          rows={SHOPS.map((s) => {
            const m = draft.shops[s.name];
            const options = RECEPTION_MODES.map((v) => ({ value: v, label: RECEPTION_MODE_LABEL[v], blocked: v === "auto" && s.platform === "shopee" ? SHOPEE_AUTO_BLOCKED : undefined }));
            return {
              key: s.name,
              cells: [
                <div key="shop" className="t-body -my-2.5 font-medium">
                  <CellPair value={s.name} note={`${PLATFORM_LABEL[s.platform]} · ${s.market}`} />
                </div>,
                <Segments key="in" label={`${s.name} 工作时间内的接待模式`} options={options} value={m.in} onValueChange={(v) => set(s.name, { in: v })} />,
                <Segments key="off" label={`${s.name} 工作时间外的接待模式`} options={options} value={m.off} onValueChange={(v) => set(s.name, { off: v })} />,
                <FormCell key="read">
                  <Switch aria-label={`${s.name} AI 读图片和卡片`} checked={m.read} onCheckedChange={(read) => set(s.name, { read })} />
                </FormCell>,
              ],
            };
          })}
        />
        <Footnotes className="space-y-2 border-t px-6 pt-4 pb-6">
          {[
            "「AI 读图片和卡片」只对辅助和自动模式起作用：打开后，买家只发商品卡、订单卡或图片时，AI 先等 90 秒看买家是否补一句文字，再结合卡片或图片出稿；买家只发表情时不处理，等下一句；视频和其他类型仍转人工。关着时这些消息都直接转人工。",
            "保存后从下一条进来的消息起生效。TikTok Shop 店改为工作时间内外都是不接待时，同步关闭坐席接单；从都不接待改为接待时，同步开启。",
          ]}
        </Footnotes>
      </section>
    </div>
  );
}

// ── 工作时间与转人工 ──

function Hours({ draft }: PageProps) {
  const setDay = (day: WeekDay, patch: Partial<Reception["schedule"][WeekDay]>) =>
    editReception((r) => {
      const next = { ...r.schedule[day], ...patch };
      // 开始改到结束之后，结束跟着往后挪到下一档
      if (next.end <= next.start) next.end = endsAfter(next.start)[0].value;
      return { schedule: { ...r.schedule, [day]: next } };
    });
  return (
    <div className="@container">
      <Block title="工作时间" note="决定每家店用「工作时间内」还是「工作时间外」的模式">
        <div className={PAIR}>
          <Field label="周排班">
            <ul className="-mt-1">
              {WEEK_DAYS.map((day) => {
                const d = draft.schedule[day];
                return (
                  <li key={day} className="t-body flex min-h-12 items-center gap-4 border-b last:border-b-0">
                    <span className="shrink-0 font-medium">{DAY_LABEL[day]}</span>
                    <Switch aria-label={`${DAY_LABEL[day]}工作`} checked={d.on} onCheckedChange={(on) => setDay(day, { on })} />
                    {d.on ? (
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <FilledSelect label={`${DAY_LABEL[day]}开始时间`} options={STARTS} value={d.start} onValueChange={(start) => setDay(day, { start })} />
                        <span aria-hidden="true" className="text-muted-foreground">
                          –
                        </span>
                        <FilledSelect label={`${DAY_LABEL[day]}结束时间`} options={endsAfter(d.start)} value={d.end} onValueChange={(end) => setDay(day, { end })} />
                      </span>
                    ) : (
                      <span className="text-muted-foreground">休息，按工作时间外处理</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Field>
          <div className="flex min-w-0 flex-col gap-8">
            <Field label="时区" info="整个商户共用一个，和「商户」设置里的时区是同一个。">
              <FilledSelect label="时区" options={TIMEZONES.map((t) => ({ value: t, label: TIMEZONE_LABEL[t] }))} value={draft.timezone} onValueChange={(timezone) => editReception(() => ({ timezone }))} />
            </Field>
            <Field label="节假日" info="节假日全天按工作时间外处理。" aside={draft.holidays.length ? `${draft.holidays.length} 天` : undefined} note={draft.holidays.length ? undefined : "还没有设节假日"}>
              {draft.holidays.length > 0 && (
                <ul aria-label="节假日" className="mb-3 flex flex-wrap gap-2">
                  {draft.holidays.map((d) => (
                    <RemovableTag key={d} name={d} onRemove={() => editReception((r) => ({ holidays: r.holidays.filter((x) => x !== d) }))} />
                  ))}
                </ul>
              )}
              <DatePicker label="选一天设为节假日" today={TODAY} taken={draft.holidays} disabled={draft.holidays.length >= HOLIDAYS_MAX} onPick={(day) => editReception((r) => ({ holidays: [...r.holidays, day].sort() }))}>
                添加节假日
              </DatePicker>
            </Field>
          </div>
        </div>
      </Block>

      <Block title="转人工" note="命中任一条件就转人工" info="自动模式转人工时，AI 先回一句安抚，买家不会被晾着。">
        <div className={PAIR}>
          <Keywords list={draft.keywords} />
          <Slider label="低于这个置信度转人工" note="0.50 到 0.95，默认 0.60。AI 对自己的回答把握低于它就不出稿，会话进待认领" value={draft.threshold} min={0.5} max={0.95} step={0.05} stops onValueChange={(threshold) => editReception(() => ({ threshold }))} />
        </div>
      </Block>

      <Block title="接待时限与提醒" note="工作台的等待时长与待认领提醒按这里计算">
        <div className={PAIR}>
          <Slider label="接待时限（分钟）" note="5 到 120 分钟。工作时间内买家等得比它久，会话在工作台标警示" value={draft.sla} min={5} max={120} onValueChange={(sla) => editReception(() => ({ sla }))} />
          <Field label="待认领提醒" info="会话待认领超过这个时长，站内通知负责这家店的组长一次。">
            <FilledSelect label="待认领提醒" options={REMINDS} value={draft.remind} onValueChange={(remind) => editReception(() => ({ remind }))} />
          </Field>
        </div>
        <Footnotes className="mt-6">{["草稿 24 小时未处置自动过期；会话 72 小时没有新消息自动结束本段。"]}</Footnotes>
      </Block>
    </div>
  );
}

function Keywords({ list }: { list: readonly string[] }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const full = list.length >= KEYWORDS_MAX;
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const word = text.trim();
    const problem = !word ? "先输入关键词" : [...word].length > KEYWORD_MAX_LENGTH ? `每个关键词最多 ${KEYWORD_MAX_LENGTH} 个字` : list.some((k) => k.toLowerCase() === word.toLowerCase()) ? `「${word}」已经在列表里` : undefined;
    setError(problem);
    if (problem) return;
    editReception((r) => ({ keywords: [...r.keywords, word] }));
    setText("");
  };
  return (
    <Field label="关键词" htmlFor="reception-keyword" info={`买家消息里有任意一个就转人工，不分大小写；每个最多 ${KEYWORD_MAX_LENGTH} 个字。`} aside={`${list.length} / ${KEYWORDS_MAX}`} error={error} note={full ? `已满 ${KEYWORDS_MAX} 个，先移除一个再添加` : undefined}>
      {list.length > 0 && (
        <ul aria-label="转人工关键词" className="mb-3 flex flex-wrap gap-2">
          {list.map((k) => (
            <RemovableTag key={k} name={k} onRemove={() => editReception((r) => ({ keywords: r.keywords.filter((x) => x !== k) }))} />
          ))}
        </ul>
      )}
      <form noValidate onSubmit={add} className="flex gap-2">
        <FilledInput
          id="reception-keyword"
          placeholder="例如 退货、ร้องเรียน"
          disabled={full}
          aria-invalid={!!error || undefined}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(undefined);
          }}
        />
        <ActionButton type="submit" tone="quiet" icon="add" disabled={full}>
          添加
        </ActionButton>
      </form>
    </Field>
  );
}

// ── 语气与提示词 ──

function Prompts({ draft, saved }: PageProps) {
  const [stage, setStage] = useState<PromptStageKey | "unknown">("presale");
  const setText = (key: PromptStageKey, text: string) => editReception((r) => ({ stages: { ...r.stages, [key]: text } }));
  return (
    <div className="@container">
      <div className="grid @min-[44rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 border-b @min-[44rem]:border-r">
          <Block title="品牌语气" note="所有店铺共用，只调整语气；回复语言跟随买家">
            <CountedTextarea aria-label="品牌语气" value={draft.voice} max={BRAND_VOICE_MAX_LENGTH} onChange={(e) => editReception(() => ({ voice: e.target.value }))} placeholder="例如：亲切、简洁、专业；先确认买家的问题，再给步骤；不用表情符号。" className="max-h-60 min-h-28" />
          </Block>
          <Block title="按买家阶段的提示词" note="AI 先判断会话阶段，再用对应提示词出稿；保存保留最近 10 个版本">
            <Segments
              label="买家阶段"
              options={[...PROMPT_STAGE_KEYS.map((s) => ({ value: s, label: STAGE_LABEL[s], mark: draft.stages[s] !== saved.stages[s] })), { value: "unknown" as const, label: STAGE_LABEL.unknown }]}
              value={stage}
              onValueChange={setStage}
              className="max-w-88"
            />
            {stage === "unknown" ? (
              <>
                <p className="mt-4 mb-2 flex items-center gap-1 text-xs/4.5 text-muted-foreground">
                  <Ms name="lock" className="size-4" />
                  固定正文，不可编辑
                </p>
                <FixedText text={UNKNOWN_STAGE_PROMPT} />
                <Footnotes className="mt-2">{["订单接口失败、关键词也判断不了阶段时使用；不套用会断言订单状态的提示词。"]}</Footnotes>
              </>
            ) : (
              <StageEditor key={stage} stage={stage} text={draft.stages[stage]} saved={saved} onChange={(text) => setText(stage, text)} />
            )}
          </Block>
          <Block title="护栏（不可编辑）" note="拼在每段提示词末尾，由服务端强制">
            <FixedText text={GUARDRAILS} />
          </Block>
        </div>
        <div className="min-w-0 border-b">
          <div className="@min-[44rem]:sticky @min-[44rem]:top-0">
            <Block title="变量" note="写在阶段提示词里，出稿时按会话所在店铺替换">
              <TermList code items={VARIABLES} />
            </Block>
            <Block title="阶段判定" note="AI 从上到下依次判断会话在哪个阶段">
              <FixedText bare text={STAGE_RULES} />
            </Block>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-5">
        <p className="t-body font-medium">快捷回复在知识库里维护。</p>
        <TextLink size="s" onClick={() => toast("「知识库」还没做", { description: "测试站先放入口，点了不会改动任何东西。" })}>
          去知识库
        </TextLink>
      </div>
    </div>
  );
}

function StageEditor({ stage, text, saved, onChange }: { stage: PromptStageKey; text: string; saved: Reception; onChange: (text: string) => void }) {
  const versions = saved.versions[stage];
  const standard = DEFAULT_PROMPTS[stage];
  const name = STAGE_LABEL[stage];
  return (
    <>
      <p className="mt-4 mb-2 text-xs/4.5 text-muted-foreground tabular-nums">{saved.stages[stage] === standard ? "内置默认" : `已自定义 · ${versions[0].at} 保存`}</p>
      <CountedTextarea
        aria-label={`${name}提示词`}
        value={text}
        max={PROMPT_MAX_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        className="max-h-96 min-h-48"
        actions={
          <>
            <ActionButton
              tone="quiet"
              size="s"
              icon="restart_alt"
              disabled={text === standard}
              onClick={() => {
                onChange(standard);
                toast(`${name}提示词已换回内置默认`, { description: "点「保存」后生效。", action: { label: "撤销", onClick: () => onChange(text) } });
              }}
            >
              恢复默认
            </ActionButton>
            <Menu>
              <MenuTrigger asChild>
                <ActionButton tone="quiet" size="s" icon="history">
                  历史版本 {versions.length}
                </ActionButton>
              </MenuTrigger>
              <MenuContent align="start">
                {versions.map((v, i) => (
                  <MenuItem
                    key={`${v.at}-${i}`}
                    endIcon={v.text === text ? "check" : undefined}
                    onSelect={() => {
                      onChange(v.text);
                      toast(`已放回 ${v.at} 的版本`, { description: "点「保存」后生效。" });
                    }}
                    className="tabular-nums"
                  >
                    {v.at}
                    {i === 0 && saved.stages[stage] === v.text && " · 当前生效"}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </>
        }
      />
    </>
  );
}

// ── 工单类型与时限 ──

function Types({ draft }: PageProps) {
  const set = (type: TicketTypeKey, patch: Partial<Reception["types"][TicketTypeKey]>) => editReception((r) => ({ types: { ...r.types, [type]: { ...r.types[type], ...patch } } }));
  return (
    <div className="@container">
      <section aria-label="工单类型" className="border-b">
        <BlockTitle title="工单类型" note="平台给了截止时间的以平台为准，只能改提醒；没有平台时限的类型用商户时限" className="border-b px-6 pt-5 pb-4" />
        <FormTable
          label="工单类型设置"
          columns={[{ name: "类型", width: "minmax(0,1fr)" }, { name: "商户时限", width: "9.5rem" }, { name: "默认负责人", width: "9.5rem" }, { name: "提醒", width: "9.5rem" }, { name: "自动建单", width: "4rem" }]}
          rows={TYPE_ROWS.map((t) => {
            const rule = draft.types[t.type];
            const name = TICKET_TYPE_LABEL[t.type];
            return {
              key: t.type,
              cells: [
                <FormCell key="type">
                  {name}
                  <InfoTip name={name}>{t.info}</InfoTip>
                </FormCell>,
                <FormCell key="due" note={t.dueNote}>
                  {t.dues ? (
                    <FilledSelect label={`${name}的商户时限`} options={t.dues} value={rule.due} onValueChange={(due) => set(t.type, { due })} />
                  ) : (
                    <>
                      <Ms name="lock" className="size-4 text-muted-foreground" />
                      以平台为准
                    </>
                  )}
                </FormCell>,
                <FormCell key="assignee" note={rule.assignee === "claimer" ? "没有会话时为主负责人" : undefined}>
                  <FilledSelect label={`${name}的默认负责人`} options={ASSIGNEE_OPTIONS} value={rule.assignee} onValueChange={(v) => set(t.type, { assignee: v as typeof rule.assignee })} />
                </FormCell>,
                <FormCell key="remind">
                  <FilledSelect label={`${name}的提醒`} options={t.reminds} value={rule.remind} onValueChange={(remind) => set(t.type, { remind })} />
                </FormCell>,
                <FormCell key="auto">{t.manual ? "仅手动" : <Switch aria-label={`${name}自动建单`} checked={rule.auto} onCheckedChange={(auto) => set(t.type, { auto })} />}</FormCell>,
              ],
            };
          })}
        />
      </section>
      <Block title="全局设置" note="对所有工单类型生效">
        <div className={PAIR}>
          <Field label="已解决后自动关闭" note="已解决的工单过了这个天数，自动变为已关闭">
            <FilledSelect label="已解决后自动关闭" options={CLOSE_OPTIONS} value={draft.autoClose} onValueChange={(autoClose) => editReception(() => ({ autoClose }))} />
          </Field>
          <Field label="编号前缀" note="例如 T-1024，商户内连续编号">
            <p className="t-body flex h-9 w-fit items-center rounded-lg bg-muted px-4 font-medium">T-</p>
          </Field>
        </div>
        <Footnotes className="mt-6">{["保存只影响之后新建的工单，已建工单的截止时间不回改；改动写入审计日志。"]}</Footnotes>
      </Block>
    </div>
  );
}
