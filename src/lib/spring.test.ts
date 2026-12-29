import { expect, test } from "vitest";
import { stepSpring } from "./spring";

test("时间差为负时停在原地", () => {
  const s = { x: 0.2, v: 1 };
  stepSpring(s, 0.21, { omega: 38, zeta: 0.9 }, -0.05);
  expect(s.x).toBeCloseTo(0.2);
  expect(s.v).toBeCloseTo(1);
});
