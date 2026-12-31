# DESIGN.md 变更记录归档

`docs/DESIGN.md` 第 1 节只留最近 10 行记录，更早的按原顺序挪到这里，行内容一字未改。

| 日期 | 版本 | 涉及 ID | 一句话 | 类型 |
| --- | --- | --- | --- | --- |
| 2026-12-23 | v2.09 | FLOW-KB-CHECK、FLOW-KB-CHANGE、FLOW-KB-QA、REQ-KB-008、REQ-KB-011、REQ-KB-016、REQ-KB-020、REQ-KB-021、REQ-KB-022、REQ-KB-023、REQ-ASSIST-001、RULE-KB-013、RULE-KB-014、RULE-KB-015、ENT-KnowledgePair、ENT-KnowledgeScan、ENT-KnowledgeChange、ENT-KnowledgeOp、ENT-KnowledgeVariantJob、INV-KB-011、INV-KB-012、API-KB-058、API-KB-059、API-KB-060、API-KB-061、API-KB-062、API-KB-063、API-KB-064、API-KB-065、API-KB-066、API-KB-067、API-KB-068、API-KB-069、PAGE-KNOWLEDGE | 知识库加「检查」页签看语种覆盖、经验卡使用与重复内容，改不了共用内容的人提交修改，写接口按档位校验 | 功能 |
| 2026-12-23 | v2.08 | FLOW-TEAM、FLOW-TODAY、REQ-TEAM-001、REQ-TEAM-002、REQ-TEAM-003、REQ-TEAM-004、REQ-TEAM-005、REQ-TEAM-006、REQ-TEAM-007、REQ-PERM-001、REQ-TKT-005、REQ-DASH-006、ENT-Membership、ENT-MembershipScope、ENT-MarketHead、API-TEAM-001、API-TEAM-002、API-TEAM-007、API-TEAM-012、API-TEAM-014、API-SHOP-004、API-SHOP-005、API-SHOP-008、API-RCP-001、API-RCP-002、API-BILL-001、API-DASH-009、PAGE-TEAM、PAGE-TEAM-MEMBER | 权限按人逐项配，负责范围按国家和平台勾选，每格指定一位主负责人接工单，考核目标只给管理员 | 功能 |
| 2026-12-22 | v2.07 | FLOW-PRODUCT-DICT、REQ-KB-007、REQ-OPS-002、ENT-Product、ENT-ProductBundle、INV-KB-005、API-KB-020、API-KB-021、API-KB-022、API-KB-023、API-KB-054、API-KB-055、API-KB-056、API-KB-057、API-VOC-001、PAGE-KNOWLEDGE、PAGE-VOC | 产品库按系列、产品、规格、编码、链接排，一个卖家 SKU 装几样东西时认成套装并分主产品和配件，买家之声把套装算到主产品 | 功能 |
| 2026-12-22 | v2.06 | REQ-SITE-001、PAGE-SITE | 官网首页重做成十二章长页，一片玻璃气泡随滚动串起各章的实时画面，取代三层标志主图和可操作的工作台示例 | 界面 |
| 2026-12-22 | v2.05 | REQ-OPS-002、ENT-VocItem、API-VOC-001、API-VOC-030、API-VOC-040、API-VOC-041、API-VOC-043、PAGE-VOC、PAGE-VOC-SHARE | 买家之声补痛点、买家说法、出现条件与退换原因，打开 AI 起草说法，历史重提取有费用上限 | 功能 |
| 2026-12-22 | v2.04 | REQ-OPS-002、ENT-VocSceneSay、ENT-VocItem、API-VOC-001、API-VOC-008、API-VOC-030、API-VOC-040、API-VOC-041、API-VOC-042、API-VOC-043、API-VOC-044、API-VOC-045、INV-VOC-001、PAGE-VOC、PAGE-VOC-SHARE | 买家之声改成五页，每页先给结论，结论可转跟进、整页可分享，场景说法确认后可复制，产品可多选 | 功能 |
| 2026-12-22 | v2.03 | FLOW-GUIDE、REQ-GUIDE-001、ENT-MemberGuide、API-GUIDE-001、API-GUIDE-002、PAGE-GUIDE | 新手指南扩展到三种角色：组长五项、管理员六项，接口按当前角色返回，显示状态与完成时间每个角色各记一份 | 功能 |
| 2026-12-22 | v2.02 | REQ-CONV-013 | 买家只跟 Shopee 商店 AI 助手说话就被转人工时，会话重新打开进待认领；常见问题记录里的商品、订单等卡片显示中文名 | 缺陷修复 |
| 2026-12-22 | v2.01 | REQ-DASH-001 | Shopee 平均回复时长按平台给的单位换成小时显示（生产返回单位 5 = 小时，原先当天数显示） | 修正 |
| 2026-12-22 | v2.00 | REQ-ASSIST-001 | 助手读得到 Shopee 店铺表现七项与 TikTok 转化、客服成交，问店铺评分、迟发率直接读平台口径 | 功能 |
| 2026-12-22 | v1.99 | REQ-ASSIST-001、API-ASSIST-001 | 读数据验收后修正：店铺数据换中文键并写清账户健康评级，空数据写明没有，开场白和写成正文的工具调用不进回答 | 功能 |
| 2026-12-21 | v1.98 | REQ-ASSIST-001、API-ASSIST-001 | 助手加「读数据」工具，成员在页面上看得到的数据都按同样的权限读得到；页面快照读图表并等页面加载完，全部工具每页都给 | 功能 |
| 2026-12-22 | v1.97 | REQ-SHOP-006、REQ-DASH-001、REQ-MOCK-001、ENT-Shop、API-SHOP-008、API-DASH-001、PAGE-DASHBOARD、PAGE-SHOPS | 存下 Shopee 店铺表现七项与 TikTok 转化率、客服成交额，看板和店铺页显示，Shopee 指标改按编号取 | 功能 |
| 2026-12-22 | v1.96 | REQ-AI-004 | 按真模型试题收紧补充规则：订单状态不照抄状态码、不自估时效，图片故障不判断正常与否、转人工不提退换 | 缺陷修复 |
| 2026-12-21 | v1.95 | FLOW-AI-DRAFT、FLOW-AI-GENERATE、REQ-AI-004、REQ-RCP-001、ENT-ShopReception、API-RCP-001、API-RCP-002、API-MOCK-004、API-MOCK-008、PAGE-RECEPTION | 每家店可开「AI 读图片和卡片」：只发商品卡、订单卡、图片先等 90 秒再由 AI 出稿，表情不处理，视频照旧转人工 | 功能 |
| 2026-12-21 | v1.94 | PAGE-ASSIST | 助手回答改用 Streamdown 渲染：加引用块、可复制的代码块、嵌套列表，流式时半截标记先压住 | 界面 |
| 2026-12-21 | v1.93 | REQ-OPS-002、PAGE-VOC | 买家之声详情加第一步建议，产品详情带功能、需求与竞品，纠错可撤销，页上写出推送规则 | 界面 |
| 2026-12-21 | v1.92 | REQ-ASSIST-001、ENT-AssistantAttachment、API-ASSIST-001、API-ASSIST-003、API-ASSIST-004、API-ASSIST-007、API-ASSIST-008、API-ASSIST-009、PAGE-ASSIST | 助手能附图片和文件，图片交给模型看、文件提取文字；按钮、标题与头像换成线性标志 | 功能 |
| 2026-12-21 | v1.91 | FLOW-ASSIST、REQ-ASSIST-001、ENT-AssistantChat、ENT-AssistantMessage、ENT-AssistantUsage、API-ASSIST-001、API-ASSIST-002、API-ASSIST-003、API-ASSIST-004、API-ASSIST-005、API-ASSIST-006、PAGE-ASSIST、ADR-023 | 全部角色加悬浮助手：读当前页面、用只读工具查数据，流式回答，按成员存历史，每人每天 50 次、每商户每月 3,000 次 | 功能 |
| 2026-12-21 | v1.90 | REQ-OPS-003、PAGE-WB | 工作台回复框的工具条整条移到文字区下方，发送在右下角，和常见聊天软件一致 | 界面 |
| 2026-12-21 | v1.89 | REQ-OPS-003、REQ-RCP-001、PAGE-KNOWLEDGE、PAGE-DASHBOARD、PAGE-SETTINGS、PAGE-RECEPTION-PROMPTS、PAGE-SEARCH、PAGE-BILLING | 界面精修：暗色主按钮用品牌蓝，图表统一用 Shopilot 六色色板；知识库七个页签（资料、测试问答并入）；统计条去图标；窄屏设置用下拉切换分组；提示词按阶段切换；搜索结果页带搜索框；套餐页店铺超限显示「超出 N 家」（只提示不拦截）；接待模式界面用中文叫法 | 界面 |
| 2026-12-21 | v1.88 | REQ-OPS-002、API-VOC-036、API-VOC-038、PAGE-VOC | 提问能对比两段时间、按比前一段的倍数排、按使用场景筛选，「担心什么」按提到的顾虑排；周简报脚注写生成时刻 | 功能 |
| 2026-12-21 | v1.87 | REQ-OPS-002、API-VOC-001、API-VOC-026、API-VOC-036、PAGE-VOC | 原话列表按行键直接查，类别行提示下面的突增格子，影响带多出的售后单，周简报带近 8 周走势 | 功能 |
| 2026-12-21 | v1.86 | REQ-OPS-002、PAGE-VOC、PAGE-VOC-SHARE、PAGE-TODAY | 买家之声页改成本周、分析、跟进三个视图，下钻三层各有地址，指标名可点开口径 | 界面 |
| 2026-12-21 | v1.85 | REQ-OPS-002、API-VOC-008、API-VOC-036、API-VOC-037、API-VOC-038、API-VOC-039 | 买家之声加周简报和中文提问：数由程序算，模型只写话或只出查询意图，另记 AI 用量与限额 | 功能 |
| 2026-12-21 | v1.84 | REQ-OPS-002、ENT-VocItem、ENT-VocItemEvent、ENT-VocTeamContact、ENT-VocAnnotation、API-VOC-001、API-VOC-026、API-VOC-027、API-VOC-028、API-VOC-029、API-VOC-030、API-VOC-031、API-VOC-032、API-VOC-033、API-VOC-034、API-VOC-035、API-NAV-001、API-DASH-008、INV-VOC-001 | 买家之声的数带口径与可靠程度并估影响，突增变成有人跟、会回看的事项 | 功能 |
| 2026-12-21 | v1.83 | REQ-GUIDE-001、PAGE-GUIDE | 新手指南要真实操作的步目标保持可点、卡片按钮为「先不做」，清单项写明打勾条件 | 界面 |
| 2026-12-21 | v1.82 | REQ-OPS-003、PAGE-WB | 界面切换加过渡：底部导航与子页按方向交叉淡入，选中标记滑动，加载占位淡出，浮层从触发位置开合 | 界面 |
| 2026-12-21 | v1.81 | REQ-OPS-003 | 全站版式统一：两级间距、分隔由弱到强、不框套框、属性两三列、次要操作收进更多、+N 与中间省略 | 界面 |
| 2026-12-20 | v1.80 | FLOW-GUIDE、REQ-GUIDE-001、ENT-MemberGuide、API-GUIDE-001、API-GUIDE-002、PAGE-GUIDE | 员工新手指南：六项清单按真实记录打勾，每项可带去对应位置，进度存在成员身份上，上线前已有的成员默认不弹 | 功能 |
| 2026-12-20 | v1.79 | REQ-OPS-001、PAGE-QUALITY、API-QA-002、API-QA-006、API-QA-016 | 每个结束的会话段都做一次 AI 初判，拿不准的进重点抽查，概览显示没抽到的不合格与用量 | 功能 |
| 2026-12-20 | v1.78 | REQ-OPS-002、ENT-Order、ENT-FeishuIntegration、API-SET-017、API-SET-019、API-VOC-001、PAGE-VOC | 订单存真实发货时间并可回填，问题率分母按发货那天计；每周一飞书突增汇总卡改为商户开关，默认关 | 功能 |
| 2026-12-20 | v1.77 | REQ-OPS-002 | 判断买家要的功能「做不到」时也对照买家在问的产品档案，档案写明没有才标，没写到的仍按买家问有没有 | 功能 |
| 2026-12-20 | v1.76 | REQ-OPS-002、API-VOC-008、API-VOC-010、API-VOC-023、API-VOC-024、API-VOC-025、PAGE-VOC | 跟踪专题加功能口碑、买家想要的与竞品，突增详情与格子抽屉按产品拆二级，每月 1 日出上个月的月报并可分享 | 功能 |
| 2026-12-20 | v1.75 | FLOW-KB-INGEST、FLOW-KB-MANAGE、FLOW-PRODUCT-DICT、FLOW-KB-QA、FLOW-KB-QA-REVIEW、FLOW-KB-CARD、FLOW-KB-CARD-EDIT、FLOW-KB-LEARN、FLOW-KB-LEARN-REVIEW、FLOW-KB-QA-VARIANT、FLOW-KB-QUICK、REQ-KB-011、REQ-KB-013、REQ-KB-016、REQ-KB-017、REQ-KB-018、REQ-KB-019、REQ-CONV-009、RULE-KB-006、RULE-KB-010、RULE-KB-011、RULE-KB-012、PAGE-KNOWLEDGE、API-KB-048、API-KB-049、API-KB-050、API-KB-051、API-KB-052、API-KB-053、API-KB-054 | 学习任务交客服确认并抽查，客服补语言版本，快捷回复分三级范围，产品带档案，卡步骤加话术，同题限同店合成 | 功能 |
| 2026-12-20 | v1.74 | REQ-OPS-002、API-VOC-008、API-VOC-020、PAGE-VOC | 二级与需求、竞品接进产品页统计卡、突增专题「集中在哪」、汇总分享和原文标签，确认突增交质检加抽，纠错示例改由买家之声提供 | 功能 |
| 2026-12-20 | v1.73 | REQ-OPS-001、PAGE-QUALITY、API-NAV-001、API-QA-001、API-QA-002、API-QA-003、API-QA-004、API-QA-005、API-QA-006、API-QA-007、API-QA-008、API-QA-009、API-QA-010、API-QA-011、API-QA-012、API-QA-013、API-QA-014、API-QA-015 | 质检按周抽，规则全量检查可辅导关闭，复核后自动出学习任务、问题清单与通知 | 功能 |
| 2026-12-20 | v1.72 | REQ-OPS-002、REQ-DASH-002、ENT-IssueSubcategory、ENT-VocFeature、ENT-VocNeed、ENT-VocCompetitor、ENT-IssueReextractRun、API-VOC-001、API-VOC-020、API-VOC-021、API-VOC-022 | 问题提取一次抽出二级、客户诉求、功能口碑、买家要的功能与竞品，纠错可改二级并回灌提取，旧段可分批重提取 | 功能 |
| 2026-12-20 | v1.71 | FLOW-VOC、REQ-OPS-002、API-VOC-001、API-VOC-002、API-VOC-003、API-VOC-004、API-VOC-005、API-VOC-006、API-VOC-007、API-VOC-008、API-VOC-009、API-VOC-010、API-DASH-008、API-NAV-001、PAGE-VOC、PAGE-VOC-SHARE、REQ-SET-002、REQ-DASH-005 | 买家之声改按每千单发货判突增，突增交给负责团队，可出专题、带遮蔽原话分享并每周一推送 | 功能 |
| 2026-12-20 | v1.70 | FLOW-PRODUCT-DICT、FLOW-AI-DRAFT、FLOW-AI-GENERATE、FLOW-AI-CARD、FLOW-WB-PRODUCT、FLOW-DASHBOARD、API-CONV-004、API-CONV-007、API-CONV-015、API-SET-024、API-DASH-001 | 非功能需求补四条容错供失败分支引用，认领、发消息、重发与飞书测试卡按代码补齐错误，两处疑似缺陷记为待确认 | 文档 |
| 2026-12-20 | v1.69 | FLOW-KB-CARD、FLOW-KB-CARD-EDIT、FLOW-KB-LEARN、FLOW-KB-LEARN-REVIEW、FLOW-KB-CARD-REVIEW、FLOW-AI-QUALITY、FLOW-AI-DRAFT、FLOW-AI-GENERATE、FLOW-FEISHU-CARD、FLOW-FEISHU-CLAIM、FLOW-WB-MEDIA、FLOW-WB-MEDIA-SEND、FLOW-DRAFT-COMPARE、RULE-KB-003、RULE-KB-004、RULE-KB-005、RULE-KB-006、RULE-KB-007、REQ-CONV-013 | 分支过多的六张链路卡按步骤拆成前后两张，会话学习的诊断拆成三步，改卡、学习任务审核与发图片视频补上校验失败或卡已满的分支 | 文档 |
| 2026-12-20 | v1.68 | FLOW-AI-DRAFT、FLOW-WB-MEDIA、FLOW-WB-PRETRANSLATE | 出稿、发图片视频和预翻译三条链路里分支过多的步骤各拆成两步，后续步骤顺延 | 文档 |
| 2026-12-20 | v1.67 | FLOW-KB-INGEST、FLOW-KB-MANAGE、FLOW-PRODUCT-DICT、FLOW-KB-QA、FLOW-KB-QA-REVIEW、FLOW-KB-CARD、FLOW-KB-CARD-REVIEW、FLOW-AI-DRAFT、FLOW-AI-CARD、FLOW-FEISHU-CARD、FLOW-WB-PRODUCT、FLOW-WB-MEDIA、FLOW-WB-PRETRANSLATE、FLOW-TICKET-FORWARD、FLOW-DRAFT-COMPARE、FLOW-TODAY、API-KB-023、API-CONV-012、API-DASH-001、API-DASH-006 | 按代码列出链路用到的 69 个接口会返回的错误，链路卡补上对应分支，纠正两处删除接口误写的幂等和翻译超时的错误类型 | 文档 |
| 2026-12-20 | v1.66 | FLOW-KB-INGEST、FLOW-KB-MANAGE、FLOW-KB-QA、FLOW-KB-QA-REVIEW、FLOW-KB-LEARN、FLOW-KB-CARD-REVIEW、FLOW-AI-DRAFT、FLOW-FEISHU-CARD | 链路卡的失败与并发分支补上指向非功能需求和竞态表的依据，非功能需求补资料入库与删除重试两条，竞态表补改卡期间卡被下架一条 | 文档 |
| 2026-12-16 | v1.65 | FLOW-PRODUCT-DICT、FLOW-VOC、REQ-KB-007、REQ-OPS-002、ENT-Product、ENT-ProductSkuBinding、API-KB-020、API-KB-022、API-KB-046、API-KB-047、API-VOC-001 | 买家之声按日期比较使用场景并追溯需求，关联商品时分清产品、颜色和系列 | 功能、缺陷修复 |
| 2026-12-16 | v1.64 | FLOW-PRODUCT-DICT、FLOW-AI-DRAFT、REQ-KB-007、REQ-OPS-002、API-KB-046、API-KB-047、API-VOC-001、ENT-ProductSkuBinding | 管理员把店铺卖家 SKU 关联到已有产品，买家之声重算历史并解释未识别的原因 | 功能、缺陷修复 |
| 2026-12-16 | v1.63 | REQ-OPS-003、REQ-OPS-001、REQ-KB-009、REQ-CONV-003、REQ-SET-001、REQ-DASH-001、FLOW-WB-PRODUCT | 工作区突出买家与复核依据，设置与指标按组呈现，商品栏说明会话结束后仅可查看 | 界面 |
| 2026-12-16 | v1.62 | REQ-OPS-001、REQ-KB-009、REQ-CONV-005、REQ-OPS-003 | 质检原文和复核区并排时等高，知识库审核操作靠近依据，窄屏图例、数字、弹窗与草稿按钮留足空间 | 界面 |
| 2026-12-16 | v1.61 | FLOW-WB-PRODUCT、PAGE-WB、PAGE-SETTINGS、REQ-OPS-003 | 工作台与知识库就地切换页签，商户设置提前准备可访问的页面和资料，订单与工单筛选不等页面重新打开 | 界面 |
| 2026-12-16 | v1.60 | PAGE-LOGIN、PAGE-SIGNUP | 登录与注册往返时立即回应点击，卡片随表单平滑展开或收起 | 界面 |
| 2026-12-15 | v1.59 | PAGE-SITE、PAGE-LOGIN、PAGE-SIGNUP、PAGE-WB、REQ-OPS-003、FLOW-QUALITY、FLOW-VOC、FLOW-WB-PRETRANSLATE | 登录和注册共用表单样式，工作区沿用 Ofcourt 后台主题，浮层退出时保留内容，预翻译失败后可以直接重试 | 界面 |
| 2026-12-15 | v1.58 | PAGE-SITE、PAGE-LOGIN | 官网用滚动演示跨店对话，登录和两步验证共用居中表单 | 界面 |
| 2026-12-15 | v1.57 | PAGE-SITE、REQ-SITE-001 | 访客在首屏看买家问题的译文，进入工作台示例继续处理同一条会话 | 功能 |
| 2026-12-15 | v1.56 | REQ-OPS-003、REQ-SEARCH-001 | 会话栏完整显示 18 位单号，强制配色下保留待办和未读标记 | 功能 |
| 2026-12-15 | v1.55 | FLOW-SEARCH、REQ-SEARCH-001、REQ-OPS-003、API-SEARCH-001 | 会话栏按买家名和订单号跨分组查找，未聊过的买家可打开订单 | 功能 |
| 2026-12-15 | v1.54 | FLOW-NAV、REQ-OPS-003、REQ-ORD-003、REQ-ORD-006 | 工作区导航采用后台浅彩色，工单和订单的数字对齐，开票入口放在订单标题旁 | 功能 |
| 2026-12-15 | v1.53 | REQ-SHOP-013、REQ-OPS-003 | 普通 Shopee 店初次回补只接收接入前的消息，工作台分组数量随筛选更新 | 功能 |
| 2026-12-15 | v1.52 | FLOW-NAV、REQ-OPS-003、PAGE-WB、REQ-SITE-001 | 官网和工作区统一使用 affectUI Clean，手机底栏保留常用入口，分组与筛选紧邻列表 | 功能 |
| 2026-12-15 | v1.51 | REQ-CONV-008、API-CONV-021 | Shopee 新消息与查看的历史对话优先显示 DeepSeek 译文 | 功能 |
| 2026-12-15 | v1.50 | FLOW-SITE、REQ-SITE-001、PAGE-SITE、FLOW-AI-DRAFT、REQ-KB-006、FLOW-QUALITY、FLOW-VOC、FLOW-NAV、REQ-OPS-001、REQ-OPS-002、REQ-OPS-003 | 官网开放注册，底栏切换模块，按实际会话复核质检与买家反馈，出稿前由 Jev 判分 | 功能 |
| 2026-12-14 | v1.49 | ROLE-Admin、ROLE-Lead、ROLE-Agent、ENT-EmailOutbox | 增加链路导航，区分开发与生产环境，校准权限表和历史资料入口 | 文档 |
| 2026-12-02 | v1.48 | FLOW-TODAY、PAGE-TODAY、REQ-DASH-004 | 今日看板入口暂不开放：侧栏不显示，登录后全部进工作台，`/today` 仍可直接打开（Vin 定） | 功能、拍板 |
| 2026-12-01 | v1.47 | FLOW-KB-QA、FLOW-KB-QA-REVIEW、FLOW-AI-DRAFT、FLOW-KB-CARD、RULE-KB-009、ENT-KnowledgeQa、ENT-ExperienceCard、API-AUTH-006、API-KB-012、API-KB-013、API-KB-014、API-KB-015、API-KB-016、API-KB-018、API-KB-029、API-KB-030、API-KB-031、PAGE-RECEPTION-KB、PAGE-RECEPTION-PROMPTS、REQ-CONV-009 | 问答回复可加其他语言版本，可选语言按已接入店铺的站点定，快捷回复同一规则，步骤回复范本改由问答承担（Vin 定） | 功能 |
| 2026-12-01 | v1.46 | FLOW-KB-CARD、FLOW-AI-CARD、FLOW-KB-LEARN、FLOW-KB-CARD-REVIEW、RULE-KB-008、ENT-ExperienceCard、ENT-CardVersion、API-KB-029、API-KB-031、PAGE-RECEPTION-KB | 经验卡改版实现（卡包、每步问答、调用成功率、详情流程图与 AI 改卡对比），步骤回复范本推迟 | 功能 |
| 2026-12-01 | v1.45 | PAGE-WB、REQ-CONV-002、REQ-CONV-005 | 窄屏分组标签改为待认领、我处理中、AI 草稿、已结束；手机输入框图标挪到文字上方（Vin 定） | 功能 |
| 2026-12-01 | v1.44 | FLOW-KB-CARD、FLOW-AI-CARD、FLOW-KB-LEARN、FLOW-KB-CARD-REVIEW、RULE-KB-008、ENT-ExperienceCard、ENT-CardVersion、API-KB-029、API-KB-030、API-KB-031、API-KB-032、PAGE-RECEPTION-KB、Q-KB-CARD-1 | 经验卡改卡包带近 30 天成功率，详情画流程图，问答挂每步，AI 改卡写原因好处并排对比，已有整卡问答迁到第 1 步 | 功能、拍板 |
| 2026-12-01 | v1.43 | PAGE-WB、REQ-CONV-002 | 手机与平板宽度下会话列表顶部加分组标签、标题写明当前分组（源自缺陷：手机上看不出当前分组，Vin 定） | 缺陷修复 |
| 2026-12-01 | v1.43 | PAGE-WB、REQ-CONV-003 | 对话栏顶部按钮放不下时整排换到买家名下一行（源自缺陷：手机上顶部按钮超出屏幕，Vin 定） | 缺陷修复 |
| 2026-12-01 | v1.42 | FLOW-DASHBOARD、REQ-DASH-005、API-DASH-001、API-DASH-002、API-DASH-007、PAGE-DASHBOARD | 数据页链路标注为部分实现：8 页签、店铺筛选与新图表排第二批，当前只完成改名 | 文档 |
| 2026-11-30 | v1.42 | FLOW-TODAY、API-DASH-008、API-DASH-009、Q-TODAY-1 | 今日看板与考核目标线实现；Q-TODAY-1 定为只预填 Shopee 12 小时回复率下限 | 功能、拍板 |
| 2026-11-30 | v1.41 | FLOW-TODAY、REQ-DASH-004、REQ-DASH-006、ENT-AssessmentTarget、API-DASH-008、API-DASH-009、PAGE-TODAY、EVT:assessment_target_updated | 新增今日看板（按角色看今日与本月待办、简报、店铺、指标与 AI 动态）与考核目标线设置 | 功能 |
| 2026-11-30 | v1.41 | FLOW-DASHBOARD、REQ-DASH-005、API-DASH-001、API-DASH-002、API-DASH-007、PAGE-DASHBOARD | 原看板改名数据页并拆成 8 个主题页签，新增店铺筛选、按店对比、首响分布、热力图与审核积压 | 功能 |
| 2026-11-30 | v1.41 | ENT-AssessmentTarget、API-DASH-008 | 用户签字：考核目标线按 §9.8 结构新建 assessment_target 表；员工可看本人今日看板 | 文档 |
| 2026-11-28 | v1.40 | FLOW-AI-DRAFT、FLOW-AI-CARD、FLOW-KB-INGEST、FLOW-KB-TEST、REQ-KB-006、RULE-KB-002、API-KB-012、API-MOCK-010、ADR-014、ADR-016、ADR-022 | 出稿资料检索改在库内（bge-m3 向量加关键词 RRF 融合），分块入库算向量并补扫，AI Search 只管解析切块 | 功能 |
| 2026-11-28 | v1.40 | FLOW-AI-DRAFT | 验收场景「提示词版本与护栏」改为护栏之后只有本次回复语言一行，与 v1.22 的语言行一致 | 文档 |
| 2026-11-28 | v1.39 | REQ-KB-013、REQ-KB-014、FLOW-KB-LEARN、FLOW-KB-CARD-REVIEW | 同一学习任务里对同一段对话的多次模拟出稿只改写、检索资料与问题向量化一次，之后复用 | 功能 |
| 2026-11-28 | v1.38 | REQ-CONV-017、API-CONV-020、PAGE-WB、FLOW-WB-HANDLE | 工作台新增会话内搜索，可搜含未加载历史的全部消息并按时间跳转高亮 | 功能 |
| 2026-11-28 | v1.38 | PAGE-WB | 对话时间线连续同方消息成组显示，日期分隔按商户时区写今天、昨天与星期 | 功能 |
| 2026-11-28 | v1.38 | PAGE-WB | 离开对话底部时右下角显示回到最新按钮，带新到消息计数 | 功能 |
| 2026-11-28 | v1.38 | PAGE-WB | 文字消息里的网址可直接点击并在新标签打开 | 功能 |
| 2026-11-28 | v1.38 | PAGE-WB、API-CONV-002 | 滚到时间线顶部附近时自动加载更早消息，保留按钮供键盘操作 | 功能 |
| 2026-11-28 | v1.38 | FLOW-WB-MEDIA、PAGE-WB | 支持将图片或视频拖入对话栏添加到附件条，不可发送时不接收 | 功能 |
| 2026-11-28 | v1.38 | PAGE-WB | 会话列表为有未发回复的非当前会话在预览行标「草稿：」 | 功能 |
| 2026-11-28 | v1.38 | REQ-CONV-003、REQ-CONV-004、REQ-CONV-008、REQ-AI-003 | 接待会话的四条存量需求改成一句话，细则移到需求补充说明 | 文档 |
| 2026-11-04 | v1.37 | FLOW-KB-LEARN、FLOW-KB-CARD-REVIEW、ADR-021 | 会话学习与按卡体检的 Agent 可以联网搜索，查证产品参数、功能这类事实，出稿不联网 | 功能 |
| 2026-11-04 | v1.37 | ADR-020 | Agent 用量上限里缓存命中按十分之一计，长会话的分析不再因重复读取的内容被中止 | 功能 |
| 2026-11-04 | v1.37 | FLOW-WB-PRETRANSLATE | 点发送时预翻译还在进行，就等它翻完再带上译文发送，不再让服务端重翻一遍 | 功能 |
| 2026-10-22 | v1.36 | FLOW-KB-LEARN、FLOW-KB-CARD-REVIEW、ENT-AgentRun、ENT-LearningTask、API-KB-039、PAGE-RECEPTION-KB、ADR-019 | 学习分析与按卡体检改由 Agent 先查证、自测再交回结论，审核人能看到每次分析的过程 | 功能 |
| 2026-10-22 | v1.35 | PAGE-SITE | 英文官网整页的语言标记改为英文，中文官网与产品内页面仍标中文 | 缺陷修复 |
| 2026-10-22 | v1.34 | FLOW-KB-CARD-REVIEW、FLOW-KB-CARD、FLOW-KB-LEARN、RULE-KB-007 | 评审修正：名额按审计计数，快照只取一段，超时从开始执行算 | 功能 |
| 2026-10-22 | v1.34 | REQ-KB-014、REQ-KB-015、FLOW-KB-CARD-REVIEW、FLOW-KB-LEARN、FLOW-KB-CARD、FLOW-AI-CARD、FLOW-DRAFT-COMPARE、RULE-KB-006、RULE-KB-007、INV-KB-010、ENT-LearningTask、ENT-AiQualityWeek、ENT-Merchant、API-KB-031、API-KB-038、API-KB-044、API-KB-045、API-CONV-019、PAGE-RECEPTION-KB、ADR-018 | 新增按卡定时体检与 AI 质量周指标：指标连续回落时 Agent 改卡改为先审 | 功能 |
| 2026-10-22 | v1.33 | REQ-SITE-001、FLOW-SITE、PAGE-SITE | 新增官网：没登录的访客打开首页看到产品介绍，有中文和英文两版，已登录的成员打开首页直接进工作台 | 功能 |
| 2026-10-22 | v1.32 | FLOW-KB-LEARN、FLOW-KB-CARD、FLOW-AI-CARD、ENT-LearningTask、API-KB-040、API-KB-041 | 评审修正：Agent 改卡不改适用范围且防覆盖，组长只看负责店铺的学习任务 | 功能 |
| 2026-10-21 | v1.32 | FLOW-KB-CARD、FLOW-KB-LEARN、FLOW-AI-CARD、ENT-LearningTask、API-KB-041、API-KB-043 | 三条经验卡链路按实现对齐：学习任务记审核原因，发布前须复测通过 | 功能 |
| 2026-10-21 | v1.32 | REQ-KB-013、FLOW-KB-LEARN、FLOW-DRAFT-COMPARE、RULE-KB-006、INV-KB-009、ENT-LearningTask、API-KB-038、API-KB-039、API-KB-040、API-KB-041、API-KB-042、API-KB-043、API-CONV-018、API-CONV-019 | 新增会话学习：客服与 Agent 提供素材，新卡审核复测后发布，Agent 改卡复测通过即生效 | 功能 |
| 2026-10-21 | v1.32 | REQ-KB-011、REQ-KB-012、FLOW-KB-CARD、FLOW-AI-CARD、FLOW-AI-DRAFT、FLOW-KB-QA、FLOW-PRODUCT-DICT、RULE-KB-005、INV-KB-007、INV-KB-008、ENT-ExperienceCard、ENT-CardVersion、ENT-Draft、ENT-Ticket、ADR-017、API-KB-012、API-KB-029、API-KB-030、API-KB-031、API-KB-032、API-KB-033、API-KB-034、API-KB-035、API-KB-036、API-KB-037、API-CONV-002、PAGE-RECEPTION-KB、PAGE-WB | 新增经验卡：手写即发布、留版本可回退，出稿按卡的步骤推进，分支转人工或建工单 | 功能 |
| 2026-10-21 | v1.31 | REQ-CONV-015、FLOW-WB-MEDIA、API-CONV-007 | Shopee 会话也能发 MOV 视频，后缀 .mp4、文件头是 QuickTime 的视频不再在发送时被拒 | 功能 |
| 2026-10-21 | v1.30 | REQ-CONV-015、FLOW-WB-MEDIA、API-CONV-010 | 上传视频时带上浏览器读出的宽高，时间线按真实比例显示横屏、竖屏与正方形视频；早先没有宽高的视频加载出尺寸后调整一次 | 功能 |
| 2026-10-21 | v1.29 | REQ-CONV-015、FLOW-WB-MEDIA、API-CONV-007、API-CONV-010、API-MOCK-002 | TikTok 会话可发 MP4、MOV、WebM 视频（≤ 100 MB）：后台分块传到 TikTok，再发出 | 功能 |
| 2026-10-21 | v1.28 | PAGE-WB | 悬停或按下会话行即预取，点下先显示会话头与骨架；悬停后再点到内容就绪从 0.5 秒降到 52 毫秒 | 功能 |
| 2026-10-21 | v1.27 | PAGE-WB | 侧栏切换页面整页预取，各页加载骨架；首次进入点击到地址变化从 0.4–0.8 秒降到 30–57 毫秒（本机慢网） | 功能 |
| 2026-10-21 | v1.26 | REQ-CONV-015、FLOW-WB-MEDIA | 粘贴或选择的图片、视频先放进输入框，和文字一起发：先文字，再按加入顺序逐条发，某条失败就停下 | 功能 |
| 2026-10-21 | v1.25 | API-KB-017 | 删除问答不幂等：已删除的再删返回 404，按实现改正 | 文档 |
| 2026-10-21 | v1.25 | REQ-DASH-003、FLOW-DRAFT-COMPARE、ENT-DraftReview、API-DASH-001、API-DASH-007、PAGE-DASHBOARD | 新增 AI 草稿与人工回复对比：每 10 分钟比一轮，看板给影子回复一致率与修改分类 | 功能 |
| 2026-10-21 | v1.25 | PAGE-RECEPTION-KB、FLOW-AI-DRAFT | 知识库页改成问答、待审核、资料、产品、测试问答五个页签，依据链到问答编辑 | 功能 |
| 2026-10-21 | v1.25 | REQ-KB-007、FLOW-PRODUCT-DICT、INV-KB-005、ENT-Product、ENT-ProductListing、API-KB-020、API-KB-021、API-KB-022、API-KB-023、API-KB-024、API-KB-025 | 新增产品清单：物料编码对应官方名称，平台商品按卖家 SKU 自动对上产品 | 功能 |
| 2026-10-21 | v1.25 | REQ-KB-007、ENT-Order | 订单商品补存卖家 SKU，用来识别买家问的是哪个产品 | 功能 |
| 2026-10-21 | v1.25 | REQ-KB-008、FLOW-KB-QA、INV-KB-006、ENT-KnowledgeQa、API-KB-013、API-KB-014、API-KB-015、API-KB-016、API-KB-017、API-KB-026、API-KB-027 | 新增问答：管理员与组长手写问答，保存即发布，可下架、恢复与删除 | 功能 |
| 2026-10-21 | v1.25 | REQ-KB-009、FLOW-KB-QA-REVIEW、ENT-KnowledgeDocument、API-KB-028、API-KB-018、API-KB-019、API-KB-001 | 资料可交给 AI 整理成问答候选，审核通过才发布 | 功能 |
| 2026-10-21 | v1.25 | REQ-KB-010、REQ-KB-005、FLOW-AI-DRAFT、FLOW-KB-TEST、RULE-KB-004、INV-KB-004、API-KB-012、API-CONV-002、ENT-Draft、ADR-016 | 出稿与测试问答先检索已发布问答，旧资料照常并行检索 | 功能 |
| 2026-10-21 | v1.24 | REQ-CONV-016、FLOW-WB-PRETRANSLATE、API-CONV-007、API-CONV-012 | 客服停止输入后先预翻译，工具栏显示「将发送」译文，发送时直接用预译文，不再等翻译 | 功能 |
| 2026-10-21 | v1.24 | REQ-SHOP-006、API-ORD-003 | TikTok 读接口按应用、店铺、接口排队，被限流时退避后重试一次，店铺指标与订单同步少被限流打断 | 功能 |
| 2026-10-20 | v1.23 | REQ-CONV-013、FLOW-AI-DRAFT、FLOW-FEISHU-CARD、ENT-Message | Shopee 常见问题记录拉回买家与商店 AI 助手的对话，工作台折叠显示，出稿与飞书卡片可见 | 功能 |
| 2026-10-20 | v1.23 | REQ-CONV-013 | 常见问题记录先于会话建立到达时不再丢弃，改为稍后补拉入库 | 缺陷修复 |
| 2026-10-20 | v1.23 | REQ-CONV-014、REQ-CONV-005、FLOW-WB-PRODUCT、API-CONV-017、API-CONV-007、PAGE-WB、PAGE-WB-CARDS | 工作台右栏新增「商品」页签，搜索本店在售商品发商品卡，Shopee 店还可发链接 | 功能 |
| 2026-10-20 | v1.23 | REQ-TKT-006、FLOW-TICKET-FORWARD、API-TKT-009、API-TKT-010、ENT-FeishuDelivery、ENT-TicketEvent、PAGE-TICKET、PAGE-TICKET-FEISHU | 工单详情可一键转发到飞书群，卡片带订单、异常、商品与卖家后台链接 | 功能 |
| 2026-10-20 | v1.23 | PAGE-TICKET | 工单页平台状态与物流异常说明显示中文；带商户参数打开时先切到该商户 | 功能 |
| 2026-10-20 | v1.23 | REQ-CONV-015、FLOW-WB-MEDIA、API-CONV-010、API-CONV-007、ENT-Message | 输入框可粘贴图片与视频，确认后逐个发出；Shopee 会话可发 MP4 视频 | 功能 |
| 2026-10-20 | v1.23 | REQ-CONV-009、API-CONV-014、API-RCP-008、API-RCP-009 | 快捷回复可加多语言版本，插入时按会话发送语言选版本并改为不翻译 | 功能 |
| 2026-10-20 | v1.23 | REQ-DASH-001、API-DASH-001 | 看板范围改成预设加自定义起止日，最长 180 天，默认本月 | 功能 |
| 2026-10-20 | v1.23 | REQ-DASH-001、API-DASH-001 | 人工首响改按平均，新增 12 小时回复率，总体与按人都有 | 功能 |
| 2026-10-20 | v1.23 | REQ-DASH-001、API-DASH-001、API-TEAM-001 | 工作时间外开始、上班前已回复的段不再以 0 秒计入首响 | 缺陷修复 |
| 2026-10-20 | v1.23 | REQ-DASH-002、FLOW-DASHBOARD、API-DASH-001、API-DASH-002、API-DASH-003、API-DASH-004、API-DASH-005、API-DASH-006、ENT-IssueCategory、ENT-Segment | 看板新增问题提取：AI 给会话段写一句问题并归类，与转人工原因并成一块面板 | 功能 |
| 2026-10-17 | v1.22 | FLOW-AI-DRAFT、REQ-AI-002 | AI 回复的语言按买家最近一条文字消息定，品牌语气、提示词与资料是中文也不改变；判不出时用店铺站点的默认语言 | 缺陷修复 |
| 2026-10-17 | v1.22 | FLOW-AI-DRAFT、REQ-AI-001 | 买家停手 6 秒才出稿，连发的几条按最后一条出；影子模式下最后一条是图片、商品卡等非文字时不出影子回复 | 功能 |
| 2026-10-17 | v1.22 | FLOW-AI-DRAFT、REQ-KB-006 | 混合检索每路等 5 秒（原 8 秒），超时立即改纯向量重试 | 功能 |
| 2026-10-17 | v1.22 | FLOW-AI-DRAFT、REQ-AI-001 | 影子模式的会话段开头是图片、商品卡时，买家后到的第一句文字照常出影子回复，每段只出一份 | 功能 |
| 2026-10-17 | v1.22 | REQ-AI-002 | DeepSeek 每次调用记一行日志：用途、模型、耗时、token 数、成败与错误类别 | 功能 |
| 2026-10-17 | v1.21 | REQ-DASH-001、API-DASH-001、API-TEAM-001、API-BILL-001、ENT-Segment | 看板的 AI 独立解决率与转人工率只算 AI 接待的段，影子与未开 AI 的段不进分母 | 功能 |
| 2026-10-17 | v1.21 | REQ-DASH-001、API-DASH-001、API-TEAM-001、ENT-Segment | 人工首响只累计工作时段，算进平台后台回复，转人工前 AI 已回过买家的段从转人工时刻起算 | 功能 |
| 2026-10-17 | v1.21 | REQ-DASH-001、API-DASH-001 | 每日去向拆成 Shopilot 回复与平台后台回复，草稿面板加影子回复数，无截止时间的工单单列、不进按时率 | 功能 |
| 2026-10-16 | v1.20 | FLOW-AI-DRAFT、REQ-KB-006 | 买家只发图片或商品卡时不再用空查询检索知识库；改写也没给出问题时不检索，按没检索到资料出稿 | 缺陷修复 |
| 2026-10-16 | v1.20 | REQ-SHOP-006、API-SHOP-008、PAGE-SHOPS、PAGE-ORDERS | Shopee 推送没订阅到 Shopilot 时店铺页标需处理并给「重新校验」入口，订单页提示直接链过去 | 缺陷修复 |
| 2026-10-16 | v1.20 | REQ-SHOP-006、PAGE-SHOPS | 店铺页回复率图表在窄屏上横轴文字不再重叠：放不下时只写站点，平台看图例 | 缺陷修复 |
| 2026-10-16 | v1.20 | API-ORD-008 | 已结束的售后单取拒绝原因直接返回 409，不再去问平台 | 缺陷修复 |
| 2026-10-16 | v1.19 | REQ-CONV-001、ENT-Conversation、ENT-InboundEvent、API-MOCK-004 | Shopee 卖家后台的回复补拉进会话：收到「会话已回复」通知后补拉，后台回复转平台后台处理；店铺自动回复与本方回复不算 | 缺陷修复 |
| 2026-10-16 | v1.18 | REQ-CONV-002、API-CONV-001、API-NAV-001、PAGE-WB、ENT-Conversation | 平台后台处理、没有处理人的会话列进「他人处理中」并标「平台后台」，员工也能看到 | 缺陷修复 |
| 2026-10-16 | v1.18 | PAGE-WB | TikTok 常见的英文系统提示在时间线显示中文，可点开看平台原文 | 缺陷修复 |
| 2026-10-16 | v1.15 | REQ-CONV-012、API-CONV-016、PAGE-WB、ENT-Conversation、FLOW-FEISHU-CARD、INV-FEISHU-001、INV-FEISHU-003、ENT-FeishuDelivery | 处理人可以取消认领，把会话放回待认领，飞书群再收到一张待认领卡 | 功能 |
| 2026-10-16 | v1.15 | REQ-AI-007、FLOW-AI-DRAFT、API-CONV-002、ENT-Draft | 影子回复下方显示中文译文，可一键复制原文 | 功能 |
| 2026-10-16 | v1.13 | API-TEAM-001 | 团队页的人工首响中位与看板同口径，只算工作时间内开始的会话段 | 缺陷修复 |
| 2026-10-16 | v1.13 | API-CONV-001、API-CONV-002、API-NAV-001、ADR-007 | 工作台刷新加快：列表 3 秒、打开的会话 2 秒、侧栏计数 10 秒刷新一次（原 10、4、30 秒） | 缺陷修复 |
| 2026-10-16 | v1.13 | API-CONV-004、PAGE-WB、ENT-Conversation | 平台后台有人回复过的会话可在 Shopilot 认领接手，员工也能打开 | 缺陷修复 |
| 2026-10-16 | v1.13 | FLOW-FEISHU-CARD、REQ-FEISHU-005、API-MOCK-011 | 测试轮发现的两处修复：卡片里的中文消息不再挂平台机翻的译文；开发发件箱能显示测试卡片里上传的图片 | 缺陷修复 |
| 2026-10-16 | v1.13 | FLOW-FEISHU-SETUP、FLOW-FEISHU-CARD、FLOW-AI-DRAFT、FLOW-MOCK、REQ-FEISHU-001、REQ-FEISHU-002、REQ-FEISHU-003、REQ-FEISHU-004、REQ-FEISHU-005、REQ-FEISHU-006、REQ-MOCK-004、API-SET-017、API-SET-018、API-SET-019、API-SET-020、API-SET-021、API-SET-022、API-SET-023、API-SET-024、API-MOCK-011、ENT-FeishuIntegration、ENT-FeishuTarget、ENT-FeishuDelivery、INV-FEISHU-001、INV-FEISHU-002、ADR-015 | 新增飞书群推送：会话待认领或超时时往商户的飞书群发卡片，点卡片上的认领直达工作台 | 功能 |
| 2026-10-16 | v1.13 | REQ-MOCK-001、REQ-MOCK-002、REQ-MOCK-003 | 模拟平台的三条需求改成一句话，细则移到需求补充说明 | 文档 |
| 2026-10-16 | v1.13 | API-CONV-004 | 认领接口可以不带版本号，员工从飞书卡片进来看不到同事的会话时，靠它得知谁已认领 | 功能 |
| 2026-10-16 | v1.13 | REQ-AUTH-005 | 商户要求两步验证时，开启后回到原来要去的页面，不再一律回工作台 | 功能 |
| 2026-10-16 | v1.12 | FLOW-KB-INGEST | 入库补扫按资料最近一次更新计时，排队中改分类、站点或开关会重新计 10 分钟 | 文档 |
| 2026-10-15 | v1.12 | FLOW-KB-INGEST、FLOW-KB-MANAGE、FLOW-KB-TEST、FLOW-AI-DRAFT、API-KB-001、API-KB-005、API-KB-006、API-KB-007、API-KB-009、API-KB-010、API-KB-011、API-KB-012、API-MOCK-010、EVT:knowledge_updated、EVT:knowledge_reparsed、EVT:knowledge_category_created、EVT:knowledge_category_renamed、EVT:knowledge_category_deleted | 知识库按实现对齐：索引完成判定、补扫、检索报错也重试、测试问答的店铺与限流、依据怎么点开；三条链路已实现 | 文档 |
| 2026-10-15 | v1.11 | FLOW-KB-INGEST、FLOW-KB-MANAGE | 上传、维护资料的执行者与资料状态迁移的触发者补上组长，与 knowledge.manage 一致 | 文档 |
| 2026-10-15 | v1.11 | FLOW-KB-INGEST、FLOW-KB-MANAGE、FLOW-AI-DRAFT、REQ-KB-001、REQ-KB-002、REQ-KB-003、REQ-KB-004、REQ-KB-005、REQ-KB-006、REQ-AI-001、REQ-AI-002、REQ-AI-004、REQ-AI-005、RULE-KB-001、RULE-KB-002、RULE-KB-003、INV-KB-001、INV-KB-002、INV-KB-003、INV-AI-001、ADR-014 | 新增知识库：上传资料、分类、测试问答，AI 出稿先查资料并给客服看依据，补了链路总览 | 功能、文档 |

变更记录（旧格式）：

| 日期 | 版本 | 改动 | 作者 |
| --- | --- | --- | --- |
| 2026-10-11 | v0.1 | 初稿。范围按用户 10-11 两轮回答：Next.js 全栈新写、先模拟平台、邮箱 + 密码、DeepSeek、知识库（含 AI 核验）不做、飞书不接、规模 ≤ 50 商户、整个闭环做完一次交付 | 实现会话 |
| 2026-10-11 | v1.0 | 用户回复「可以做」确认设计；影子回复按推荐做法在会话里折叠只读显示给管理员、组长（REQ-AI-001、`API-CONV-002`、11.2、§19）；ADR-002 至 ADR-010、ADR-012 随设计确认改为 Accepted | 实现会话 |
| 2026-10-11 | v1.1 | §13 视觉来源更正：标志用 Quilt 设计系统 v5 的「叠信」（原型所用），不是旧品牌包 v2 | 实现会话 |
| 2026-10-11 | v1.2 | 按测试文档派生时发现的 16 处矛盾与空白修订：OAuth `state` 与授权链接同为 5 分钟；授权失败回授权页；物流异常工单按手动类推进；员工只能结束自己的会话；阶段判定补「只有已取消或 60 天前完成的订单」与「镜像未首次同步」；新增 `PAGE-ACCOUNT-SECURITY`（两步验证、本人设备、个人偏好）；接入时检查套餐店铺上限；删去不可达的「最后一位管理员」规则；补未定义行为（授权失效发送、模型转人工原因、员工指定负责人、重复邀请、多组长、沙箱凭证）、工单类型默认值、账单开票资料快照 | 实现会话 |
| 2026-10-12 | v1.3 | §19 两个 Gherkin 跟上 v1.2（阶段判定改为「镜像尚未同步」、安全策略页不含本人设备）；§14 `/errors/expired` 补 `invalid`（含重发后作废的旧链接） | 实现会话 |
| 2026-10-14 | v1.10 | 用户要求去掉侧栏底部的出稿用量卡（展开态卡片与收起态图标）：§13 侧栏说明删去该项；`API-NAV-001` 删去 `usage` 键，用量只在 `PAGE-BILLING` 查看与加购 | 实现会话 |
| 2026-10-14 | v1.9 | RUN-005 失败项回写：会话右栏 10 秒轮询（`API-CONV-003`，与 §19「10 秒内」一致）；删除买家数据不退回出稿用量，用量页单独注明被删部分（`API-BILL-001`）；售中提示词默认正文要求写明订单号 | 实现会话 |
| 2026-10-14 | v1.8 | 全面评审后的修复回写（评审与修复记录见 [review-2026-10-13.md](https://github.com/Bearisbug/shopilot/blob/ed714b47997fca0e110b5dfb35a63724271b1b15/docs/review-2026-10-13.md)）：工作台右栏改按工作台宽度收成抽屉（REQ-CONV-003、§19）；登录两步验证可改用备用码、开启时显示二维码（`API-AUTH-008`、`PAGE-LOGIN`、`PAGE-ACCOUNT-SECURITY`）；会话内开票只能选本买家的订单，服务端校验（`API-INV-002` 409）；开票图片发到聊天后作废待审草稿（11.2）；`API-NAV-001` 的需处理店数与 /shops 同口径；改角色不清空负责店铺（`API-TEAM-007`）；新增 404 页（`PAGE-NOT-FOUND`）；工作台与售后弹层的页态（`PAGE-WB`、`PAGE-WB-INVOICE`）；§28 登记 26 条待拍板的设计提案 | 实现会话 |
| 2026-10-13 | v1.7 | 用 OBSBOT 现网 token 只读联调真实 Shopee、TikTok 后回写：平台系统消息的归一规则（§9 发送方、消息类型）；Shopee 拉取的历史消息同样带平台译文（REQ-CONV-008、§9 译文来源）；§28 风险更新读接口实测结果 | 实现会话 |
| 2026-10-12 | v1.6 | RUN-002 失败项的修复回写：并发认领的败方按角色区分（组长以上刷新为只读，员工提示「X 已认领」并回列表，§19、`PAGE-WB`）；`API-AUTH-006` 加 `active.disconnectedShops`，已断开的店留在会话、订单的店铺筛选里；`API-TEAM-001` 的「在线」须有未过期的登录会话；auto 转人工的安抚句不更新 `last_agent_at`（不清零等待）；被限频的登录尝试不记失败、不计入锁定（`API-AUTH-002`）；`API-NAV-001` 补 `team`、`done` 计数与 `shopsAttention`，非管理员不返回 `usage` 键；工单详情的「处理申请」与平台事件来源（`PAGE-TICKET`）；工作台分组计数为 0 不显示数字（`PAGE-WB`） | 实现会话 |
| 2026-10-12 | v1.5 | RUN-001 失败项的修复回写：登录时拒绝被停用的成员（`API-AUTH-002` 403 `member_disabled`）；重置密码令牌区分 `used` / `expired` / `invalid`，成功后回登录页（`API-AUTH-005`）；`API-TEAM-001` 返回结构按实现写为 `members`、`invitations`、`stats`；TikTok `RETURN_OR_REFUND_REQUEST_SUCCESS` 改为「等待平台 · 退款中」，`_COMPLETE` 才解决（11.4）；删除买家数据时订单镜像去掉买家身份，返回补 `orders`（`API-SET-009`）；Shopee 平台译文只来自推送 code 10 的 `content.translation`（REQ-CONV-008）；模拟平台：退款批准后紧接着打款到 COMPLETE，重复授权不作废旧 token（`API-MOCK-002`、`API-MOCK-003`），新增模拟商户自有系统的推送接收端 `API-MOCK-009` | 实现会话 |
| 2026-10-12 | v1.4 | 实现中定下的细节回写：时区修改立即生效（REQ-SET-001）；`API-CONV-002` 补接待时限、可回复判定、历史段与按钮权限；`API-CONV-003` 只读订单镜像；`API-CONV-007` 加 `couponTitle`；模拟平台授权页按真实平台路径、表单 303 回跳、Shopee 主账号可逐店勾选（`API-MOCK-003`），新增故障注入 `API-MOCK-007` 与 AI 替身 `API-MOCK-008`，发件箱补退信与附件（`API-MOCK-006`）；数据字典补 `connect_draft.shop_ids`、`subscription.status`、`dev_ai_stub`；作废的平台类工单不再被平台事件重建（11.4）；`/errors/duplicate` 的工单字段；商品卡本期一律置灰；§28 记实现期决定与假设；搜索分买家、消息、订单、工单四组（`API-SEARCH-001`），消息正文加 pg_trgm 索引；看板比率样本下限 10；草稿采纳率分母去掉过期与被替代 | 实现会话 |
