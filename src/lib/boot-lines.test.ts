import { describe, expect, it } from "vitest";
import { BOOT_LINES, cleanLines, linesProblem, parseLines } from "./boot-lines";

describe("加载页文案", () => {
  it("去掉空行和句末句号，句中的标点留着", () => expect(cleanLines([" 一，二。 ", "", "  ", "三。。", 4])).toEqual(["一，二", "三"]));
  it("默认的几句合规，都不带句号", () => {
    expect(linesProblem(BOOT_LINES)).toBeUndefined();
    expect(cleanLines(BOOT_LINES)).toEqual(BOOT_LINES);
  });
  it("空的、太多、太长都拦下", () => {
    for (const bad of [[], Array(9).fill("一"), ["一".repeat(31)]]) expect(linesProblem(bad)).toBeTruthy();
  });
  it("存的值读不懂就用默认", () => {
    for (const bad of [undefined, "{", "{}", "[]", "[1]", JSON.stringify(["一".repeat(31)])]) expect(parseLines(bad)).toBe(BOOT_LINES);
    expect(parseLines('["甲。"]')).toEqual(["甲"]);
  });
});
