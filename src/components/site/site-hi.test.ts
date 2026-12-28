import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MARKETS, SIZE } from "./site-hi";

/** 带透明的 WebP 在文件头里写着宽和高，各占三个字节，存的是减一以后的数 */
function sizeOf(name: string) {
  const file = readFileSync(new URL(`../../../public/site/${name}.webp`, import.meta.url));
  return [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1];
}

it("招呼气泡的宽高和图片一致，两倍屏那张大一倍", () => {
  for (const from of MARKETS) {
    const [w, h] = SIZE[from];
    expect(sizeOf(`hi-${from}-1`), from).toEqual([w, h]);
    const [w2, h2] = sizeOf(`hi-${from}-2`);
    expect(w2, from).toBe(2 * w);
    expect(Math.abs(h2 - 2 * h), from).toBeLessThanOrEqual(1);
  }
});
