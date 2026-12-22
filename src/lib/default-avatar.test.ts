import { expect, test } from "vitest";
import { defaultAvatar } from "./default-avatar";

test("同名同图、首尾空格不影响、不同名不同图", () => {
  expect(defaultAvatar("Felix")).toBe(defaultAvatar(" Felix "));
  expect(defaultAvatar("Felix")).not.toBe(defaultAvatar("Aneka"));
});

test("空名字和非拉丁名字也能出图，图里不带名字", () => {
  for (const name of ["", "陈小明", "สมชาย", "a<b>&\"'"]) {
    const svg = decodeURIComponent(defaultAvatar(name).slice("data:image/svg+xml,".length));
    expect(svg).toMatch(/^<svg [^]*<\/svg>$/);
    expect(svg).not.toContain("<metadata");
    if (name) expect(svg).not.toContain(name);
  }
});
