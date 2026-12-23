import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { defaultAvatar, readAvatarUrl, setAvatarSource } from "./default-avatar";
import { DS_DEFAULTS, springCurve } from "./ds-config";

test("theme.css 里的弹簧和 DS_DEFAULTS 是同一条", () => {
  const css = readFileSync("src/components/ds/theme.css", "utf8");
  const curve = springCurve(DS_DEFAULTS);
  expect(css).toContain(`--ds-spring: ${curve.css};`);
  expect(css).toContain(`--ds-spring-time: ${curve.ms}ms;`);
});

test("弹簧从 0 到 1，途中冲过头", () => {
  const { ease } = springCurve(DS_DEFAULTS);
  expect(ease(0)).toBe(0);
  expect(ease(1)).toBe(1);
  expect(Math.max(...Array.from({ length: 100 }, (_, i) => ease(i / 100)))).toBeGreaterThan(1.02);
});

test("DiceBear 地址：认画风和参数，9.x 的部件名也认，认不出的列出来", async () => {
  const s = await readAvatarUrl("https://api.dicebear.com/9.x/lorelei/svg?seed=Felix&size=64&eyes=variant01&backgroundColor=b6e3f4,c0aede&nope=1");
  expect(s.name).toBe("lorelei");
  expect(s.options).toEqual({ eyesVariant: ["variant01"], backgroundColor: ["#b6e3f4", "#c0aede"] });
  expect(s.ignored).toEqual(["nope"]);
});

test("不是 DiceBear 的地址、没有画风名都报错", async () => {
  await expect(readAvatarUrl("https://example.com/lorelei/svg")).rejects.toThrow("DiceBear");
  await expect(readAvatarUrl("https://api.dicebear.com/9.x/nothing/svg")).rejects.toThrow("画风");
  await expect(readAvatarUrl("lorelei")).rejects.toThrow("DiceBear");
});

test("换画风后同名头像跟着变，用回默认又变回来", async () => {
  const before = defaultAvatar("Felix");
  setAvatarSource(await readAvatarUrl("https://api.dicebear.com/11.x/bottts/svg"));
  expect(defaultAvatar("Felix")).not.toBe(before);
  setAvatarSource(null);
  expect(defaultAvatar("Felix")).toBe(before);
});
