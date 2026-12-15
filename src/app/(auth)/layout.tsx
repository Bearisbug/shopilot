import { LoginStage } from "./login/login-stage";

// 认证页只留认证卡片（IA-008）：无侧栏、顶栏、页脚。登录、注册、重置密码、接受邀请、接受所有权共用同一个外壳，见 LoginStage。
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <LoginStage>{children}</LoginStage>;
}
