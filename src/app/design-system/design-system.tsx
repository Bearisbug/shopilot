"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionButton, FilledTextarea, GhostSelectTrigger, IconButton, NavPill, NavSegments, SideTabsList, SideTabsTrigger, TextLink } from "@/components/ds/controls";
import { AccountAvatar, Bubble, Card, Notice, PersonAvatar, Pill, StepTrack, Tag, VDivider } from "@/components/ds/display";
import { BrandIcon, Ms, ShopBadge, type BrandMark } from "@/components/ds/icons";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Select, SelectContent, SelectItem, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { BUYER, CONVERSATION, CONVERSATIONS, SEND_LANGUAGES, type Platform } from "../ui-test/mock";
import { TokenValue, useSpec, type SpecKey } from "./spec";

const SECTIONS = [
  ["color", "颜色"],
  ["type", "排版"],
  ["radius", "圆角"],
  ["icon", "图标"],
  ["button", "按钮"],
  ["input", "输入与选择"],
  ["tag", "标签与提示"],
  ["avatar", "头像与标识"],
  ["surface", "容器"],
] as const;

/** 交互态：默认、悬停、按下、键盘焦点用 state-layer 的静态类画出来，禁用直接传 disabled */
const STATES = [
  { label: "默认", props: {} },
  { label: "悬停", props: { className: "is-hover" } },
  { label: "按下", props: { className: "is-pressed" } },
  { label: "键盘焦点", props: { className: "is-focus" } },
  { label: "禁用", props: { disabled: true } },
] as const;
type StateProps = { className?: string; disabled?: boolean };

const COLORS = [
  ["--background", "页面底", "整页底色、空心圆点的填充"],
  ["--card", "卡片", "白卡片、气泡、当前会话行"],
  ["--foreground", "正文", "正文、描边圆按钮的描边、黑色小胶囊"],
  ["--muted-foreground", "次要文字", "平台与店铺、时间、未选页签"],
  ["--primary", "主色", "主按钮、店铺标、底栏当前入口、字链"],
  ["--destructive", "危险", "取消订单这类不可逆操作"],
  ["--ui-success", "金额", "订单合计"],
  ["--ui-notice", "提示底", "等待提醒、打码说明"],
  ["--ui-notice-border", "提示描边", "提示条的 1px 描边"],
  ["--muted", "输入底", "回复输入框"],
  ["--secondary", "灰标签底", "来源标签"],
  ["--border", "描边", "分隔线、气泡描边"],
  ["--ui-dock", "底栏", "底部导航"],
  ["--ui-dock-raised", "底栏按钮", "底栏里的工单、看板"],
  ["--ui-account", "账号色", "底栏账号头像"],
] as const;

const TYPE = [
  ["t-heading", "分区标题", "本段阶段、工单、订单", "本段阶段"],
  ["text-xl font-medium", "大号数字", "订单号", "586945929590703687"],
  ["text-base", "大正文", "字链、大号按钮、订单镜像行", "镜像 · 11/13 14:15 同步"],
  ["t-nav font-semibold", "导航", "底栏入口", "工作台"],
  ["text-sm", "正文", "气泡中文、按钮；加中粗用于买家名", "不是相机的问题，而是遥控器的问题。"],
  ["t-body", "紧凑正文", "会话头部副标题、列表预览、输入框", "TikTok · VNOBSBOT-VN · 待认领 · AI 置信度低"],
  ["text-xs", "说明", "列表行信息、提示条、页签；加粗用于阶段名", "Y1An · 等 9 小时 34 分 · 超过接待时限"],
  ["t-micro", "微型", "时间、系统提示", "客服已结束对话 · 11:22"],
] as const;

const RADII = [
  ["rounded-sm", "28 小方块按钮"],
  ["rounded-md", "32 方块按钮、下拉、提示条、灰标签、字链底"],
  ["rounded-lg", "文字按钮、气泡、输入框、头像"],
  ["rounded-3xl", "白卡片"],
  ["rounded-full", "描边圆按钮、底栏胶囊、小胶囊、平台标"],
] as const;

/** 一行组件：左边名字、用途、实测规格，右边样例 */
function Row({ title, use, spec, pick, dark, children }: { title: string; use: React.ReactNode; spec: SpecKey[]; pick?: string; dark?: boolean; children: React.ReactNode }) {
  const { ref, text } = useSpec(spec, pick);
  return (
    <div ref={ref} className="grid gap-4 border-t py-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{use}</p>
        {spec.length > 0 && <p className="t-micro mt-2 text-muted-foreground tabular-nums">{text || "…"}</p>}
      </div>
      <div className={cn("flex min-w-0 flex-wrap items-end gap-x-6 gap-y-4", dark && "rounded-lg bg-(--ui-dock) p-4 text-white")}>{children}</div>
    </div>
  );
}

/** 一个样例加下面的说明；Row 量的是第一个样例 */
function Sample({ label, className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return (
    <figure className={cn("flex flex-col items-start gap-2", className)}>
      <div data-sample className="contents">
        {children}
      </div>
      {label && <figcaption className="t-micro opacity-70">{label}</figcaption>}
    </figure>
  );
}

function StateRow({ title, use, spec, dark, render }: { title: string; use: string; spec: SpecKey[]; dark?: boolean; render: (p: StateProps) => React.ReactNode }) {
  return (
    <Row title={title} use={use} spec={spec} dark={dark}>
      {STATES.map((s) => (
        <Sample key={s.label} label={s.label}>
          {render(s.props)}
        </Sample>
      ))}
    </Row>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28 pt-12">
      <h2 id={`${id}-title`} className="t-heading">
        {title}
      </h2>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">{intro}</p>
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function DesignSystem({ brands }: { brands: Record<Platform, BrandMark> }) {
  const [lang, setLang] = useState<string>(SEND_LANGUAGES[0].value);
  const [group, setGroup] = useState("我处理中");
  const [pinned, setPinned] = useState(true);
  const product = CONVERSATION.messages.find((m) => m.kind === "product");

  return (
    <main className="ds scroll-y scroll-page h-dvh">
      <header className="sticky top-0 z-10 border-b bg-background">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 pt-5 pb-3 sm:px-6">
          <h1 className="text-2xl font-semibold">设计系统</h1>
          <p className="t-body text-muted-foreground">
            Shopilot 客服工作台的取值和组件，和{" "}
            <Link href="/ui-test" className="focus-ring rounded-sm text-(--semantic-color-text-link)">
              UI 测试站
            </Link>{" "}
            用同一份代码
          </p>
        </div>
        <nav aria-label="页内目录" data-hscroll="intended" className="scroll-nav mx-auto flex max-w-5xl gap-1 overflow-x-auto px-2 pb-2 sm:px-4">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="state-layer focus-ring shrink-0 rounded-md px-2 py-1 text-sm whitespace-nowrap">
              {label}
            </a>
          ))}
        </nav>
      </header>

      <div className="mx-auto max-w-5xl px-4 pb-24 sm:px-6">
        <p className="pt-8 text-sm text-muted-foreground">规格文字都是在浏览器里从组件上实时量出来的，单位 px；组件改了这里跟着变。</p>

        <Section id="color" title="颜色" intro="取值只在 .ds 这一层改，组件里只写变量名。">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-6 gap-y-5">
            {COLORS.map(([token, name, use]) => (
              <li key={token} className="flex gap-3">
                <span aria-hidden="true" className="size-10 shrink-0 rounded-lg border" style={{ background: `var(${token})` }} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {name} <span className="t-body font-normal text-muted-foreground"><TokenValue token={token} /></span>
                  </span>
                  <code className="t-micro block text-muted-foreground">{token}</code>
                  <span className="t-micro block">{use}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="type" title="排版" intro="8 档字号，字重 3 种：常规 400、中粗 500、粗 600。13 和 15 两档来自设计稿，Tailwind 没有，用 t-body、t-nav 两个类。">
          {TYPE.map(([cls, name, use, sample]) => (
            <Row
              key={cls}
              title={name}
              use={
                <>
                  {use} · <code>{cls}</code>
                </>
              }
              spec={["font"]}
            >
              <Sample>
                <p className={cls}>{sample}</p>
              </Sample>
            </Row>
          ))}
        </Section>

        <Section id="radius" title="圆角" intro="5 档：5、7、10、24 和全圆。rounded-xl、rounded-2xl 在这套取值里和 rounded-lg 一样是 10，新代码统一写 rounded-lg。">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-6">
            {RADII.map(([cls, use]) => (
              <RadiusTile key={cls} cls={cls} use={use} />
            ))}
          </ul>
        </Section>

        <Section id="icon" title="图标" intro="功能图标用 Material Symbols，品牌标用 Simple Icons。大小跟着按钮走，只有 16、18、20 三档。">
          <Row title="16" use="描边圆按钮、28 小方块按钮、气泡里的语言标" spec={["size"]}>
            <Sample><Ms name="check_circle" className="size-4" /></Sample>
          </Row>
          <Row title="18" use="高 36 的文字按钮、底栏入口" spec={["size"]}>
            <Sample><Ms name="room_service" className="size-4.5" /></Sample>
          </Row>
          <Row title="20" use="32 方块按钮、无边框下拉、高 44 的大号按钮" spec={["size"]}>
            <Sample><Ms name="image_arrow_up" className="size-5" /></Sample>
          </Row>
        </Section>

        <Section id="button" title="按钮" intro="三类：带字的矩形按钮、纯图标按钮、字链。纯图标按钮悬停会出同名提示。">
          <StateRow title="主按钮" use="当前页最主要的一步，如「认领」" spec={["height", "radius", "padX", "gap", "font", "icon"]} render={(p) => <ActionButton icon="room_service" {...p}>认领</ActionButton>} />
          <StateRow title="危险按钮" use="不可逆或会通知买家的操作" spec={["height", "radius", "padX", "gap", "font", "icon"]} render={(p) => <ActionButton tone="destructive" icon="close" {...p}>取消订单</ActionButton>} />
          <StateRow title="大号主按钮" use="卡片里的通栏主操作" spec={["height", "radius", "padX", "gap", "font", "icon"]} render={(p) => <ActionButton size="lg" icon="receipt_long" {...p}>开 Invoice</ActionButton>} />
          <StateRow title="描边圆按钮" use="会话头部和右栏的次要操作" spec={["size", "radius", "border", "icon"]} render={(p) => <IconButton variant="outline" icon="check_circle" label="标记已解决" {...p} />} />
          <StateRow title="方块图标按钮" use="输入框上方工具条" spec={["size", "radius", "icon"]} render={(p) => <IconButton icon="image_arrow_up" label="添加图片或视频" {...p} />} />
          <StateRow
            title="小方块图标按钮"
            use="列表行角上的开关，如置顶"
            spec={["size", "radius", "icon"]}
            render={(p) => <IconButton variant="ghost-sm" icon={pinned ? "keep" : "keep_off"} label={pinned ? "取消置顶" : "置顶"} aria-pressed={pinned} onClick={() => setPinned((v) => !v)} {...p} />}
          />
          <StateRow title="字链" use="卡片标题右侧的跳转，如「全部工单」" spec={["height", "radius", "padX", "font"]} render={(p) => <TextLink {...p}>全部工单</TextLink>} />
          <StateRow title="底栏入口" use="深色底栏里的一级入口" dark spec={["height", "radius", "padX", "gap", "font", "icon"]} render={(p) => <NavPill icon="assignment_turned_in" {...p}>工单</NavPill>} />
          <Row title="底栏当前入口" use="主色胶囊，后面是分组切换，可点；规格是分组选项的" dark spec={["height", "radius", "padX", "font"]} pick="[data-sample] [role=radio]">
            <Sample>
              <NavSegments icon="call_to_action" label="工作台" items={["待认领", "我处理中", "他人处理"]} value={group} onValueChange={setGroup} />
            </Sample>
          </Row>
        </Section>

        <Section id="input" title="输入与选择" intro="输入框靠底色区分，不加描边；工具条里的下拉不画边框和箭头。">
          <Row title="填色输入框" use="回复输入框，可输入" spec={["radius", "pad", "font"]}>
            <Sample className="w-full max-w-md">
              <FilledTextarea aria-label="示例输入" placeholder="回复 JACKCRING，可写中文，发送前译成泰语" className="min-h-24" />
            </Sample>
            <Sample label="禁用" className="w-full max-w-md">
              <FilledTextarea aria-label="示例输入（禁用）" placeholder="会话已结束" disabled className="min-h-24" />
            </Sample>
          </Row>
          <Row title="无边框下拉" use="工具条里的发送前翻译，可选" spec={["height", "radius", "padX", "font", "icon"]}>
            <Sample>
              <Select value={lang} onValueChange={setLang}>
                <GhostSelectTrigger aria-label="发送前翻译">
                  <Ms name="emoji_language" />
                  <span>
                    实时译成<SelectValue />
                  </span>
                </GhostSelectTrigger>
                <SelectContent>
                  {SEND_LANGUAGES.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Sample>
          </Row>
          <Row title="竖排页签" use="右栏切换内容，可点；规格是选中的页签" spec={["size", "font"]} pick="[data-sample] [role=tab][data-state=active]">
            <Sample>
              <Tabs defaultValue="buyer" orientation="vertical" className="h-56 gap-0 rounded-lg border bg-card">
                <SideTabsList aria-label="示例页签">
                  <SideTabsTrigger value="buyer">买家与订单</SideTabsTrigger>
                  <SideTabsTrigger value="products">商品</SideTabsTrigger>
                  <SideTabsTrigger value="history">历史会话</SideTabsTrigger>
                </SideTabsList>
                {(["buyer", "products", "history"] as const).map((v) => (
                  <TabsContent key={v} value={v} className="w-40 py-4 pr-4 text-xs text-muted-foreground">
                    页签内容区只留右边距，左边由 56 宽的页签条占位。
                  </TabsContent>
                ))}
              </Tabs>
            </Sample>
          </Row>
        </Section>

        <Section id="tag" title="标签与提示" intro="提示条用来说明「为什么」或「要注意什么」；标签只标来源和状态，不可点。">
          <Row title="黄色提示条" use="等待提醒、打码说明；多行时自动撑高" spec={["height", "radius", "padX", "font"]}>
            <Sample>
              <Notice>
                <span>买家已等 48 分钟</span>
                <span>接待时限 15 分钟（商户设置）</span>
              </Notice>
            </Sample>
            <Sample className="max-w-xs">
              <Notice>{BUYER.maskNote}</Notice>
            </Sample>
          </Row>
          <Row title="灰标签" use="消息来源，如「平台后台」" spec={["height", "radius", "padX", "font"]}>
            <Sample>
              <Tag>平台后台</Tag>
            </Sample>
          </Row>
          <Row title="黑色小胶囊" use="一行文字开头的来源标记" spec={["height", "radius", "padX", "font"]}>
            <Sample>
              <Pill>译 · Shopilot</Pill>
            </Sample>
            <Sample>
              <Pill>原文</Pill>
            </Sample>
          </Row>
        </Section>

        <Section id="avatar" title="头像与标识" intro="人物头像统一圆角 10；账号头像是圆形首字母。平台标是品牌色圆底加白色标志。">
          <Row title="人物头像" use="sm 列表行、md 会话头部、xl 右栏买家" spec={["size", "radius"]}>
            <Sample label="sm">
              <PersonAvatar src={CONVERSATIONS[0].avatar} size="sm" />
            </Sample>
            <Sample label="md">
              <PersonAvatar src={CONVERSATION.avatar} size="md" />
            </Sample>
            <Sample label="xl">
              <PersonAvatar src={BUYER.avatar} size="xl" />
            </Sample>
          </Row>
          <Row title="账号头像" use="底栏左端" spec={["size", "radius"]}>
            <Sample>
              <AccountAvatar letter="J" />
            </Sample>
          </Row>
          <Row title="平台标与店铺标" use="16 圆；列表里店铺标叠在平台标前面" spec={["size", "radius"]}>
            <Sample label="TikTok">
              <BrandIcon mark={brands.tiktok} />
            </Sample>
            <Sample label="Shopee">
              <BrandIcon mark={brands.shopee} />
            </Sample>
            <Sample label="店铺">
              <ShopBadge />
            </Sample>
            <Sample label="组合">
              <span className="inline-flex items-center">
                <ShopBadge className="ring-1 ring-background" />
                <BrandIcon mark={brands.tiktok} className="-ml-0.5 ring-1 ring-background" />
              </span>
            </Sample>
          </Row>
        </Section>

        <Section id="surface" title="容器" intro="白卡片收一组信息，气泡装一条消息；卡片只在需要和页面底分开时用，不套卡片。">
          <Row title="白卡片" use="右栏的工单、订单区" spec={["radius", "pad"]}>
            <Sample className="w-full max-w-sm">
              <Card className="w-full">
                <div className="flex items-baseline justify-between gap-3">
                  <h4 className="t-heading">工单</h4>
                  <TextLink>全部工单</TextLink>
                </div>
                <p className="mt-2 text-xs">这个会话没有未结工单。</p>
              </Card>
            </Sample>
          </Row>
          <Row title="气泡" use="一条消息；买家消息通栏，客服消息最宽 70%" spec={["radius", "pad", "border"]}>
            <Sample className="w-full max-w-md">
              <Bubble>
                <p lang="ms" className="t-body text-muted-foreground">Bukan masalah pada kamera, tapi pada remote.</p>
                <div aria-hidden="true" className="my-2.5 border-t-2 border-dotted border-foreground/20" />
                <p className="flex gap-2 text-sm">
                  <Ms name="emoji_language" className="mt-0.5 size-4" />
                  <span>
                    <Pill className="mr-1.5 align-[1px]">译 · Shopilot</Pill>
                    不是相机的问题，而是遥控器的问题。
                  </span>
                </p>
              </Bubble>
            </Sample>
            {product?.kind === "product" && (
              <Sample label="商品卡">
                <Bubble className="flex w-fit max-w-full items-center gap-3 p-2 pr-4">
                  {/* eslint-disable-next-line @next/next/no-img-element -- 占位图是内联 SVG */}
                  <img src={product.image} alt="" className="size-14 rounded-lg object-cover" />
                  <div className="min-w-0">
                    <p className="t-body truncate text-muted-foreground">{product.title}</p>
                    <p className="text-sm font-medium tabular-nums">{product.price}</p>
                  </div>
                </Bubble>
              </Sample>
            )}
          </Row>
          <Row title="阶段条" use="已过的段实线，未到的段点线，空心点填页面底色；规格是圆点的" spec={["size", "border"]} pick="[data-sample] .rounded-full">
            <Sample className="w-full max-w-sm">
              <div className="w-full">
                <StepTrack steps={BUYER.stage.steps} current={BUYER.stage.current} />
              </div>
            </Sample>
          </Row>
          <Row title="竖线分隔" use="工具条和按钮组里隔开两组" spec={["size"]} pick="[data-sample] [data-slot=separator]">
            <Sample>
              <span className="flex h-8 items-center gap-1">
                <IconButton icon="image_arrow_up" label="添加图片或视频" />
                <VDivider />
                <IconButton icon="delivery_truck_speed" label="发卡片" />
              </span>
            </Sample>
          </Row>
          <Row title="空状态" use="一块区域还没有内容时，说明原因和下一步" spec={[]}>
            <Sample className="w-full max-w-sm">
              <EmptyState icon={<Ms name="inventory_2" className="size-6" />} title="还没有推荐商品" text="买家问到商品时，这里列出店铺里相关的商品，点一下就能发卡片。" />
            </Sample>
          </Row>
        </Section>
      </div>
    </main>
  );
}

function RadiusTile({ cls, use }: { cls: string; use: string }) {
  const { ref, text } = useSpec<HTMLLIElement>(["radius"]);
  return (
    <li ref={ref} className="flex flex-col gap-2">
      <div data-sample className="contents">
        <span aria-hidden="true" className={cn("size-16 border-2 border-foreground bg-card", cls)} />
      </div>
      <code className="text-sm">{cls}</code>
      <span className="t-micro text-muted-foreground tabular-nums">{text || "…"}</span>
      <span className="t-micro">{use}</span>
    </li>
  );
}
