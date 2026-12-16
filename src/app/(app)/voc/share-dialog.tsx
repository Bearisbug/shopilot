"use client";

// 分享（FLOW-VOC、REQ-OPS-002）：生成一个免登录的分享网页，只含脱敏汇总；汇总在分享时定格，专题每次打开按最新数据重算。
// 这里填的名称只用在本商户的「已分享」列表里，分享网页的标题按类型固定生成，不显示这个名称和专题标题。
// 创建走 POST /api/v1/voc/shares（201），成功后显示链接与复制按钮，「已分享」列表随之刷新。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, ExternalLinkIcon, LinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { charCount } from "@/contracts/reception";
import { VOC_TITLE_MAX, vocShareBody, type VocQuery, type VocShare, type VocShareBody, type VocTopic } from "@/contracts/voc";
import { ApiError, api, errorText, newKey } from "@/lib/api";

/** 分享什么：当前筛选下的汇总（period 是时段，用作默认名称），或一个跟踪专题；scope 是给分享人看的一句范围说明；dated 是页面上正按日期看专题 */
export type ShareTarget = { kind: "summary"; query: VocQuery; period: string; scope: string } | { kind: "topic"; topic: VocTopic; scope: string; dated: boolean };

export async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    toast.success("已复制分享链接");
  } catch {
    toast.error("浏览器没有允许复制，请手动选中链接复制");
  }
}

export function ShareDialog({ target, open, onOpenChange }: { target: ShareTarget | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">{target && <ShareBody target={target} close={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function defaultTitle(t: ShareTarget): string {
  const s = t.kind === "summary" ? `买家之声 · ${t.period}` : t.topic.title;
  return Array.from(s).slice(0, VOC_TITLE_MAX).join("");
}

function ShareBody({ target, close }: { target: ShareTarget; close: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(() => defaultTitle(target));
  const [error, setError] = useState<string>();
  const [key, setKey] = useState(newKey);
  const [made, setMade] = useState<VocShare | null>(null);
  const toBody = (t: string): VocShareBody =>
    target.kind === "summary"
      ? {
          kind: "summary",
          title: t,
          weeks: target.query.weeks,
          productId: target.query.productId,
          market: target.query.market,
          ...(target.query.from && target.query.to ? { from: target.query.from, to: target.query.to } : {}),
        }
      : { kind: "topic", title: t, topicId: target.topic.id };
  const check = (t: string) => {
    const r = vocShareBody.safeParse(toBody(t));
    return r.success ? undefined : (r.error.issues.find((i) => i.path[0] === "title")?.message ?? r.error.issues[0].message);
  };

  const create = useMutation({
    mutationFn: (body: VocShareBody) => api.post<VocShare>("/api/v1/voc/shares", body, key),
    onSuccess: (s) => {
      setMade(s);
      qc.invalidateQueries({ queryKey: ["voc", "shares"] });
    },
    onError: (e) => {
      setKey(newKey());
      const field = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined)?.title : undefined;
      if (field) setError(field);
      else toast.error(errorText(e));
    },
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    const msg = check(title);
    if (msg) return setError(msg);
    create.mutate(toBody(title.trim()));
  };

  if (made)
    return (
      <>
        <DialogHeader>
          <DialogTitle>分享链接已生成</DialogTitle>
          <DialogDescription>把链接发给对方，打开就能看，不用登录。不想再给人看时，到「专题与分享」页签里停止分享，停止后链接打不开。</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="voc-share-link">分享链接</FieldLabel>
          <div className="flex flex-wrap gap-2">
            <Input id="voc-share-link" readOnly value={made.url} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 basis-48" />
            <Button variant="outline" onClick={() => copyLink(made.url)}>
              <CopyIcon />
              复制
            </Button>
          </div>
        </Field>
        <DialogFooter>
          <Button asChild variant="outline">
            <a href={made.url} target="_blank" rel="noopener noreferrer">
              <ExternalLinkIcon />
              打开分享网页
            </a>
          </Button>
          <Button onClick={close}>完成</Button>
        </DialogFooter>
      </>
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{target.kind === "summary" ? "分享汇总" : "分享这个专题"}</DialogTitle>
        <DialogDescription>
          {target.kind === "summary"
            ? `分享的是「${target.scope}」的汇总，内容在生成时定格，之后数据变了分享网页也不变。`
            : `分享的是专题「${target.topic.title}」（${target.scope}），对方每次打开都按最新数据重算，范围是你生成链接时负责、并且现在仍负责的店铺。${target.dated ? "分享网页显示整个跟踪期，不按页面上选的时间截取。" : ""}`}
        </DialogDescription>
      </DialogHeader>
      <form id="voc-share" noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field data-invalid={Boolean(error) || undefined}>
          <FieldLabel htmlFor="voc-share-title">分享名称</FieldLabel>
          <Input
            id="voc-share-title"
            value={title}
            autoComplete="off"
            aria-invalid={Boolean(error) || undefined}
            aria-describedby="voc-share-title-msg"
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(check(e.target.value));
            }}
          />
          {error ? (
            <FieldError id="voc-share-title-msg">{error}</FieldError>
          ) : (
            <FieldDescription id="voc-share-title-msg" className="tabular-nums">
              只在「已分享」列表里给本商户的人看，对方看不到；最多 {VOC_TITLE_MAX} 个字（已填 {charCount(title.trim())} 个）
            </FieldDescription>
          )}
        </Field>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-pretty text-muted-foreground marker:text-(--semantic-color-dashboard-pink-solid)">
          <li>分享网页只有脱敏汇总：时段、各周段数，以及问题类别、产品、市场的名称和数字。</li>
          <li>不含买家、店铺、订单号、会话原文、任何内部链接，也不含这里填的名称和专题标题。</li>
          <li>拿到链接的人免登录就能打开；你可以随时停止分享，停止后链接打不开。</li>
          <li>你被移出商户、停用或不再是组长、管理员时，链接按停止处理；负责的店铺变少后，汇总链接打不开，专题只算你还负责的店铺。</li>
        </ul>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" form="voc-share" aria-disabled={create.isPending || undefined}>
          {create.isPending ? <Spinner /> : <LinkIcon />}
          生成分享链接
        </Button>
      </DialogFooter>
    </>
  );
}
