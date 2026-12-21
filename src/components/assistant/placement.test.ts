// 助手圆按钮的避让（DESIGN §8「悬浮助手」「位置与避让」）
import { describe, expect, it } from "vitest";
import { LAUNCHER_SIZE, placeLauncher } from "./placement";

const view = { width: 1440, height: 900 };
const S = LAUNCHER_SIZE;

describe("助手圆按钮放在哪", () => {
  it("没有要避开的：右下角、底栏之上", () => {
    expect(placeLauncher(view, 852, [])).toEqual({ left: 1440 - 24 - S, top: 852 - 12 - S });
  });

  it("新手指南清单卡在右下角：挪到卡的左边，不压住它", () => {
    const card = { left: 1056, top: 300, right: 1416, bottom: 828 };
    expect(placeLauncher(view, 852, [card])).toEqual({ left: 1056 - 12 - S, top: 852 - 12 - S });
  });

  it("手机上铺满宽度的输入框：抬到输入框上面", () => {
    const phone = { width: 390, height: 844 };
    const composer = { left: 0, top: 700, right: 390, bottom: 788 };
    expect(placeLauncher(phone, 788, [composer])).toEqual({ left: 390 - 16 - S, top: 700 - 12 - S });
  });

  it("先挪到指南左边，又碰到输入框时再抬到输入框上面", () => {
    const pill = { left: 1260, top: 790, right: 1416, bottom: 830 };
    const composer = { left: 400, top: 760, right: 1240, bottom: 852 };
    expect(placeLauncher(view, 852, [pill, composer])).toEqual({ left: 1260 - 12 - S, top: 760 - 12 - S });
  });

  it("手机上铺满整屏的抽屉：这次不显示", () => {
    const phone = { width: 390, height: 844 };
    expect(placeLauncher(phone, 788, [{ left: 0, top: 0, right: 390, bottom: 844 }])).toBeNull();
  });
});
