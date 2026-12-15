"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import * as React from "react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

export function PasswordInput({ className, ...props }: React.ComponentProps<"input">) {
  const [shown, setShown] = React.useState(false);
  return (
    <InputGroup>
      {/* Edge 自带的明文按钮与右侧小眼睛重复，隐藏自带的 */}
      <InputGroupInput {...props} type={shown ? "text" : "password"} className={cn("[&::-ms-reveal]:hidden", className)} />
      <InputGroupAddon align="inline-end">
        {/* 按下时不让按钮抢走输入框的焦点：正在输密码时点一下查看，输入框不失焦，不会提前触发失焦校验，手机软键盘也不收起。键盘 Tab 到按钮照常可用。
            触屏上命中区向外扩到 44px，图标大小不变 */}
        <InputGroupButton size="icon-xs" aria-label={shown ? "隐藏密码" : "显示密码"} aria-pressed={shown} className="pointer-coarse:before:absolute pointer-coarse:before:-inset-2.5" onMouseDown={(e) => e.preventDefault()} onClick={() => setShown((v) => !v)}>
          {shown ? <EyeOffIcon /> : <EyeIcon />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
