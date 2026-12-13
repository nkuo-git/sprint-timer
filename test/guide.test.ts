import { describe, expect, it } from 'vitest';
import { ShakeMeter, aimDiagText, aimGuide, noRunnerReport } from '../src/finish/guide';
import type { LineInfo } from '../src/finish/session';

const line = (o: Partial<LineInfo> = {}): LineInfo => ({ type: 'line', found: true, locked: true, xTop: 0.5, yTop: 0.3, xBot: 0.5, yBot: 0.9, tiltDeg: 1, scanTop: 0.2, visible: 0.95, ...o });
const states = (g: ReturnType<typeof aimGuide>) => g.checks.map((c) => c.state);

describe('點選終點線的引導', () => {
  it('還沒點、點了找不到、鎖定過又不見', () => {
    const tap = aimGuide(null, false);
    expect(tap.state).toBe('tap');
    expect(states(tap)).toEqual(['idle', 'idle', 'idle', 'idle']);
    const miss = aimGuide(null, true);
    expect(miss.state).toBe('miss');
    expect(miss.tone).toBe('bad');
    expect(states(miss)).toEqual(['bad', 'idle', 'idle', 'idle']);
    expect(miss.checks[0].note).toBe('還沒找到');
    const lost = aimGuide(line({ locked: false, visible: 0 }), false);
    expect(lost.state).toBe('lost');
    expect(states(lost)).toEqual(['bad', 'idle', 'idle', 'idle']);
  });

  it('都好了', () => {
    const g = aimGuide(line(), false);
    expect(g.state).toBe('locked');
    expect(g.tone).toBe('info');
    expect(states(g)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });

  it('太靠邊：告訴使用者往哪邊轉', () => {
    const right = aimGuide(line({ xTop: 0.86, xBot: 0.84 }), false);
    expect(right.state).toBe('edge');
    expect(states(right)).toEqual(['ok', 'ok', 'warn', 'ok']);
    expect(right.checks[2].note).toBe('鏡頭往右轉一點');
    expect(aimGuide(line({ xTop: 0.1, xBot: 0.12 }), false).checks[2].note).toBe('鏡頭往左轉一點');
    // 範圍邊界內不提醒
    expect(aimGuide(line({ xTop: 0.27, xBot: 0.27 }), false).state).toBe('locked');
  });

  it('線是斜的、線上有東西擋住；同時有兩項時先講擋住', () => {
    const tilt = aimGuide(line({ tiltDeg: -12 }), false);
    expect(tilt.state).toBe('tilted');
    expect(states(tilt)).toEqual(['ok', 'warn', 'ok', 'ok']);
    const blocked = aimGuide(line({ visible: 0.5, tiltDeg: 12 }), false);
    expect(blocked.state).toBe('blocked');
    expect(states(blocked)).toEqual(['ok', 'warn', 'ok', 'warn']);
  });
});

describe('沒抓到人的原因', () => {
  const none = { lineLostSec: 0, stayed: 0, stayedMaxSec: 0, appeared: 0 };
  it('終點線中途不見', () => {
    const r = noRunnerReport({ ...none, lineLostSec: 2.13, stayed: 1 }, 57.3, false);
    expect(r.cause).toBe('lineLost');
    expect(r.reason).toContain('2.1 秒');
    expect(r.rows.map((x) => x.value)).toEqual(['有 2.1 秒不在畫面裡', '有，但停太久', '57 fps', '正常']);
    expect(r.rows.map((x) => x.warn)).toEqual([true, false, false, false]);
  });
  it('在線上停太久', () => {
    const r = noRunnerReport({ ...none, lineLostSec: 0.4, stayed: 1, stayedMaxSec: 1.6 }, 240, false);
    expect(r.cause).toBe('stayed');
    expect(r.rows[0]).toMatchObject({ value: '全程鎖定', warn: false });
    expect(r.rows[1]).toMatchObject({ value: '有，但停太久', warn: true });
  });
  it('沒有東西通過；相機時間是估計值', () => {
    const r = noRunnerReport(none, 30, true);
    expect(r.cause).toBe('nothing');
    expect(r.rows.map((x) => x.value)).toEqual(['全程鎖定', '沒有', '30 fps', '估計值']);
    expect(r.rows[3].warn).toBe(true);
    expect(noRunnerReport({ ...none, appeared: 2 }, 60, false).rows[1].value).toBe('只有光線變化');
  });
});

describe('起跑相機有沒有放穩', () => {
  it('放穩不報、持續晃動才報、偶爾有人走過不報', () => {
    const m = new ShakeMeter();
    let t = 0;
    for (let i = 0; i < 60; i++) expect(m.push((t += 1 / 60), 0.6)).toBe(false);
    // 有人走過 0.2 秒
    for (let i = 0; i < 12; i++) expect(m.push((t += 1 / 60), 9)).toBe(false);
    for (let i = 0; i < 60; i++) m.push((t += 1 / 60), 0.6);
    expect(m.shaky).toBe(false);
    // 手拿著一直晃
    for (let i = 0; i < 60; i++) m.push((t += 1 / 60), 5 + (i % 3));
    expect(m.shaky).toBe(true);
    for (let i = 0; i < 70; i++) m.push((t += 1 / 60), 0.5);
    expect(m.shaky).toBe(false);
    m.reset();
    expect(m.shaky).toBe(false);
  });
});

describe('診斷小字（設計稿 40 最下面一行）', () => {
  const line = { type: 'line', found: true, locked: true, xTop: 0.5, yTop: 0.3, xBot: 0.5, yBot: 0.9, tiltDeg: 0, scanTop: 0.1, visible: 0.964 } as const;
  it('還沒點、點了找不到、鎖定三種情況', () => {
    expect(aimDiagText(720, 1280, null, null, 14)).toBe('診斷：影格 720×1280 · 還沒收到點擊');
    expect(aimDiagText(720, 1280, null, { tapX: 0.42, tapY: 0.551, contrast: 9.3, width: 0, taps: 2 }, 14)).toBe('診斷：影格 720×1280 · 點在 (42%, 55%) · 亮線對比 9，要 14 以上');
    expect(aimDiagText(720, 1280, null, { tapX: 0.42, tapY: 0.551, contrast: 80, width: 0, taps: 2 }, 14)).toBe('診斷：影格 720×1280 · 點在 (42%, 55%) · 亮線對比 80，但沿著它找不到夠長的直線');
    expect(aimDiagText(720, 1280, line, { tapX: 0.5, tapY: 0.5, contrast: 120, width: 12, taps: 1 }, 14)).toBe('診斷：影格 720×1280 · 線寬 12px · 看得到 96%');
    expect(aimDiagText(720, 1280, line, { tapX: 0.5, tapY: 0.5, contrast: 120, width: 0, taps: 1 }, 14)).toBe('診斷：影格 720×1280 · 細線 · 看得到 96%');
  });

  it('點擊送出去了但辨識程式沒回應、辨識程式出錯', () => {
    expect(aimDiagText(720, 1280, null, null, 14, 3)).toBe('診斷：影格 720×1280 · 點了 3 次，辨識程式只回應 0 次');
    expect(aimDiagText(720, 1280, null, { tapX: 0.4, tapY: 0.5, contrast: 9, width: 0, taps: 1 }, 14, 2)).toBe('診斷：影格 720×1280 · 點了 2 次，辨識程式只回應 1 次');
    expect(aimDiagText(720, 1280, null, null, 14, 1, 'undefined is not a function')).toBe('診斷：影格 720×1280 · 辨識程式出錯：undefined is not a function');
  });
});
