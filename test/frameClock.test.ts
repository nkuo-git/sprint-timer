import { describe, expect, it } from 'vitest';
import { FrameClock, frameSeconds } from '../src/camera/frameClock';

describe('影格時間單位', () => {
  it('Android 給奈秒、iOS 給秒，都換成秒', () => {
    // 開機 3 天又 1.5 秒
    const sec = 3 * 86400 + 1.5;
    expect(frameSeconds(sec)).toBe(sec);
    expect(frameSeconds(sec * 1e9)).toBeCloseTo(sec, 6);
    // 剛開機 2 秒的 Android
    expect(frameSeconds(2e9)).toBeCloseTo(2, 9);
    // 相鄰兩格（240fps）換算後間隔不失真
    const a = frameSeconds(259201_500_000_000);
    const b = frameSeconds(259201_504_166_667);
    expect(b - a).toBeCloseTo(1 / 240, 7);
  });
});

describe('影格時鐘對到 PrecisionClock', () => {
  const now = 500_000;

  it('時基相同（iOS、REALTIME 的 Android）：不修正', () => {
    const c = new FrameClock({ monotonicOffset: 7200, realtime: true });
    c.observe(now - 0.045, now);
    expect(c.mode).toBe('same');
    expect(c.toClock(123)).toBe(123);
  });

  it('影格時間是 CLOCK_MONOTONIC（少了休眠時間）：加回系統量到的差值', () => {
    const sleep = 7200.25;
    const c = new FrameClock({ monotonicOffset: sleep, realtime: false });
    c.observe(now - sleep - 0.06, now);
    expect(c.mode).toBe('monotonic');
    expect(c.toClock(now - sleep - 0.06)).toBeCloseTo(now - 0.06, 9);
  });

  it('系統說是 REALTIME 但其實不是：照實際量到的來', () => {
    const sleep = 900;
    const c = new FrameClock({ monotonicOffset: sleep, realtime: true });
    c.observe(now - sleep - 0.05, now);
    expect(c.mode).toBe('monotonic');
    expect(c.offset).toBe(sleep);
  });

  it('第一格因為 JS 忙而晚到：之後的樣本會修正回來', () => {
    const c = new FrameClock({ monotonicOffset: 0, realtime: true });
    c.observe(now - 0.6, now);
    expect(c.mode).toBe('estimated');
    c.observe(now + 0.5 - 0.04, now + 0.5);
    expect(c.mode).toBe('same');
    expect(c.offset).toBe(0);
  });

  it('兩種都對不上：用最快送達的那一格估計，之後固定不再變', () => {
    const base = 31_415; // 影格時鐘和系統時鐘差這麼多，系統也不知道
    const c = new FrameClock({ monotonicOffset: 100, realtime: false, latency: 0.05, samples: 4 });
    const lags = [0.09, 0.07, 0.12, 0.08];
    lags.forEach((lag, i) => c.observe(now + i - base - lag, now + i));
    expect(c.mode).toBe('estimated');
    // 最小延遲 0.07，假設實際延遲 0.05 → 誤差 0.02 秒
    expect(c.offset).toBeCloseTo(base + 0.02, 6);
    const frozen = c.offset;
    c.observe(now + 9 - base - 0.01, now + 9);
    expect(c.offset).toBe(frozen);
  });
});
