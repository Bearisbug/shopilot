"use client";

// 负责范围与模块档位的编辑控件：成员编辑页和邀请成员共用
import { LockIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge-clean";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ADMIN_ONLY, defaultLevels, MODULES, OWNER_ONLY, type Levels, type ModuleId, type Role } from "@/lib/permissions";
import { cellName, cellOf, exceptions, isLive, marketName, marketsOf, parseCell, PLATFORM_LABEL, SCOPE_PLATFORMS, shopIdsOf, type Cell, type Scope, type ScopeShop } from "@/lib/scope";
import { cn } from "@/lib/utils";

export const NOTE = "text-xs/5 text-muted-foreground";
const LINK = "focus-ring rounded-sm text-(--semantic-color-text-link)";

/** 编辑中的负责范围；plus、minus 是单独加、单独去掉的店 */
export type ScopeDraft = { cells: Cell[]; plus: string[]; minus: string[] };
export function scopeDraft(scope: Scope, shops: ScopeShop[]): ScopeDraft {
  const { plus, minus } = exceptions(scope, shops);
  return { cells: scope.cells, plus: plus.map((s) => s.id), minus: minus.map((s) => s.id) };
}

export function ScopeEditor({ value, onChange, shops, headCells = [] }: { value: ScopeDraft; onChange: (v: ScopeDraft) => void; shops: ScopeShop[]; headCells?: Cell[] }) {
  const live = shops.filter(isLive);
  const markets = [...new Set([...marketsOf(shops), ...value.cells.map((c) => parseCell(c).market)])];
  const now = shopIdsOf(value, shops);
  const without = (list: string[], ids: string[]) => list.filter((x) => !ids.includes(x));
  // 勾或取消一格时，这一格里单独加减过的店一起归位
  const setCell = (c: Cell, on: boolean) => {
    const ids = shops.filter((s) => cellOf(s) === c).map((s) => s.id);
    onChange({ cells: on ? [...value.cells, c] : value.cells.filter((x) => x !== c), plus: without(value.plus, ids), minus: without(value.minus, ids) });
  };
  const setShop = (s: ScopeShop, on: boolean) => {
    const ranged = value.cells.includes(cellOf(s));
    onChange({ ...value, plus: on && !ranged ? [...value.plus, s.id] : without(value.plus, [s.id]), minus: !on && ranged ? [...value.minus, s.id] : without(value.minus, [s.id]) });
  };
  const tuned = live.filter((s) => value.plus.includes(s.id) || value.minus.includes(s.id)).length;
  if (markets.length === 0) return <p className="text-sm text-muted-foreground">还没有接入店铺。先在「店铺与连接」接入后再分配。</p>;
  return (
    <div>
      <table className="w-full table-fixed border-t border-border text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="w-20 py-1.5 font-medium">
              国家
            </th>
            {SCOPE_PLATFORMS.map((p) => (
              <th key={p} scope="col" className="py-1.5 font-medium">
                {PLATFORM_LABEL[p]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {markets.map((x) => (
            <tr key={x} className="border-t border-line align-top">
              <th scope="row" className="py-2 text-left font-medium">
                {marketName(x)}
              </th>
              {SCOPE_PLATFORMS.map((p) => {
                const c: Cell = `${x}:${p}`;
                return <ScopeCell key={p} c={c} value={value} shops={live.filter((s) => cellOf(s) === c)} head={headCells.includes(c)} onChange={setCell} />;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-line pt-2">
        {headCells.length > 0 && <p className="text-sm">TA 是{headCells.map(cellName).join("、")} 的主负责人，没人接的工单会转给 TA。</p>}
        <details>
          <summary className={cn(LINK, "inline-block cursor-pointer py-1 text-sm pointer-coarse:py-2.5")}>单独加减某家店{tuned > 0 && `（已调 ${tuned} 家）`}</summary>
          <p className={NOTE}>只在个别店要例外时用。单独去掉的店，以后也不会自动加回来。</p>
          <ul className="mt-1.5 grid gap-x-6 sm:grid-cols-2">
            {live.map((s) => {
              const ranged = value.cells.includes(cellOf(s));
              const on = now.includes(s.id);
              return (
                <li key={s.id}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
                    <Checkbox checked={on} onCheckedChange={(v) => setShop(s, v === true)} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {s.name} <span className="text-xs text-muted-foreground">{PLATFORM_LABEL[s.platform]}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{on && ranged ? "按范围" : on ? "单独加的" : ranged ? "单独去掉" : ""}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </details>
      </div>
    </div>
  );
}

function ScopeCell({ c, value, shops, head, onChange }: { c: Cell; value: ScopeDraft; shops: ScopeShop[]; head: boolean; onChange: (c: Cell, on: boolean) => void }) {
  const checked = value.cells.includes(c);
  if (shops.length === 0 && !checked) return <td className="py-2 text-muted-foreground">没有店</td>;
  return (
    <td className="p-0">
      <label className="flex min-h-9 cursor-pointer items-start gap-2 py-2 pr-2 pointer-coarse:min-h-11">
        <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(v) => onChange(c, v === true)} aria-label={cellName(c)} />
        <span className="min-w-0">
          {shops.length === 0 && <span className="text-muted-foreground">店都断开了</span>}
          {shops.map((s) => (
            <span key={s.id} className="block [overflow-wrap:anywhere]">
              <span className={cn(value.minus.includes(s.id) && "text-muted-foreground line-through")}>{s.name}</span>
              {value.minus.includes(s.id) && <span className="text-xs text-muted-foreground"> 已去掉</span>}
              {value.plus.includes(s.id) && <span className="text-xs text-(--semantic-color-text-link)"> 单独加的</span>}
            </span>
          ))}
        </span>
        {head && (
          <span className="shrink-0 max-md:hidden">
            <Badge>主负责人</Badge>
          </span>
        )}
      </label>
    </td>
  );
}

/** 十个模块一行一档；窄处换成下拉。外层要是 @container */
export function LevelsEditor({ role, legacyLead, levels, onChange }: { role: Role; legacyLead: boolean; levels: Levels; onChange: (v: Levels) => void }) {
  const base = defaultLevels(role, legacyLead);
  const setLevel = (id: ModuleId, n: number) => onChange({ ...levels, [id]: n });
  return (
    <ul className="border-t border-border">
      {MODULES.map((x) => {
        const pick = (v: string) => v && setLevel(x.id, Number(v));
        return (
          <li key={x.id} data-mod={x.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-line py-2 last:border-0 @3xl:grid-cols-[8.5rem_19.5rem_minmax(0,1fr)]">
            <p className="text-sm font-medium">
              {x.name}
              {x.note && <span className="block text-xs font-normal text-muted-foreground">{x.note}</span>}
            </p>
            <ToggleGroup type="single" variant="segment" size="sm" value={String(levels[x.id])} onValueChange={pick} aria-label={`${x.name}的权限`} className="justify-self-start max-md:hidden @max-3xl:justify-self-end">
              {x.levels.map((l, i) => (
                <ToggleGroupItem key={l.name} value={String(i + 1)} className="px-2.5">
                  {l.name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Select value={String(levels[x.id])} onValueChange={pick}>
              <SelectTrigger size="sm" aria-label={`${x.name}的权限`} className="w-42 pointer-coarse:h-11 md:hidden">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {x.levels.map((l, i) => (
                  <SelectItem key={l.name} value={String(i + 1)}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="col-span-full text-xs/5 text-muted-foreground @3xl:col-span-1">
              {x.levels[levels[x.id] - 1].desc}
              {levels[x.id] !== base[x.id] && (
                <span className="flex flex-wrap items-center gap-x-2">
                  <Badge tone="info">和角色默认不同</Badge>
                  <button type="button" className={cn(LINK, "pointer-coarse:py-2")} aria-label={`${x.name}恢复默认`} onClick={() => setLevel(x.id, base[x.id])}>
                    恢复默认
                  </button>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function FixedList({ className }: { className?: string }) {
  return (
    <dl className={cn("grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]", className)}>
      {([["只有管理员能做", ADMIN_ONLY], ["只有所有者能做", OWNER_ONLY]] as const).map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="flex items-center gap-1.5 font-medium">
            <LockIcon className="size-3.5 text-muted-foreground" aria-hidden />
            {k}
          </dt>
          <dd className="text-muted-foreground max-sm:pb-1.5">{v.join("、")}</dd>
        </div>
      ))}
    </dl>
  );
}
