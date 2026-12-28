"use client";

// 「跟进」视图（PAGE-VOC，voc2 方案 §4.3、§7.5）：每件事现在谁在管、到哪一步、处理后有没有用；下面是持续关注（原跟踪专题）。
// 状态筛选条的件数按当前团队、负责人、产品、类别筛选后的清单现数，和下面的行数对得上；状态（st）与负责人（who）都写在地址里。
// 点一行打开这件事的详情（数字按它最近达到的那一周算）；待认领的行上能直接认领。
import { ClipboardListIcon, FilterXIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, SkeletonFade, Toolbar } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_NO_PRODUCT } from "@/contracts/voc";
import { VOC_ITEM_NOTE_MAX, VOC_ITEM_STATUS_LABEL, vocItemCreate, type VocItem, type VocItemStatus } from "@/contracts/voc-v2";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { useClaim } from "./item-actions";
import { ReviewResult } from "./item-timeline";
import { MetricLabel } from "./metric-label";
import { TopicsPanel } from "./topics-panel";
import type { VocCtx } from "./voc-ctx";
import { useCreateItem, useItems } from "./voc-data";
import { DASH, itemValue, teamText, valueText } from "./voc-fmt";
import { FOLLOW_STATUS, cellName, itemDetailKey, onlyProduct, productsText, weekName, type FollowStatus } from "./voc-lib";
import { COL, ROW_LINK } from "./lens-parts";
import { PanelSkeleton, TablePanel, VocEmpty, VocPanel } from "./voc-parts";
import { ExtraTag, Money, StateTag, StatusTag, reliabilityInk } from "./voc-tags";

/** 未关闭：待认领、处理中、已解决待回看 */
const OPEN: VocItemStatus[] = ["new", "doing", "resolved"];
/** 筛选条上的叫法：已解决的在等回看，叫「待回看」 */
const FILTER_LABEL: Record<FollowStatus, string> = { open: "未关闭", ...VOC_ITEM_STATUS_LABEL, resolved: "待回看" };
const inStatus = (i: VocItem, s: FollowStatus) => (s === "open" ? OPEN.includes(i.status) : i.status === s);
const ALL = "all";

export function FollowView({ ctx }: { ctx: VocCtx }) {
  const { params, names, tz, me } = ctx;
  const { followStatus: status, followWho: who } = params;
  const { team, productIds, categoryId } = params.filters;
  // 「没人认领」接口筛不了，取回来再筛；「我」和某个人交给接口
  const list = useItems({ team, assignee: who && who !== "none" ? who : undefined });
  // 负责人下拉里的人名取自全部事项（和页签上的待认领数是同一份）
  const everyone = useItems({});
  const [adding, setAdding] = useState<{ open: boolean; key: number } | null>(null);
  const add = () => setAdding((a) => ({ open: true, key: (a?.key ?? 0) + 1 }));

  const fetched = list.data?.items ?? [];
  // 事项不会挂在「未识别产品」上，只选了它时不按产品筛
  const known = productIds?.filter((id) => id !== VOC_NO_PRODUCT);
  const scoped = fetched.filter((i) => (who !== "none" || !i.assignee) && (!categoryId || i.categoryId === categoryId) && (!known?.length || (i.productId !== null && known.includes(i.productId))));
  const hidden = fetched.filter((i) => who !== "none" || !i.assignee).length - scoped.length;
  const rows = scoped.filter((i) => inStatus(i, status));
  const people = new Map<string, string>();
  for (const i of everyone.data?.items ?? []) if (i.assignee && i.assignee.id !== me.active.membershipId) people.set(i.assignee.id, i.assignee.name);
  const filtered = status !== "open" || who !== null || Boolean(team);
  const addButton = (
    <Button variant="outline" onClick={add}>
      <PlusIcon />
      加一件事
    </Button>
  );

  return (
    <div className="min-w-0">
      {/* 负责人与「加一件事」和状态放在同一个可换行的行里：手机宽度下状态按钮横排换行，这两个另起一行靠右 */}
      <Toolbar label="事项筛选">
        <ToggleGroup type="single" variant="segment" size="sm" aria-label="状态" value={status} onValueChange={(v) => v && params.setFollow({ status: v as FollowStatus })}>
          {FOLLOW_STATUS.map((s) => (
            <ToggleGroupItem key={s} value={s} className="gap-1.5 px-3 pointer-coarse:min-h-11">
              {FILTER_LABEL[s]}
              {list.data && <span className="text-muted-foreground tabular-nums group-data-[state=on]/toggle:text-current">{num(scoped.filter((i) => inStatus(i, s)).length)}</span>}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="ms-auto flex flex-wrap items-center gap-item">
          <Select value={who ?? ALL} onValueChange={(v) => params.setFollow({ who: v === ALL ? null : v })}>
            <SelectTrigger aria-label="负责人" className="min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>全部负责人</SelectItem>
              <SelectItem value="me">我负责的</SelectItem>
              <SelectItem value="none">没人认领</SelectItem>
              {[...people].map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {addButton}
        </div>
      </Toolbar>
      {hidden > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground tabular-nums">
          上方选了{[categoryId && `「${names.category(categoryId)}」`, known?.length && `「${productsText(known, names)}」`].filter(Boolean).join("、")}，另有 {num(hidden)} 件别的事没列出来。
          <button type="button" className="focus-ring rounded-sm font-medium text-(--semantic-color-text-link)" onClick={() => params.setFilter({ product: null, category: null })}>
            列出全部
          </button>
        </p>
      )}
      {list.isError && !list.data ? (
        <VocPanel>
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        </VocPanel>
      ) : !list.data ? (
        <SkeletonFade>
          <PanelSkeleton rows={5} />
        </SkeletonFade>
      ) : rows.length === 0 ? (
        <VocPanel>
          {scoped.length === 0 && !filtered ? (
            <VocEmpty icon={ClipboardListIcon} title="还没有要跟进的事" description="每周一判出的突增会自动列在这里，等人认领；想盯着某类问题，也可以自己加一件，或者在市场、产品、售后页的结论上点「转成跟进」。">
              {addButton}
            </VocEmpty>
          ) : (
            <VocEmpty icon={FilterXIcon} title={`没有${status === "open" ? "未关闭" : `「${FILTER_LABEL[status]}」`}的事项`} description={filtered ? "换一个状态，或者去掉团队、负责人的筛选再看。" : "换一个状态看看已经处理完的。"}>
              {filtered && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    // 状态、负责人和团队分在两处写地址，这里一次清掉
                    const next = new URLSearchParams(params.raw.toString());
                    for (const k of ["st", "who", "team"]) next.delete(k);
                    params.replaceAll(next);
                  }}
                >
                  看全部未关闭的
                </Button>
              )}
            </VocEmpty>
          )}
        </VocPanel>
      ) : (
        <TablePanel>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>事项</TableHead>
                <TableHead className={COL[4]}>来源</TableHead>
                <TableHead className={COL[3]}>交给</TableHead>
                <TableHead className={COL[5]}>负责人</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className={COL[6]}>发现</TableHead>
                <TableHead numeric className={COL[2]}>
                  <MetricLabel metric="rate">最近达到 / 发现时</MetricLabel>
                </TableHead>
                <TableHead numeric className={COL[5]}>
                  <MetricLabel metric="amount" />
                </TableHead>
                <TableHead className="w-0">
                  <span className="sr-only">操作</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => (
                <ItemRow key={item.id} item={item} onOpen={() => params.openItem(item.id, item.lastWeek)} />
              ))}
            </TableBody>
          </Table>
        </TablePanel>
      )}
      <TopicsPanel d={ctx.d} tz={tz} onSelect={params.setTopic} />
      {adding && <AddItemDialog key={adding.key} ctx={ctx} open={adding.open} onOpenChange={(open) => setAdding((a) => a && { ...a, open })} items={everyone.data?.items ?? fetched} />}
    </div>
  );
}

function ItemRow({ item, onOpen }: { item: VocItem; onOpen: () => void }) {
  const { claim, pending } = useClaim();
  const ink = reliabilityInk(item.latest.reliability);
  return (
    <TableRow className={ROW_LINK} onClick={onOpen}>
      <TableCell className="max-w-80 min-w-40 whitespace-normal">
        <span className="flex flex-col items-start gap-1">
          <button
            type="button"
            className="focus-ring line-clamp-2 rounded-sm text-left font-medium [overflow-wrap:anywhere] hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
          >
            {item.title}
          </button>
          {(item.relapsed || item.previousId) && (
            <span className="flex flex-wrap gap-x-3">
              {item.relapsed && <ExtraTag plain kind="relapsed" />}
              {item.previousId && <ExtraTag plain kind="handled" />}
            </span>
          )}
        </span>
      </TableCell>
      <TableCell className={COL[4]}>{item.state ? <StateTag plain state={item.state} /> : <span className="text-muted-foreground">手动加的</span>}</TableCell>
      <TableCell className={cn("max-w-40 whitespace-normal [overflow-wrap:anywhere]", COL[3])}>{teamText(item.team, item.contact)}</TableCell>
      <TableCell className={cn("max-w-32 whitespace-normal [overflow-wrap:anywhere]", COL[5])}>{item.assignee?.name ?? <span className="text-muted-foreground">{DASH}</span>}</TableCell>
      <TableCell>
        <StatusTag plain status={item.status} />
      </TableCell>
      <TableCell className={cn("text-muted-foreground tabular-nums", COL[6])}>{weekName(item.firstWeek)}</TableCell>
      <TableCell numeric className={COL[2]}>
        <span className={cn("font-medium", ink)}>{itemValue(item, item.latest)}</span>
        <span className="text-muted-foreground"> / {valueText(item.found)}</span>
      </TableCell>
      <TableCell numeric className={cn("whitespace-normal", COL[5])}>
        {item.status === "resolved" ? (
          <span className="text-muted-foreground">回看中</span>
        ) : item.review ? (
          <ReviewResult item={item} />
        ) : item.impact && item.impact.reliability !== "none" ? (
          <Money value={item.impact.amount} className={reliabilityInk(item.impact.reliability)} />
        ) : (
          <span className="text-muted-foreground">{DASH}</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        {item.status === "new" && item.can.claim && (
          <Button
            size="sm"
            variant="outline"
            className="pointer-coarse:min-h-11"
            aria-disabled={pending || undefined}
            aria-label={`认领「${item.title}」`}
            onClick={(e) => {
              e.stopPropagation();
              claim(item);
            }}
          >
            {pending && <Spinner />}
            认领
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** 加一件事：选一类问题，可以再限定到一个产品；同一个问题已有没关掉的事项时直接打开它 */
function AddItemDialog({ ctx, open, onOpenChange, items }: { ctx: VocCtx; open: boolean; onOpenChange: (open: boolean) => void; items: VocItem[] }) {
  const { d, names, params } = ctx;
  const create = useCreateItem();
  const [categoryId, setCategoryId] = useState(params.filters.categoryId ?? "");
  const [productId, setProductId] = useState(onlyProduct(params.filters.productIds) ?? ALL);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ category?: string; note?: string }>({});
  const key = categoryId ? (productId === ALL ? `cat:${categoryId}` : `cell:${categoryId}:${productId}`) : null;
  const existing = key ? items.find((i) => (i.status === "new" || i.status === "doing") && itemDetailKey(i.key) === key) : undefined;
  const title = categoryId ? cellName(names, categoryId, productId === ALL ? null : productId) : "";
  const go = (item: VocItem) => {
    onOpenChange(false);
    params.openItem(item.id, item.lastWeek);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    if (existing) return go(existing);
    const r = vocItemCreate.safeParse({ key: key ?? "", note: note.trim() || undefined });
    const found = { category: key ? undefined : "选一类问题", note: note.trim().length > VOC_ITEM_NOTE_MAX ? `备注最多 ${VOC_ITEM_NOTE_MAX} 个字` : undefined };
    setErrors(found);
    if (!r.success || found.category || found.note) return;
    create.mutate(r.data, {
      onSuccess: (item) => {
        toast.success(`「${item.title}」已加入跟进`);
        go(item);
      },
      onError: (err) => toast.error(errorText(err)),
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>加一件事</DialogTitle>
          <DialogDescription>想盯着某类问题、但它还没到突增线时，自己加进来跟进。场景、竞品、改进清单里的事，在市场、产品、售后页对应的行上点「转成跟进」。</DialogDescription>
        </DialogHeader>
        <form id="voc-item-add" noValidate onSubmit={submit} className="flex flex-col gap-4">
          <Field data-invalid={Boolean(errors.category) || undefined}>
            <FieldLabel htmlFor="voc-item-add-category">哪一类问题</FieldLabel>
            <Select
              value={categoryId}
              onValueChange={(v) => {
                setCategoryId(v);
                setErrors((x) => ({ ...x, category: undefined }));
              }}
            >
              <SelectTrigger id="voc-item-add-category" className="w-full" aria-invalid={Boolean(errors.category) || undefined} aria-describedby={errors.category ? "voc-item-add-category-msg" : undefined}>
                <SelectValue placeholder="选一个问题类别" />
              </SelectTrigger>
              <SelectContent>
                {d.filters.categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.category && <FieldError id="voc-item-add-category-msg">{errors.category}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="voc-item-add-product">哪个产品</FieldLabel>
            <Select value={productId} onValueChange={setProductId}>
              <SelectTrigger id="voc-item-add-product" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>全部产品</SelectItem>
                {d.filters.products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {existing ? (
            <p className="rounded-md bg-well px-3 py-2 text-sm text-pretty [overflow-wrap:anywhere]">
              「{existing.title}」已经在跟进了，现在是{VOC_ITEM_STATUS_LABEL[existing.status]}
              {existing.assignee ? `，${existing.assignee.name}负责` : ""}。不用再加一件，直接打开它。
            </p>
          ) : (
            <Field data-invalid={Boolean(errors.note) || undefined}>
              <FieldLabel htmlFor="voc-item-add-note">备注（可以不填）</FieldLabel>
              <Textarea
                id="voc-item-add-note"
                value={note}
                rows={2}
                placeholder="为什么要盯着它"
                aria-invalid={Boolean(errors.note) || undefined}
                aria-describedby="voc-item-add-note-msg"
                onChange={(e) => {
                  setNote(e.target.value);
                  if (errors.note) setErrors((x) => ({ ...x, note: undefined }));
                }}
              />
              {errors.note ? <FieldError id="voc-item-add-note-msg">{errors.note}</FieldError> : <FieldDescription id="voc-item-add-note-msg">{title ? `会建一件「${title}」，由你负责。` : "记进这件事的处理记录。"}</FieldDescription>}
            </Field>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" form="voc-item-add" aria-disabled={create.isPending || undefined}>
            {create.isPending && <Spinner />}
            {existing ? "打开这件事" : "加入跟进"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
