import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { MOTION } from "./motion";

const css = readFileSync("src/app/motion.css", "utf8") + readFileSync("brand/tokens.css", "utf8");
/** 取变量的值，指向别的变量时接着往下找 */
function token(name: string): string {
  const value = css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? "";
  const ref = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  return ref ? token(ref) : value;
}

test.each([
  ["pop", "pop", "enter"],
  ["popExit", "pop-exit", "exit"],
  ["enter", "enter", "enter"],
  ["exit", "exit", "exit"],
  ["swap", "swap", "move"],
  ["move", "move", "move"],
] as const)("%s 和 motion.css 的变量同值", (key, duration, ease) => {
  expect(`${MOTION[key].duration * 1000}ms`).toBe(token(`--motion-duration-${duration}`));
  expect(`cubic-bezier(${MOTION[key].ease.join(", ")})`).toBe(token(`--motion-ease-${ease}`));
});
