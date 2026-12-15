#!/usr/bin/env node
// 对照 Clean 快照，逐项校验最终样式实际引用的变量，包括暗色的继承值。
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const reference = JSON.parse(read("upstream/affectui-clean.json"));
const declarations = (text) => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
const [base, dark] = read("tokens.css").split("@media (prefers-color-scheme: dark)");
if (!dark) throw new Error("缺少系统暗色模式");
const light = declarations(base);
const modes = { light, dark: { ...light, ...declarations(dark.split("}")[0]) } };
const aliases = declarations(read("affectui.css"));
const clean = (s) => s
  .replaceAll('"', "")
  .replace(/, 0 0 0 rgba\(0, 0, 0, 0\)$/, "")
  .replace(/(\dpx) 0 rgba/g, "$1 rgba")
  .replace(/\s+/g, " ")
  .trim();

let checks = 0;
for (const [mode, vars] of Object.entries(modes)) {
  for (const [key, value] of Object.entries({ ...reference.light, ...reference[mode] })) {
    const name = `--aui-${key}`;
    const actual = aliases[name]?.replace(/var\((--[\w-]+)\)/g, (raw, token) => vars[token] ?? raw);
    // 正文首选 Inter 由 next/font 本地托管，后续为泰文与中文的覆盖字体。
    const matches = key === "font"
      ? value.startsWith('"Inter"') && actual?.startsWith("var(--font-inter),")
      : actual && clean(actual) === clean(value);
    if (!matches) throw new Error(`${mode} ${name} 期望 ${value}，实际 ${actual}`);
    checks++;
  }
}
console.log(`affectUI Clean 两种模式共 ${checks} 项匹配`);
