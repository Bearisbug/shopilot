"use client";

import { useMemo, useState } from "react";
import { toast } from "@/components/ds/toast";
import { HalfRing, SeriesChart, ShareStrip } from "@/components/ds/chart";
import { ActionButton, ActionTile, FilterSelect, IconButton, TextLink } from "@/components/ds/controls";
import { BarList, BlockTitle, CellPair, DataTable, Facts, ProgressBar, StatCell } from "@/components/ds/data";
import { Notice, PersonAvatar, Tag } from "@/components/ds/display";
import { Modal, ModalContent, ModalHeader } from "@/components/ds/modal";
import { openReception, openUsage, useDemo } from "./store";
import { BILL_RANGES, BILLS, BY_MODE, draftsBy, PERIODS, PLAN, RANGES, SOLVED, USAGE } from "./usage-data";

const num = (n: number) => n.toLocaleString("en-US");
const share = (part: number, all: number) => `${Math.round((part / all) * 100)}%`;
/** 这些设置各有自己的窗口，还没有设计 */
const later = (name: string) => () => void toast(`「${name}」还没做`, { description: "测试站先放入口，点了不会改动任何东西。" });

const TILES = [
  { name: "加购", icon: "add" },
  { name: "付款", icon: "credit_card" },
  { name: "发票", icon: "receipt_long" },
  { name: "提醒", icon: "notifications" },
  { name: "套餐", icon: "layers" },
] as const;

/** 用量与套餐：从左下角头像菜单的「套餐用量」、看板「AI 用量」旁的字链打开，在哪一页都能开 */
export function UsageModal() {
  const { usage } = useDemo();
  return (
    <Modal open={usage} onOpenChange={openUsage}>
      <ModalContent module="global" size="l">
        <Usage />
      </ModalContent>
    </Modal>
  );
}

/** 每一行都按三等分的列排，竖线落在 1/3 和 2/3，上下对齐 */
const ROW = "grid border-b *:min-w-0 md:grid-cols-3";
const CELL = "px-6 pt-5 pb-6 max-md:not-last:border-b md:not-last:border-r";

function Usage() {
  const [range, setRange] = useState<string>("week");
  const [period, setPeriod] = useState<string>("now");
  const [months, setMonths] = useState<string>("3");
  const drafts = useMemo(() => draftsBy(range), [range]);
  const shops = PERIODS.find((p) => p.value === period)!;
  const shadow = BY_MODE[2].count;

  return (
    <>
      <ModalHeader title="用量与套餐" description={`${PLAN.name} · ${PLAN.cycle} · 计费周期 ${USAGE.start} 至 ${USAGE.end}`}>
        <ActionButton size="l" icon="arrow_outward" onClick={later("更换套餐")} className="mt-5.5 max-sm:mt-0 max-sm:mb-4">
          更换套餐
        </ActionButton>
      </ModalHeader>
      <div className="border-b px-6 py-3">
        <Notice role="alert">上次续费扣款没有成功，订阅处于只读状态。请联系账号所有者 {PLAN.owner} 处理。</Notice>
      </div>

      <div className={ROW}>
        <section aria-label="AI 出稿" className={`${CELL} md:col-span-2`}>
          <BlockTitle title="AI 出稿" info="AI 每写一次回复算 1 次出稿，自动发送、辅助草稿、影子生成都算。" note={`${USAGE.start} 至今`} action={<FilterSelect label="每日出稿的统计范围" all={false} options={RANGES} value={range} onValueChange={setRange} />} />
          <p className="mt-4 mb-6 text-4xl tabular-nums">{num(USAGE.used)} 次</p>
          <SeriesChart type="bar" labels={drafts.labels} series={drafts.series} unit=" 次" label={`${RANGES.find((r) => r.value === range)!.label}每天的 AI 出稿，按接待模式堆叠`} height={236} />
        </section>
        <div className="grid grid-cols-2 md:grid-cols-1">
          <StatCell label="本期费用" value={PLAN.price} note={`${PLAN.name}月费 · 超量 ${PLAN.overage}`} className="px-6 max-md:col-span-2 max-md:border-b md:border-b" />
          <StatCell label="预计周期末出稿" value={`${num(USAGE.projected)} 次`} note={`额度的 ${share(USAGE.projected, USAGE.total)}`} info="本期已用，加上近 7 天的日均乘以剩余天数。" className="px-6 max-md:border-r md:border-b" />
          <StatCell label="日均出稿" value={`${USAGE.perDay} 次`} note={`近 7 天平均 · 本期还剩 ${USAGE.left} 天`} className="px-6" />
        </div>
      </div>

      <div className={ROW}>
        <section aria-label="本期出稿额度" className={`${CELL} md:col-span-2`}>
          <BlockTitle title="本期出稿额度" note="用尽后停止 AI 出稿，新会话直接进入待认领" action={<IconButton icon="edit" label="修改用尽后的处理" onClick={later("修改用尽后的处理")} className="-mr-2.25" />} />
          <p className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 tabular-nums">
            <span className="text-4xl">已用 {num(USAGE.used)} 次</span>
            <span className="t-body font-medium">{num(USAGE.total)} 次</span>
          </p>
          <ProgressBar used={USAGE.used / USAGE.total} tone="active" className="mt-3" />
          <Facts
            items={[
              { label: "套餐额度", value: num(USAGE.quota) },
              { label: "加购额度", value: num(USAGE.topup) },
              { label: "剩余", value: num(USAGE.total - USAGE.used) },
            ]}
            className="mt-5"
          />
        </section>
        <section aria-label="影子模式也计入出稿" className={`${CELL} flex flex-col`}>
          <BlockTitle title="影子模式也计入出稿" note={`本期影子生成 ${num(shadow)} 次，占出稿的 ${share(shadow, USAGE.used)}`} />
          <p className="t-body mt-4 mb-4">影子草稿不发送、不给员工看。店铺跑稳后可以转为辅助草稿，或在接待设置里关闭。</p>
          <TextLink size="s" onClick={() => openReception("modes")} className="mt-auto self-start">
            去接待设置
          </TextLink>
        </section>
      </div>

      <div className={ROW}>
        <section aria-label="按店铺用量" className={CELL}>
          <BlockTitle title="按店铺用量" note={shops.note} action={<FilterSelect label="按计费周期统计" all={false} options={PERIODS} value={period} onValueChange={setPeriod} />} />
          <p className="mt-4 text-4xl tabular-nums">{num(shops.shops.reduce((n, s) => n + s.count, 0))} 次</p>
          <ShareStrip items={shops.shops} className="mt-4" />
        </section>
        <section aria-label="AI 独立解决" className={CELL}>
          <BlockTitle title="AI 独立解决" info={`按 ${USAGE.start} 至今结束的 ${num(SOLVED.all)} 个 AI 接待段计算，开段时为辅助或自动模式的才算。`} note="会话段结束时没有人工参与" />
          <p className="mt-4 text-4xl tabular-nums">{num(SOLVED.count)} 段</p>
          <HalfRing value={Math.round((SOLVED.count / SOLVED.all) * 100)} note="占已结束的 AI 接待段" className="mt-6 mb-8" />
        </section>
        <section aria-label="出稿来源" className={CELL}>
          <BlockTitle title="出稿来源" note="本期，按接待模式" />
          <BarList items={BY_MODE} total={USAGE.used} unit="次" className="mt-5 gap-6" />
        </section>
      </div>

      <div className={ROW}>
        <section aria-label="当前套餐" className="flex flex-col max-md:border-b md:col-span-2 md:border-r">
          <div className="px-6 pt-5 pb-6">
            <BlockTitle
              title="当前套餐"
              note={`${USAGE.end} 自动续费`}
              action={
                <ActionButton round size="s" onClick={later("续费设置")}>
                  续费设置
                </ActionButton>
              }
            />
            <p className="mt-4 flex flex-wrap items-baseline gap-x-2 tabular-nums">
              <span className="text-4xl">{PLAN.price}</span>
              <span className="t-body font-medium">/ 月 · {PLAN.name}</span>
            </p>
            <Facts
              items={[
                { label: "店铺", value: PLAN.shops },
                { label: "出稿", value: `${num(USAGE.quota)} 次 / 月` },
                { label: "付款方式", value: "还没有" },
              ]}
              className="mt-5"
            />
          </div>
          <div className="mt-auto grid grid-cols-5 divide-x border-t">
            {TILES.map((t) => (
              <ActionTile key={t.name} icon={t.icon} onClick={later(t.name)}>
                {t.name}
              </ActionTile>
            ))}
          </div>
        </section>
        <section aria-label="用量提醒" className={CELL}>
          <BlockTitle
            title="用量提醒"
            note={`用到 ${PLAN.alerts.join("、")} 时发给`}
            action={
              <ActionButton round size="s" onClick={later("调整用量提醒")}>
                调整
              </ActionButton>
            }
          />
          <p className="t-body mt-5 flex items-center gap-2 font-medium">
            <PersonAvatar name={PLAN.owner} round />
            {PLAN.owner}
          </p>
        </section>
      </div>

      <section aria-label="账单记录" className="pb-3">
        <BlockTitle title="账单记录" action={<FilterSelect label="账单的时间范围" all={false} options={BILL_RANGES} value={months} onValueChange={setMonths} />} className="border-b px-6 pt-5 pb-4" />
        <DataTable
          label="账单记录"
          columns={[{ name: "账单", width: "40%" }, { name: "金额" }, { name: "状态", end: true, width: "28%" }]}
          rows={BILLS.slice(0, months === "3" ? 3 : 12).map((b) => [
            <CellPair key="title" value={b.title} note={b.span} />,
            <CellPair key="amount" value={b.amount} note={b.date} />,
            b.failed ? (
              <Tag key="state" tone="overdue" size="s">
                扣款失败
              </Tag>
            ) : (
              "已付款"
            ),
          ])}
        />
      </section>
    </>
  );
}
