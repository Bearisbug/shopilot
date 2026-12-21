// 助手附件在浏览器里先挑一遍（DESIGN §8「悬浮助手」附件）：类型、单个大小、数量、合计大小，挑掉的写一句话；截图换名字。
import { describe, expect, it } from "vitest";
import { ASSISTANT_ATTACH } from "@/contracts/assistant";
import { formatSize, pastedName, pickFiles } from "./pick";

const file = (name: string, size: number) => ({ name, size }) as File;

describe("助手附件：本地挑选", () => {
  it("类型不支持、单个超限：挑掉并说明，其余照收", () => {
    const r = pickFiles([file("a.xlsx", 10), file("b.exe", 10), file("c.pdf", ASSISTANT_ATTACH.fileBytes + 1)], []);
    expect(r.take.map((f) => f.name)).toEqual(["a.xlsx"]);
    expect(r.notice).toMatch(/^「b\.exe」这种文件附不了，能附的有：.+；「c\.pdf」超过 10 MB。$/);
  });

  it("数量和合计大小算上已经附了的；失败的不占合计", () => {
    const five = Array.from({ length: 5 }, (_, i) => file(`${i}.png`, 1));
    expect(pickFiles(five, [{ size: 1, status: "ready" }])).toEqual({ take: five.slice(0, 4), notice: "一次最多附 5 个。" });
    const big = ASSISTANT_ATTACH.fileBytes;
    expect(pickFiles([file("x.pdf", 1)], [{ size: big, status: "ready" }, { size: big, status: "ready" }])).toEqual({ take: [], notice: "合计不能超过 20 MB。" });
    expect(pickFiles([file("x.pdf", big)], [{ size: big, status: "ready" }, { size: big, status: "error" }]).take).toHaveLength(1);
  });

  it("剪贴板截图换成带时间的名字，别的文件名不动", () => {
    const at = new Date(2026, 11, 21, 9, 5, 7);
    expect(pastedName(file("image.png", 1), at)).toBe("截图 09-05-07.png");
    expect(pastedName(file("退货.png", 1), at)).toBe("退货.png");
  });

  it("大小写成 B、KB、MB", () => {
    expect([formatSize(900), formatSize(24_359), formatSize(3 * 1024 * 1024)]).toEqual(["900 B", "23.8 KB", "3 MB"]);
  });
});
