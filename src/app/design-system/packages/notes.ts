/* npm 包的中文说明。清单本身来自 package.json，装了新包会自动出现在页面最上面的「新加入」；在这里补一行，它就归到对应分组 */

export const GROUPS = ["框架", "界面", "图标与头像", "动效", "图表与图形", "表单与数据", "时间", "AI", "文档与文件", "服务端", "开发与测试"] as const;
export type PackageGroup = (typeof GROUPS)[number];

export const NOTES: Record<string, readonly [PackageGroup, string]> = {
  next: ["框架", "整站的框架：页面、接口、打包都由它负责"],
  react: ["框架", "写界面的基础库"],
  "react-dom": ["框架", "把 React 界面画到浏览器里"],

  "radix-ui": ["界面", "菜单、弹窗、下拉、页签等组件的行为和键盘操作，样式由我们自己写"],
  "class-variance-authority": ["界面", "管理同一个组件的多种外观，如按钮的主色和描边"],
  clsx: ["界面", "按条件拼接样式类名"],
  "tailwind-merge": ["界面", "合并重复的 Tailwind 类，后写的生效"],
  tailwindcss: ["界面", "用类名写样式的 CSS 工具，字号、间距、颜色都走它"],
  "@tailwindcss/turbopack": ["界面", "让 Next.js 的打包工具能编译 Tailwind"],
  cmdk: ["界面", "可搜索的选择列表"],
  sonner: ["界面", "页面顶部弹出的轻提示"],
  "react-day-picker": ["界面", "日期和日期范围选择器"],
  "yet-another-react-lightbox": ["界面", "点开聊天里的图片和视频，放大查看"],

  "lucide-react": ["图标与头像", "正式工作台里的线性图标"],
  "simple-icons": ["图标与头像", "TikTok、Shopee 等平台的品牌标"],
  "@dicebear/core": ["图标与头像", "按名字生成默认头像，在本地画，不联网"],
  "@dicebear/styles": ["图标与头像", "默认头像的画风，用的是 Glass"],

  motion: ["动效", "过渡动画引擎：弹窗、抽屉、菜单、提示的开合，选中标记的滑动，列表的逐行入场和筛选过渡"],
  "motion-ai": ["动效", "Motion 官方给 AI 编程工具用的安装器，网页本身不用它"],
  "tw-animate-css": ["动效", "一组现成的 CSS 进出场动画类"],

  "chart.js": ["图表与图形", "全站图表：环形图、柱状图、折线图"],
  "react-chartjs-2": ["图表与图形", "在 React 里使用 Chart.js"],
  elkjs: ["图表与图形", "给经验卡流程图自动排布节点和连线"],
  qrcode: ["图表与图形", "生成两步验证绑定用的二维码"],

  "react-hook-form": ["表单与数据", "管理表单的填写、校验和提交"],
  "@hookform/resolvers": ["表单与数据", "让表单用 zod 的规则做校验"],
  zod: ["表单与数据", "定义数据格式，前后端用同一份规则校验"],
  "@tanstack/react-query": ["表单与数据", "页面取数、缓存和自动刷新"],

  "date-fns": ["时间", "日期计算和格式化"],
  "@date-fns/tz": ["时间", "按店铺所在时区计算日期"],

  "@anthropic-ai/claude-agent-sdk": ["AI", "运行 AI 代理：多步处理任务并调用工具"],
  streamdown: ["AI", "把 AI 一边生成一边返回的 Markdown 排成正文"],
  "@streamdown/cjk": ["AI", "修正中文、日文、韩文在 AI 回答里的排版"],

  "@react-pdf/renderer": ["文档与文件", "生成 Invoice 和 Receipt 的 PDF"],
  "@hyzyla/pdfium": ["文档与文件", "读取 PDF 的文字，把页面转成图片"],
  "pdf-lib": ["文档与文件", "把长 PDF 拆成小份再处理"],
  pngjs: ["文档与文件", "读写 PNG 图片"],
  xlsx: ["文档与文件", "读取 Excel 表格"],
  fflate: ["文档与文件", "压缩和解压 zip 文件"],

  "better-auth": ["服务端", "邮箱密码登录、两步验证和登录状态"],
  "drizzle-orm": ["服务端", "用 TypeScript 读写数据库"],
  pg: ["服务端", "连接 PostgreSQL 数据库"],
  "pg-boss": ["服务端", "后台任务队列，如同步订单、定时提醒"],
  nodemailer: ["服务端", "发送邮件"],
  uuid: ["服务端", "生成不重复的编号"],

  typescript: ["开发与测试", "给代码加类型，写错时提前发现"],
  tsx: ["开发与测试", "直接运行 TypeScript 脚本"],
  "drizzle-kit": ["开发与测试", "根据表结构生成数据库升级脚本"],
  eslint: ["开发与测试", "检查代码写法"],
  "eslint-config-next": ["开发与测试", "Next.js 官方的代码检查规则"],
  vitest: ["开发与测试", "运行自动化测试"],
  "@playwright/test": ["开发与测试", "用真实浏览器检查页面"],
};
