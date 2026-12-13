import { describe, expect, it } from 'vitest';
import { ActivityBeacon, BUSY_MAX_S, DEFAULT_IDLE_MIN, IdleTimer, WARN_LEAD_S, idleChoice, peerQuiet, sameIdleView } from '../src/core/idle';

describe('閒置關閉螢幕：什麼時候關', () => {
  it('沒有動靜：先亮著，最後 30 秒倒數，時間到就放手', () => {
    const t = new IdleTimer(180, 0);
    expect(t.check(0)).toEqual({ state: 'awake' });
    expect(t.check(149)).toEqual({ state: 'awake' });
    expect(t.check(150)).toEqual({ state: 'warning', secondsLeft: 30 });
    expect(t.check(170.2)).toEqual({ state: 'warning', secondsLeft: 10 });
    expect(t.check(179.5)).toEqual({ state: 'warning', secondsLeft: 1 });
    expect(t.check(180)).toEqual({ state: 'released' });
  });

  it('有人碰螢幕就重新算；倒數中碰一下也取消', () => {
    const t = new IdleTimer(180, 0);
    t.activity(100);
    expect(t.check(200)).toEqual({ state: 'awake' });
    expect(t.check(260)).toEqual({ state: 'warning', secondsLeft: 20 });
    t.activity(261);
    expect(t.check(262)).toEqual({ state: 'awake' });
    expect(t.check(441)).toEqual({ state: 'released' });
  });

  it('放手之後不會自己亮回來，要有新的動靜', () => {
    const t = new IdleTimer(60, 0);
    expect(t.check(61).state).toBe('released');
    expect(t.check(62).state).toBe('released');
    expect(t.check(5000).state).toBe('released');
    t.activity(5001);
    expect(t.check(5001)).toEqual({ state: 'awake' });
  });

  it('設成 1 分鐘：倒數縮短成 30 秒（一半）', () => {
    const t = new IdleTimer(60, 0);
    expect(t.check(29)).toEqual({ state: 'awake' });
    expect(t.check(31)).toEqual({ state: 'warning', secondsLeft: 29 });
    expect(Math.min(WARN_LEAD_S, 60 / 2)).toBe(30);
  });

  it('設成不關閉：永遠亮著', () => {
    const t = new IdleTimer(null, 0);
    expect(t.check(1e6)).toEqual({ state: 'awake' });
  });

  it('改設定：從現在重新算，已經放手的也亮回來', () => {
    const t = new IdleTimer(60, 0);
    expect(t.check(100).state).toBe('released');
    t.setTimeoutS(300, 100);
    expect(t.check(101)).toEqual({ state: 'awake' });
    expect(t.check(399)).toEqual({ state: 'warning', secondsLeft: 1 });
    t.setTimeoutS(null, 399);
    expect(t.check(9999)).toEqual({ state: 'awake' });
  });
});

describe('閒置關閉螢幕：計時中不關', () => {
  it('口令進行中、計時中一直亮著；結束後才開始算閒置', () => {
    const t = new IdleTimer(60, 0);
    t.setBusy('race', true, 50);
    expect(t.isBusy(50)).toBe(true);
    expect(t.check(400)).toEqual({ state: 'awake' });
    t.setBusy('race', false, 400);
    expect(t.isBusy(400)).toBe(false);
    // 成績剛出來：不是馬上關，而是從結束那一刻重新算
    expect(t.check(401)).toEqual({ state: 'awake' });
    expect(t.check(459)).toEqual({ state: 'warning', secondsLeft: 1 });
    expect(t.check(460)).toEqual({ state: 'released' });
  });

  it('兩個來源都在計時：都結束才算閒置', () => {
    const t = new IdleTimer(60, 0);
    t.setBusy('a', true, 0);
    t.setBusy('b', true, 10);
    t.setBusy('a', false, 100);
    expect(t.isBusy(500)).toBe(true);
    expect(t.check(500)).toEqual({ state: 'awake' });
    t.setBusy('b', false, 500);
    expect(t.check(561).state).toBe('released');
  });

  it('重複設定同一個來源不會把開始時間往後延', () => {
    const t = new IdleTimer(60, 0);
    t.setBusy('race', true, 0);
    t.setBusy('race', true, 800);
    expect(t.isBusy(BUSY_MAX_S + 1)).toBe(false);
  });

  it('結束一個本來就沒在計時的來源，不算動靜', () => {
    const t = new IdleTimer(60, 0);
    t.setBusy('race', false, 50);
    expect(t.check(61).state).toBe('released');
  });

  it('按了開始就忘了：計時最多撐 15 分鐘，之後照樣算閒置', () => {
    const t = new IdleTimer(180, 0);
    t.setBusy('race', true, 10);
    expect(t.check(10 + BUSY_MAX_S - 1)).toEqual({ state: 'awake' });
    // 截斷之後從那一刻起算 3 分鐘
    expect(t.check(10 + BUSY_MAX_S + 1)).toEqual({ state: 'awake' });
    expect(t.check(10 + BUSY_MAX_S + 160)).toEqual({ state: 'warning', secondsLeft: 20 });
    expect(t.check(10 + BUSY_MAX_S + 180)).toEqual({ state: 'released' });
    // 這時候有人回來碰螢幕：亮回來，而且不會因為那筆很久以前的計時又卡住不關
    t.activity(2000);
    expect(t.check(2100)).toEqual({ state: 'awake' });
    expect(t.check(2181).state).toBe('released');
  });
});

describe('閒置關閉螢幕：兩支裝置互相通知', () => {
  it('連續操作最快 5 秒送一次', () => {
    const b = new ActivityBeacon();
    expect(b.onActivity(0)).toBe(true);
    expect(b.onActivity(1)).toBe(false);
    expect(b.onActivity(4.9)).toBe(false);
    expect(b.onActivity(5)).toBe(true);
  });

  it('計時中沒人碰螢幕，每 10 秒也送一次；沒在計時就不送', () => {
    const b = new ActivityBeacon();
    const sent: number[] = [];
    for (let s = 0; s <= 35; s++) if (b.onTick(s, true)) sent.push(s);
    expect(sent).toEqual([0, 10, 20, 30]);
    expect(b.onTick(100, false)).toBe(false);
  });

  it('兩支互相通知會一起關：差距不超過送出的間隔', () => {
    // A 有人操作到第 100 秒，之後兩支都沒人碰。B 只靠 A 的通知。
    const a = new IdleTimer(180, 0);
    const b = new IdleTimer(180, 0);
    const beacon = new ActivityBeacon();
    let aOff = 0;
    let bOff = 0;
    for (let s = 0; s <= 400; s++) {
      if (s <= 100 && s % 3 === 0) {
        a.activity(s);
        if (beacon.onActivity(s)) b.activity(s);
      }
      if (!aOff && a.check(s).state === 'released') aOff = s;
      if (!bOff && b.check(s).state === 'released') bOff = s;
    }
    expect(aOff).toBe(279);
    expect(bOff).toBeGreaterThanOrEqual(274);
    expect(bOff).toBeLessThanOrEqual(279);
  });

  it('收到對方的通知不會轉送回去（否則兩支永遠不關）', () => {
    // 對方的通知只呼叫 timer.activity，不經過 beacon：這裡確認 beacon 只在自己操作或計時中才說要送
    const beacon = new ActivityBeacon();
    const t = new IdleTimer(60, 0);
    t.activity(30); // 對方的通知
    expect(beacon.onTick(31, t.isBusy(31))).toBe(false);
  });

  it('另一支多久沒消息算沒有回應', () => {
    expect(peerQuiet(null, 1000)).toBe(false);
    expect(peerQuiet(100, 120)).toBe(false);
    expect(peerQuiet(100, 125)).toBe(false);
    expect(peerQuiet(100, 126)).toBe(true);
  });
});

describe('閒置關閉螢幕：設定值', () => {
  it('只接受選單上的值，其他用預設', () => {
    expect(idleChoice(1)).toBe(1);
    expect(idleChoice(10)).toBe(10);
    expect(idleChoice(null)).toBe(null);
    expect(idleChoice(undefined)).toBe(DEFAULT_IDLE_MIN);
    expect(idleChoice(7)).toBe(DEFAULT_IDLE_MIN);
    expect(idleChoice('3')).toBe(DEFAULT_IDLE_MIN);
  });

  it('畫面只在狀態或倒數秒數變了才需要更新', () => {
    expect(sameIdleView({ state: 'awake' }, { state: 'awake' })).toBe(true);
    expect(sameIdleView({ state: 'awake' }, { state: 'released' })).toBe(false);
    expect(sameIdleView({ state: 'warning', secondsLeft: 3 }, { state: 'warning', secondsLeft: 3 })).toBe(true);
    expect(sameIdleView({ state: 'warning', secondsLeft: 3 }, { state: 'warning', secondsLeft: 2 })).toBe(false);
  });
});
