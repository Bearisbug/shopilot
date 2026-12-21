"use client";

import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { AlertTriangleIcon, DownloadIcon, EyeIcon, FilePlusIcon, FileTextIcon, SendIcon } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { InvoiceListItem, InvoicesResponse, InvoiceSummary } from "@/contracts/orders";
import { Facts } from "@/components/common/facts";
import { SendStatus, useOrdersInvalidate } from "@/components/orders/order-ui";
import { PdfPreview } from "@/components/orders/pdf-preview";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, HintIcon, LoadingRows, PageHeader, PageScroll, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, errorText, newKey } from "@/lib/api";
import { inTz, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { OrdersDialogs } from "../orders-dialogs";
import { pillClass, useUrlParams } from "../orders-frame";

const RESENDABLE = new Set(["failed", "bounced", "skipped"]);

// 行尾的操作按钮：卡片行里同排，触屏命中高度 44。逐个写在按钮上，不用祖先选择器——
// 「预览」是 DialogTrigger asChild，data-slot 会被覆盖成 dialog-trigger，按 data-slot 选会漏掉它
const ROW_ACTION = "@max-3xl:min-h-11";

export function InvoicesClient({ me }: { me: Me }) {
  const tz = me.active.timezone;
  const { params, update } = useUrlParams();
  const kind = params.get("kind") ?? "all";
  const invalidate = useOrdersInvalidate();
  const list = useInfiniteQuery({
    queryKey: ["invoices", kind],
    queryFn: ({ pageParam }) => api.get<InvoicesResponse>(`/api/v1/invoices?${kind !== "all" ? `kind=${kind}&` : ""}${pageParam ? `cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const bounced = items.filter((i) => i.emailStatus === "bounced");

  const resend = useMutation({
    mutationFn: (i: InvoiceListItem) => api.post<InvoiceSummary>(`/api/v1/invoices/${i.id}/resend-email`, {}, newKey()),
    onSuccess: (r) => (r.emailStatus === "sent" ? toast.success(`${r.number} 已重新发到 ${r.emailTo}`) : toast.error(`${r.number} 重发没有成功`, { description: r.emailError ?? undefined })),
    onError: (e) => toast.error("没有重发", { description: errorText(e) }),
    onSettled: invalidate,
  });

  const openDetail = (i: InvoiceListItem) => i.orderId && update({ dialog: "invoice-detail", invoice: i.id, order: i.orderId }, "push");

  const kindText = (i: InvoiceListItem) => (i.kind === "invoice" ? "Invoice" : "Receipt");

  return (
    <PageScroll>
      <PageActions>
        <Button size="sm" className="max-md:min-h-11" onClick={() => update({ dialog: "invoice", order: null }, "push")}>
          <FilePlusIcon />
          新建发票
        </Button>
      </PageActions>
      <PageHeader
        title="订单与开票"
        // 每项一个元素（I18N-011）：窄屏整项换行，不会把一项的末尾几个字甩到下一行
        facts={first ? <Facts items={[`本月开票 ${first.stats.thisMonth} 张`, `累计 ${first.stats.total} 张`]} /> : " "}
        className="sticky top-0 z-10 bg-background pb-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent"
      />
      {bounced.length > 0 && (
        <ul className="mb-3 flex flex-col gap-2">
          {bounced.map((i) => (
            <li key={i.id} role="status" className="flex items-start gap-2 rounded-(--semantic-radius-lg) bg-(--semantic-color-feedback-warning-soft) px-3 py-2 text-sm md:px-4">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
              <p className="min-w-0 [overflow-wrap:anywhere]">
                {i.number} 邮件退信：{i.emailError ?? "邮件被退回"}。
                {i.ticket ? (
                  <>
                    已自动建工单 {i.ticket.number} 跟进重发。
                    <Link href={`/tickets/${i.ticket.id}`} className="ml-1 font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline">
                      查看工单
                    </Link>
                  </>
                ) : (
                  "确认买家邮箱后点「重发」。"
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      <section aria-labelledby="invoices-title" className="@container min-w-0 rounded-(--semantic-radius-lg) bg-card shadow-(--aui-shadow-card)">
        {/* 标题与筛选同一行（窄屏也放得下）；编号规则这类低频口径收进标题旁的「i」 */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-3 md:px-4">
          <h2 id="invoices-title" className="type-section-title flex items-center gap-1.5">
            发票记录
            <HintIcon label="发票记录说明">编号 INV / RCT-年份-6 位序号，两类各自连续；聊天、邮件分别记录发送结果</HintIcon>
          </h2>
          <Select value={kind} onValueChange={(v) => update({ kind: v === "all" ? null : v })}>
            <SelectTrigger size="sm" aria-label="按类型筛选" className={pillClass(kind !== "all")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              <SelectItem value="invoice">Invoice</SelectItem>
              <SelectItem value="receipt">Receipt</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {list.isError && !first ? (
          <div className="border-t border-border">
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : !first ? (
          <SkeletonFade>
            <div className="border-t border-border p-3 md:p-4">
              <LoadingRows rows={6} />
            </div>
          </SkeletonFade>
        ) : items.length === 0 ? (
          <div className="border-t border-border">
            <EmptyState
              icon={FileTextIcon}
              title={kind === "all" ? "还没有开过发票" : "没有这个类型的发票"}
              description="在会话右栏或订单详情里点「开票」，生成的发票会记在这里。"
              action={
                <Button size="sm" className="max-md:min-h-11" onClick={() => update({ dialog: "invoice", order: null }, "push")}>
                  新建发票
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* 容器不足 48rem 时每张发票排成卡片行：编号与金额在首行两端，买家、发送状态、操作各占一行，金额和按钮都不会被挤出去 */}
            <Table className="@max-3xl:block">
              <TableHeader className="@max-3xl:hidden">
                <TableRow>
                  <TableHead className="pl-4">编号</TableHead>
                  <TableHead className="hidden @5xl:table-cell">类型</TableHead>
                  <TableHead>买家 / 订单</TableHead>
                  <TableHead numeric>金额</TableHead>
                  <TableHead className="pl-4">发送</TableHead>
                  <TableHead className="hidden @5xl:table-cell">开具时间</TableHead>
                  <TableHead className="w-44 pr-4 @5xl:w-64">
                    <span className="sr-only">操作</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-3xl:block">
                {items.map((i) => (
                  <TableRow
                    key={i.id}
                    className="state-layer cursor-pointer @max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:gap-x-3 @max-3xl:gap-y-2 @max-3xl:px-3 @max-3xl:py-3 @max-3xl:[&_td]:p-0"
                    onClick={() => openDetail(i)}
                  >
                    <TableCell className="py-3 pl-4 align-top @max-3xl:col-start-1 @max-3xl:row-start-1 @max-3xl:min-w-0 @max-3xl:whitespace-normal">
                      <button
                        type="button"
                        className="focus-ring max-w-full rounded-sm text-left font-semibold tabular-nums [overflow-wrap:anywhere]"
                        onClick={(e) => {
                          e.stopPropagation();
                          openDetail(i);
                        }}
                      >
                        {i.number}
                      </button>
                      <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums @5xl:hidden">
                        <span>{kindText(i)}</span>
                        <span>{inTz(i.createdAt, tz)}</span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden py-3 align-top text-[13px] @5xl:table-cell">{kindText(i)}</TableCell>
                    <TableCell className="max-w-36 py-3 align-top @max-3xl:col-span-full @max-3xl:max-w-none @5xl:max-w-56">
                      <span className="block truncate">{i.buyerName}</span>
                      <span className="block truncate text-xs text-muted-foreground tabular-nums">{i.externalOrderId ?? "—"}</span>
                      <span className="block truncate text-xs text-muted-foreground">{i.shop.name}</span>
                    </TableCell>
                    <TableCell numeric className="py-3 align-top font-medium whitespace-nowrap @max-3xl:col-start-2 @max-3xl:row-start-1">{money(i.amount, i.currency)}</TableCell>
                    <TableCell className="max-w-56 min-w-32 py-3 pl-4 align-top whitespace-normal @max-3xl:col-span-full @max-3xl:max-w-none @5xl:min-w-44">
                      <SendStatus channel="聊天" status={i.chatStatus} error={i.chatError} />
                      <SendStatus channel="邮件" status={i.emailStatus} error={i.emailStatus === "failed" ? i.emailError : null} />
                      {i.ticket && (
                        <Link
                          href={`/tickets/${i.ticket.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="focus-ring mt-0.5 inline-block rounded-sm pl-5 text-xs font-semibold text-(--semantic-color-text-link) tabular-nums underline-offset-4 hover:underline"
                        >
                          工单 {i.ticket.number}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell className="hidden py-3 align-top text-xs whitespace-nowrap text-muted-foreground tabular-nums @5xl:table-cell">{inTz(i.createdAt, tz)}</TableCell>
                    <TableCell className="w-44 py-3 pr-4 align-top @max-3xl:col-span-full @max-3xl:w-auto @5xl:w-64" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap gap-2 @3xl:justify-end">
                        <PdfPreview url={i.pdfUrl} title={i.number}>
                          <Button variant="outline" size="sm" className={ROW_ACTION} aria-label={`预览 ${i.number} 的 PDF`}>
                            <EyeIcon />
                            预览
                          </Button>
                        </PdfPreview>
                        {/* 预览是这一行的主操作；下载用图标按钮，名称在悬停提示和读屏里 */}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button asChild variant="ghost" size="icon-sm" className={cn("text-muted-foreground", ROW_ACTION, "@max-3xl:min-w-11")}>
                              <a href={i.pdfUrl} download aria-label={`下载 ${i.number} 的 PDF`}>
                                <DownloadIcon />
                              </a>
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>下载 PDF</TooltipContent>
                        </Tooltip>
                        {RESENDABLE.has(i.emailStatus) && (
                          <Button variant="outline" size="sm" className={ROW_ACTION} disabled={resend.isPending && resend.variables?.id === i.id} onClick={() => resend.mutate(i)} aria-label={`重发 ${i.number} 的邮件`}>
                            {resend.isPending && resend.variables?.id === i.id ? <Spinner /> : <SendIcon />}
                            重发
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.hasNextPage && (
              <div className="flex justify-center border-t border-border py-3">
                <Button variant="outline" size="sm" className="max-md:min-h-11" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  {list.isFetchingNextPage && <Spinner />}
                  加载更多
                </Button>
              </div>
            )}
          </>
        )}
      </section>
      <OrdersDialogs keepOrder={false} />
    </PageScroll>
  );
}
