/** 弹簧：omega 越大越快，zeta 越小回弹越多。按解析解走，掉帧也不会跑偏 */
export type Spring = { x: number; v: number };

/** 走 dt 秒；已经停稳返回 true */
export function stepSpring(s: Spring, target: number, { omega, zeta }: { omega: number; zeta: number }, dt: number) {
  // 动画帧的时间戳可能早于启动时刻，差值为负会让弹簧倒着走、闪一下
  dt = Math.max(dt, 0);
  const d = s.x - target;
  const w = omega * Math.sqrt(1 - zeta * zeta);
  const b = (s.v + zeta * omega * d) / w;
  const fade = Math.exp(-zeta * omega * dt);
  const cos = Math.cos(w * dt);
  const sin = Math.sin(w * dt);
  const x = (d * cos + b * sin) * fade;
  s.x = target + x;
  s.v = fade * w * (b * cos - d * sin) - zeta * omega * x;
  const scale = Math.max(1, Math.abs(target));
  if (Math.abs(x) > 1e-3 * scale || Math.abs(s.v) > 1e-2 * scale) return false;
  s.x = target;
  s.v = 0;
  return true;
}
