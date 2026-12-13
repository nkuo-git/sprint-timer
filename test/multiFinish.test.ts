import { describe, expect, it } from 'vitest';
import { createEngine, engineArm, engineStep, engineStop, engineTap, type FinishEvent } from '../src/core/multiFinish';
import { StripRecorder } from '../src/core/stripRecorder';
import { makeScene, type Runner, type SceneOpts } from './scene';

type RunnerEv = Extract<FinishEvent, { type: 'runner' }>;

function run(opts: SceneOpts, tapY = 480, armAt = 5) {
  const sc = makeScene(opts);
  const eng = createEngine();
  const events: FinishEvent[] = [];
  let ok = false;
  let armedAt = NaN;
  sc.frames.forEach((f, k) => {
    // 和實際使用一樣：相機先跑了幾格（引擎已經知道影格率）才點終點線
    if (k === 3) ok = engineTap(eng, f, (sc.lineXAt(tapY) + 6) / sc.W, tapY / sc.H);
    if (k === armAt) engineArm(eng);
    for (const e of engineStep(eng, f)) {
      events.push(e);
      if (e.type === 'armed') armedAt = e.t;
    }
  });
  engineStop(eng);
  for (const e of engineStep(eng, sc.frames[sc.frames.length - 1])) events.push(e);
  const runners = (events.filter((e) => e.type === 'runner') as RunnerEv[]).sort((a, b) => a.t - b.t);
  return { ok, events, runners, armedAt, eng, sc };
}

/** 整張影像亮度 ×gain + offset（模擬曝光、光線變化） */
function relight(luma: Uint8Array, gain: number, offset: number) {
  if (gain === 1 && offset === 0) return;
  for (let i = 0; i < luma.length; i++) {
    const v = luma[i] * gain + offset;
    luma[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
}

// 速度約為每秒 5 個身高（9 m/s、身高 1.75 m）
const near: Runner = { crossT: 1.2, feetY: 590, height: 330, speed: 1700 };

describe('手持多人終點偵測', () => {
  for (const fps of [240, 120, 60]) {
    it(`${fps}fps 手晃下單人衝線時間誤差 < 0.6 格`, () => {
      let worst = 0;
      for (const phase of [0, 0.37, 0.71]) {
        const { ok, runners, armedAt } = run({
          fps,
          duration: 1.6,
          shakeX: 4,
          shakeY: 3,
          slope: 0.03,
          runners: [{ ...near, crossT: 1.2 + phase / fps }],
        });
        expect(ok).toBe(true);
        expect(armedAt).toBeLessThan(0.7);
        expect(runners.length).toBe(1);
        worst = Math.max(worst, Math.abs(runners[0].t - (1.2 + phase / fps)));
      }
      expect(worst).toBeLessThan(0.6 / fps);
    });
  }

  it('三位跑者（不同跑道、不同時間）各自計時', () => {
    const rs: Runner[] = [
      { crossT: 1.0, feetY: 420, height: 190, speed: 970 },
      { crossT: 1.18, feetY: 590, height: 330, speed: 1700 },
      { crossT: 1.45, feetY: 500, height: 250, speed: 1280 },
    ];
    const { runners, events } = run({ fps: 120, duration: 2.0, shakeX: 4, shakeY: 3, runners: rs });
    expect(runners.length).toBe(3);
    runners.forEach((r, i) => expect(Math.abs(r.t - rs[i].crossT)).toBeLessThan(0.006));
    // 自動判斷方向
    expect(events.find((e) => e.type === 'direction')).toMatchObject({ direction: 1 });
    // 每位都有衝線截圖
    runners.forEach((r) => expect(r.thumb && r.thumb.data.length).toBe(90 * 160));
  });

  it('反方向（右→左）也能自動判斷並計時', () => {
    const { runners, events } = run({ fps: 120, duration: 1.6, shakeX: 3, shakeY: 2, direction: -1, runners: [near] });
    expect(events.find((e) => e.type === 'direction')).toMatchObject({ direction: -1 });
    expect(runners.length).toBe(1);
    expect(Math.abs(runners[0].t - 1.2)).toBeLessThan(0.005);
  });

  it('沒有人通過時，手晃不會產生假的跑者', () => {
    const { runners } = run({ fps: 120, duration: 2.0, shakeX: 6, shakeY: 5, slope: -0.05 });
    expect(runners.length).toBe(0);
  });

  it('終點攝影條：時間軸與影像', () => {
    const { events, runners } = run({ fps: 120, duration: 1.6, shakeX: 3, shakeY: 2, runners: [near] });
    const rec = new StripRecorder();
    for (const e of events) if (e.type === 'strip') rec.append(e);
    expect(rec.length).toBeGreaterThan(100);
    const col = rec.columnAtTime(runners[0].t);
    expect(rec.timeAtColumn(col)).toBeCloseTo(runners[0].t, 6);
    const img = rec.image(runners[0].t - 0.1, runners[0].t + 0.1, 2)!;
    expect(img.h).toBe(160);
    expect(img.data.length).toBe(img.w * img.h);
    // 跑者通過線的那幾欄，軀幹那幾列是暗的；通過前是亮的（白線）
    const r = runners[0];
    const row = Math.round(r.rowLo + (r.rowHi - r.rowLo) * 0.3);
    const cAfter = Math.round((rec.columnAtTime(r.t + 0.02) - img.firstCol) * 2);
    const cBefore = Math.round((rec.columnAtTime(r.t - 0.05) - img.firstCol) * 2);
    expect(img.data[row * img.w + cAfter]).toBeLessThan(80);
    expect(img.data[row * img.w + cBefore]).toBeGreaterThan(150);
  });

  // ---- 實地會遇到的情況（Android 手機多半只有 30fps；戶外光線、曝光會變）----

  it('30fps：衝線時間誤差仍在 5ms 內（一格是 33ms）', () => {
    for (const phase of [0, 0.2, 0.4, 0.6, 0.8]) {
      const crossT = 1.2 + phase / 30;
      const { runners, eng } = run({ fps: 30, duration: 1.6, shakeX: 4, shakeY: 3, runners: [{ ...near, crossT }] }, 480, 6);
      // 影格率低時取樣範圍會加寬，才看得到過線前後的身體前緣
      expect(eng.M).toBeGreaterThan(33);
      expect(runners.length).toBe(1);
      expect(Math.abs(runners[0].t - crossT)).toBeLessThan(0.005);
    }
  });

  it('30fps：三位跑者各自計時，方向不會被前一位還在線旁的跑者弄錯', () => {
    const rs: Runner[] = [
      { crossT: 1.0, feetY: 420, height: 190, speed: 970 },
      { crossT: 1.18, feetY: 590, height: 330, speed: 1700 },
      { crossT: 1.45, feetY: 500, height: 250, speed: 1280 },
    ];
    const { runners, events } = run({ fps: 30, duration: 2.0, shakeX: 4, shakeY: 3, runners: rs }, 480, 6);
    expect(runners.length).toBe(3);
    runners.forEach((r, i) => expect(Math.abs(r.t - rs[i].crossT)).toBeLessThan(0.006));
    expect(events.filter((e) => e.type === 'direction').map((e) => (e as { direction: number }).direction)).toEqual([1]);
  });

  it('30fps：反方向、遠道的小個子、淺色衣服、線靠近畫面邊緣都抓得到', () => {
    const cases: SceneOpts[] = [
      { fps: 30, duration: 1.6, shakeX: 3, shakeY: 2, direction: -1, runners: [near] },
      { fps: 30, duration: 1.6, shakeX: 3, shakeY: 2, runners: [{ crossT: 1.2, feetY: 380, height: 120, speed: 600 }] },
      { fps: 30, duration: 1.6, shakeX: 3, shakeY: 2, runners: [{ ...near, luma: 200 }] },
      { fps: 30, duration: 1.6, shakeX: 3, shakeY: 2, lineX: 50, runners: [near] },
    ];
    for (const c of cases) {
      const { runners } = run(c, 480, 6);
      expect(runners.length).toBe(1);
      expect(Math.abs(runners[0].t - 1.2)).toBeLessThan(0.006);
    }
  });

  it('待命後曝光或光線改變：不會多出假的跑者，之後的跑者照樣抓到', () => {
    const ramp = (t: number) => Math.max(0, Math.min(1, (t - 0.8) / 0.5));
    const changes: Array<(t: number) => [number, number]> = [
      (t) => [1, 40 * ramp(t)], // 慢慢變亮（自動曝光）
      (t) => [1, -40 * ramp(t)],
      (t) => [1 - 0.4 * ramp(t), 0], // 太陽被雲遮住
      (t) => [1 + 0.4 * ramp(t), 0],
      (t) => [1, t > 0.8 ? 50 : 0], // 突然變亮
      (t) => [t > 0.8 ? 0.7 : 1, 0],
    ];
    for (const fps of [30, 60]) {
      for (const ch of changes) {
        const crossT = 3.2;
        const { runners } = run(
          { fps, duration: 3.5, shakeX: 4, shakeY: 3, runners: [{ ...near, crossT }], post: (l, t) => relight(l, ...ch(t)) },
          480,
          6,
        );
        expect(runners.length).toBe(1);
        expect(Math.abs(runners[0].t - crossT)).toBeLessThan(0.006);
      }
    }
  }, 30000);

  it('光線改變但沒有人通過：沒有假的跑者', () => {
    for (const offset of [45, -45]) {
      const { runners } = run({ fps: 30, duration: 3.5, shakeX: 5, shakeY: 4, post: (l, t) => relight(l, 1, offset * Math.max(0, Math.min(1, (t - 0.8) / 0.3))) }, 480, 6);
      expect(runners.length).toBe(0);
    }
  });

  it('待命後線上多了影子或不會動的東西：1.6 秒後併入背景，之後的跑者照樣抓到', () => {
    const shadow: SceneOpts['post'] = (l, t, sh, W) => {
      if (t > 0.8) for (let y = 420 - sh.dy; y < 520 - sh.dy; y++) for (let x = 0; x < W; x++) l[y * W + x] *= 0.6;
    };
    const bag: SceneOpts['post'] = (l, t, sh, W) => {
      if (t > 0.8) for (let y = 540 - sh.dy; y < 600 - sh.dy; y++) for (let x = 160 - sh.dx; x < 210 - sh.dx; x++) l[y * W + x] = 30;
    };
    for (const post of [shadow, bag]) {
      const crossT = 3.2;
      const { runners } = run({ fps: 60, duration: 3.5, shakeX: 4, shakeY: 3, runners: [{ ...near, crossT }], post }, 480, 6);
      expect(runners.length).toBe(1);
      expect(Math.abs(runners[0].t - crossT)).toBeLessThan(0.006);
    }
  });

  it('有人站在線上不走：不算跑者，但會回報「停太久」', () => {
    // 待命後有個和人差不多大的東西出現在線上，一直不動
    const stand: SceneOpts['post'] = (l, t, sh, W) => {
      if (t > 0.8) for (let y = 300 - sh.dy; y < 590 - sh.dy; y++) for (let x = 150 - sh.dx; x < 215 - sh.dx; x++) l[y * W + x] = 30;
    };
    const { runners, events } = run({ fps: 60, duration: 3.5, shakeX: 4, shakeY: 3, runners: [], post: stand }, 480, 6);
    expect(runners.length).toBe(0);
    const rej = events.filter((e) => e.type === 'rejected') as Array<Extract<FinishEvent, { type: 'rejected' }>>;
    expect(rej.some((r) => r.reason === 'stayed' && r.sec > 1.5 && Math.abs(r.t - 0.8) < 0.2)).toBe(true);
  });

  it('待命中整條終點線被蓋住一秒：回報 lineLost；只蓋住一半：visible 變小', () => {
    type LineEv = Extract<FinishEvent, { type: 'line' }>;
    const cover = (y0: number, y1: number): SceneOpts['post'] => (l, t, sh, W, H) => {
      if (t > 1.0 && t < 2.0) {
        for (let y = Math.max(0, y0 - sh.dy); y < Math.min(H, y1 - sh.dy); y++) for (let x = 160 - sh.dx; x < 205 - sh.dx; x++) l[y * W + x] = 30;
      }
    };
    const full = run({ fps: 60, duration: 3, shakeX: 4, shakeY: 3, runners: [], post: cover(0, 2000) }, 480, 6);
    const lost = full.events.filter((e) => e.type === 'lineLost') as Array<Extract<FinishEvent, { type: 'lineLost' }>>;
    expect(lost.length).toBe(1);
    expect(lost[0].from).toBeGreaterThan(0.95);
    expect(lost[0].from).toBeLessThan(1.15);
    expect(lost[0].to - lost[0].from).toBeGreaterThan(0.8);
    expect(lost[0].to - lost[0].from).toBeLessThan(1.3);
    expect(full.runners.length).toBe(0);

    const half = run({ fps: 60, duration: 3, shakeX: 4, shakeY: 3, runners: [], post: cover(470, 2000) }, 400, 6);
    expect(half.events.some((e) => e.type === 'lineLost')).toBe(false);
    const vis = (half.events.filter((e) => e.type === 'line') as LineEv[]).map((e) => e.visible);
    expect(Math.min(...vis)).toBeLessThan(0.75);
    expect(vis[vis.length - 1]).toBeGreaterThan(0.9);
    expect(vis[2]).toBeGreaterThan(0.9);
  });

  it('30fps 手晃 8 秒沒有人通過：沒有假的跑者', () => {
    for (const o of [
      { shakeX: 6, shakeY: 5, slope: -0.05 },
      // 晃到線跟丟（每格位移超過找線的範圍）：跟丟期間的畫面不算數
      { shakeX: 8, shakeY: 6, slope: 0.08, seed: 9 },
    ]) {
      const { runners } = run({ fps: 30, duration: 8, ...o }, 480, 6);
      expect(runners.length).toBe(0);
    }
  });

  it('慢慢通過（走路、慢跑測試）：各種影格率都只算一位，時間誤差 8ms 內', () => {
    // 身體擋住終點線的時間很長（約 0.3 秒），這段期間線的位置要靠背景來對
    for (const fps of [30, 60, 240]) {
      for (const [k, direction] of ([1, -1] as const).entries()) {
        const crossT = 1.3 + (0.25 + 0.5 * k) / fps;
        const { runners } = run(
          { fps, duration: 2.2, shakeX: 4, shakeY: 3, slope: 0.02, direction, seed: 8 + k, runners: [{ crossT, feetY: 590, height: 330, speed: 500 }] },
          480,
          Math.max(8, Math.round(fps * 0.1)),
        );
        expect(runners.length).toBe(1);
        expect(Math.abs(runners[0].t - crossT)).toBeLessThan(0.008);
      }
    }
  }, 30000);

  // 寬線被身體邊緣蓋住一截時，看得到的部分的中心會偏向另一邊；如果跟著偏，線會「躲著」跑者，
  // 慢慢走過去的人就被當成憑空出現。所以快、慢都要測
  it('寬的終點線（毛巾、寬膠帶）：鎖得到，快跑、慢走都以線的中心計時', () => {
    const cases: [number, number][] = [
      [30, 400],
      [30, 1700],
      [60, 400],
      [60, 1700],
      [120, 400],
      [240, 1700],
    ];
    // 線寬 9–52px／360：一般跑道線在實機畫面上的寬度（約 2–3%）到毛巾那麼寬（約 14%）
    for (const lineHalfW of [4.5, 10, 18, 26]) {
      for (const [fps, speed] of cases) {
        for (const direction of [1, -1] as const) {
          const { ok, runners, armedAt } = run({
            fps,
            duration: speed < 1000 ? 2.4 : 1.6,
            shakeX: 4,
            shakeY: 3,
            slope: 0.03,
            lineHalfW,
            direction,
            runners: [{ ...near, speed }],
          });
          const tag = `${2 * lineHalfW}px ${fps}fps ${speed}px/s dir ${direction}`;
          expect(ok, tag).toBe(true);
          expect(armedAt, tag).toBeLessThan(0.7);
          expect(runners.length, tag).toBe(1);
          expect(Math.abs(runners[0].t - near.crossT), tag).toBeLessThan(speed < 1000 ? 0.008 : 0.005);
        }
      }
    }
  }, 120000);

  it('line 事件帶診斷資料：點在哪、那裡的亮線對比、線寬、點了幾次', () => {
    const sc = makeScene({ fps: 60, duration: 0.2, lineHalfW: 6 });
    const eng = createEngine();
    type LineEv = Extract<FinishEvent, { type: 'line' }>;
    const lines: LineEv[] = [];
    sc.frames.forEach((f, k) => {
      // 第一次點在沒有線的地方，第二次點在線上
      if (k === 3) engineTap(eng, f, 60 / sc.W, 420 / sc.H);
      if (k === 6) engineTap(eng, f, sc.lineXAt(480) / sc.W, 480 / sc.H);
      for (const e of engineStep(eng, f)) if (e.type === 'line') lines.push(e);
    });
    const miss = lines[0];
    expect(miss.found).toBe(false);
    expect(miss.diag).toMatchObject({ taps: 1, width: 0 });
    expect(miss.diag!.tapX).toBeCloseTo(60 / sc.W, 5);
    expect(miss.diag!.contrast).toBeLessThan(14);
    const hit = lines[lines.length - 1];
    expect(hit.found).toBe(true);
    expect(hit.diag!.taps).toBe(2);
    expect(hit.diag!.contrast).toBeGreaterThan(100);
    expect(Math.abs(hit.diag!.width - 13)).toBeLessThanOrEqual(2);
  });
});
