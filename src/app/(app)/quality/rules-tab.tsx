"use client";

// 「规则与抽样」页签（FLOW-QUALITY、REQ-OPS-001）：只读。列出两个平台共用的 4 条平台规则与抽样、复核口径，数字取自契约常量。
import {
  QUALITY_LOOKBACK_DAYS,
  QUALITY_PER_PERSON,
  QUALITY_RULES,
  QUALITY_RULE_INFO,
  QUALITY_SETTLE_HOURS,
  QUALITY_TEAM_CAP,
} from "@/contracts/quality";
import { Panel, PanelHeader } from "@/components/shell/page";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function RulesTab() {
  return (
    <div className="grid gap-5">
      <Panel>
        <PanelHeader title="平台规则" description="Shopee、TikTok 两个平台共用这 4 条；会话段结束后由程序检查整段，不经过 AI" />
        <Table className="min-w-[44rem]">
          <TableCaption className="sr-only">平台规则清单：规则、管什么、怎么判</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="w-36">
                规则
              </TableHead>
              <TableHead scope="col">管什么</TableHead>
              <TableHead scope="col">怎么判</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {QUALITY_RULES.map((id) => {
              const r = QUALITY_RULE_INFO[id];
              return (
                <TableRow key={id}>
                  <TableHead scope="row" className="align-top font-medium text-foreground">
                    {r.name}
                  </TableHead>
                  <TableCell className="align-top whitespace-normal">{r.what}</TableCell>
                  <TableCell className="align-top whitespace-normal text-(--semantic-color-text-secondary)">{r.how}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Panel>

      <Panel>
        <PanelHeader title="抽样与复核" />
        <ul className="grid list-disc gap-2 ps-5 text-sm leading-relaxed marker:text-muted-foreground">
          <li>
            每人每天最多抽 {QUALITY_PER_PERSON} 段，全队每天最多 {QUALITY_TEAM_CAP} 段，按人轮流抽。
          </li>
          <li>
            某天结束满 {QUALITY_SETTLE_HOURS} 小时（第二天中午过后）才抽那天结束的会话段，给「12 小时未回复」留足时间；打开质检页时补抽最近 {QUALITY_LOOKBACK_DAYS} 天里还没抽的日子。
          </li>
          <li>只抽真实买家的会话；被抽的人是这段里回复最多的成员。</li>
          <li>平台规则命中由程序判定；事实是否答对由 AI 对照已发布的问答先初判，没有可对照的问答时 AI 不判对错。</li>
          <li>组长复核自己负责的店铺，管理员复核全商户；自己被抽到的会话由其他组长或管理员复核。</li>
          <li>客服原样发出的 AI 草稿答错了，默认记给 AI，客服只收到提示、不记在个人名下。</li>
          <li>没复核、没初判、没有依据的样本不算合格，不进正确率。首版用于辅导，不计入考核，不做申诉、不自动降档。</li>
        </ul>
      </Panel>
    </div>
  );
}
