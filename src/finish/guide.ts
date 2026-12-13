import type { LineInfo, RunDiagnostics } from './session';

/**
 * 拍攝引導的判斷（純邏輯，不含 React）。設計稿 40「點選終點線」的檢查清單、41「沒抓到人」的原因。
 */

/** 終點線看起來歪超過這個角度就提醒（度） */
export const TILT_WARN_DEG = 8;
/** 終點線應該放在影格寬度的這個範圍內（0–1）。太靠邊時跑者一下子就出畫面 */
export const AIM_ZONE = { lo: 0.25, hi: 0.75 };
/** 鎖定後線看得到的比例低於這個值 = 線上有人或東西擋住 */
const VISIBLE_WARN = 0.7;

export type CheckState = 'ok' | 'warn' | 'bad' | 'idle';
export interface AimCheck {
  key: 'locked' | 'straight' | 'centered' | 'clear';
  label: string;
  state: CheckState;
  /** 有問題時寫在右邊的一句話（該怎麼調） */
  note: string;
}

/**
 * tap = 還沒點過；miss = 點了但那裡找不到亮線；lost = 鎖定過但現在找不到；
 * blocked / edge / tilted = 已鎖定但有一項要調整；locked = 都好了
 */
export type AimState = 'tap' | 'miss' | 'lost' | 'blocked' | 'edge' | 'tilted' | 'locked';
export type AimTone = 'soft' | 'info' | 'warn' | 'bad';

export interface AimGuide {
  state: AimState;
  chip: string;
  tone: AimTone;
  head: string;
  body: string;
  checks: AimCheck[];
}

const TEXT: Record<AimState, { chip: string; tone: AimTone; head: string; body: string }> = {
  tap: { chip: '尚未設定', tone: 'soft', head: '點一下畫面上的終點線', body: '手機直拿，對準地上的白色終點線，用手指點它一下，App 會自己辨識出整條線。' },
  miss: { chip: '找不到終點線', tone: 'bad', head: '這裡找不到終點線', body: '地上要有一條比地面亮的線。對準後點它一下；沒有畫線的場地目前不支援。' },
  lost: { chip: '找不到終點線', tone: 'bad', head: '終點線跑出畫面了', body: '把鏡頭轉回終點線，會自動重新鎖定。找不回來的話再點一次。' },
  blocked: { chip: '已鎖定 · 被擋住', tone: 'warn', head: '先讓終點線淨空', body: '開始口令的那一刻線上有人，會把他當成背景，之後通過就抓不到。' },
  edge: { chip: '已鎖定 · 太靠邊', tone: 'warn', head: '把終點線移到畫面中間', body: '線太靠邊時，跑者一下子就出畫面，容易漏掉或不準。' },
  tilted: { chip: '已鎖定 · 角度偏', tone: 'warn', head: '可以計時，但會比較不準', body: '站到終點線的延長線上，線變直之後警告就會消失。' },
  locked: { chip: '已鎖定終點線', tone: 'info', head: '可以開始了', body: '手稍微晃沒關係，橘色框會跟著線走。點別的地方可以重新設定。' },
};

/**
 * @param line 目前的終點線（session.line）；沒有 = null
 * @param tapMissed 最近一次點擊沒有找到線
 */
export function aimGuide(line: LineInfo | null, tapMissed: boolean): AimGuide {
  const has = !!line;
  const locked = has && line.locked;
  const mid = has ? (line.xTop + line.xBot) / 2 : 0.5;
  const tilted = locked && Math.abs(line.tiltDeg) > TILT_WARN_DEG;
  const edge = locked && (mid < AIM_ZONE.lo || mid > AIM_ZONE.hi);
  const blocked = locked && line.visible < VISIBLE_WARN;
  const state: AimState = !has ? (tapMissed ? 'miss' : 'tap') : !locked ? 'lost' : blocked ? 'blocked' : edge ? 'edge' : tilted ? 'tilted' : 'locked';
  const rest = (bad: boolean, note: string): Pick<AimCheck, 'state' | 'note'> => (!locked ? { state: 'idle', note: '' } : bad ? { state: 'warn', note } : { state: 'ok', note: '' });
  const checks: AimCheck[] = [
    { key: 'locked', label: '終點線已鎖定', state: locked ? 'ok' : state === 'tap' ? 'idle' : 'bad', note: locked || state === 'tap' ? '' : '還沒找到' },
    { key: 'straight', label: '線是直的', ...rest(tilted, '站到線的延長線上') },
    // 線在畫面左邊 → 鏡頭往左轉，線就會往中間移
    { key: 'centered', label: '線在畫面中間', ...rest(edge, mid < 0.5 ? '鏡頭往左轉一點' : '鏡頭往右轉一點') },
    { key: 'clear', label: '線上沒有人或東西', ...rest(blocked, '有東西擋住') },
  ];
  return { state, ...TEXT[state], checks };
}

export type NoRunnerCause = 'lineLost' | 'stayed' | 'nothing';

export interface NoRunnerReport {
  cause: NoRunnerCause;
  reason: string;
  /** warn = 黃色（有問題）；neutral = 灰色（不好也不壞）；其他 = 藍色（正常） */
  rows: Array<{ label: string; value: string; warn: boolean; neutral?: boolean }>;
}

/** 終點線不見超過這麼久（秒），才當成「沒抓到人」的原因 */
const LOST_CAUSE_SEC = 1;

/**
 * 這一趟沒有偵測到任何跑者時，最可能的原因與當時的狀況。
 * @param fps 相機實際的影格率；clockEstimated = 相機時間只能估計
 */
export function noRunnerReport(d: RunDiagnostics, fps: number, clockEstimated: boolean): NoRunnerReport {
  const cause: NoRunnerCause = d.lineLostSec >= LOST_CAUSE_SEC ? 'lineLost' : d.stayed > 0 ? 'stayed' : 'nothing';
  const lost = d.lineLostSec.toFixed(1);
  const reason = {
    lineLost: `計時的時候，終點線有 ${lost} 秒不在畫面裡。下次讓整條線一直留在畫面中間。`,
    stayed: '有人或東西在終點線上停了超過 1.5 秒，這樣會被當成不是跑者。請直接跑過終點線。',
    nothing: '槍響之後，沒有東西從橘色框的那條線上通過。請確認鎖定的是終點線，而且跑者是從線上跑過去。',
  }[cause];
  const lineBad = d.lineLostSec >= LOST_CAUSE_SEC;
  const crossed = d.stayed > 0 ? '有，但停太久' : d.appeared > 0 ? '只有光線變化' : '沒有';
  return {
    cause,
    reason,
    rows: [
      { label: '終點線', value: lineBad ? `有 ${lost} 秒不在畫面裡` : '全程鎖定', warn: lineBad },
      { label: '通過終點線的東西', value: crossed, warn: cause !== 'lineLost', neutral: cause === 'lineLost' },
      { label: '相機速度', value: fps > 0 ? `${fps.toFixed(0)} fps` : '不明', warn: false },
      { label: '相機時間', value: clockEstimated ? '估計值' : '正常', warn: clockEstimated },
    ],
  };
}

/**
 * 起跑手機的相機有沒有放穩：待命時畫面變化量（StartCamera 的 onEnergy）持續偏高 = 手機在晃。
 * 用最近一小段時間的中位數，偶爾有人走過不會誤報。
 */
export class ShakeMeter {
  private buf: number[] = [];
  private times: number[] = [];
  constructor(
    private readonly windowSec = 1,
    // 放穩時只有感光雜訊（昏暗室內約 1–3）；手拿著時整個畫面的邊緣都在動，明顯更高。實機上還沒校正過
    private readonly threshold = 4,
  ) {}

  reset() {
    this.buf = [];
    this.times = [];
  }

  /** 丟進一格的變化量，回傳目前是不是在晃 */
  push(t: number, energy: number): boolean {
    this.buf.push(energy);
    this.times.push(t);
    while (this.times.length && t - this.times[0] > this.windowSec) {
      this.times.shift();
      this.buf.shift();
    }
    return this.shaky;
  }

  get shaky(): boolean {
    if (this.buf.length < 8) return false;
    const sorted = [...this.buf].sort((a, b) => a - b);
    return sorted[sorted.length >> 1] > this.threshold;
  }
}

/** 引擎 'line' 事件裡的診斷資料（見 FinishEvent） */
export interface LineDiag {
  tapX: number;
  tapY: number;
  contrast: number;
  width: number;
  taps: number;
}

/**
 * 點選終點線畫面最下面那一行診斷小字（設計稿 40）。
 * 使用者回報「鎖不到」時通常只有一張截圖，這一行讓人看得出程式實際看到什麼：
 * 影格大小、有沒有收到點擊、點在哪、那裡的亮線對比夠不夠、鎖定的線寬與看得到的比例；
 * 相機執行緒上的辨識程式出錯時顯示錯誤訊息。
 * @param minContrast 亮線對比的門檻（lineTracker 的 MIN_CONTRAST）
 * @param sentTaps 畫面送出的點擊次數（和 diag.taps 對不上 = 點擊送出去了但辨識程式沒有回應）
 * @param error 辨識程式丟出的例外訊息
 */
export function aimDiagText(frameW: number, frameH: number, line: LineInfo | null, diag: LineDiag | null, minContrast: number, sentTaps = 0, error = ''): string {
  const parts = [`影格 ${frameW}×${frameH}`];
  const got = diag ? diag.taps : 0;
  if (error) {
    parts.push(`辨識程式出錯：${error}`);
  } else if (sentTaps > got) {
    parts.push(`點了 ${sentTaps} 次，辨識程式只回應 ${got} 次`);
  } else if (!diag || got === 0) {
    parts.push('還沒收到點擊');
  } else if (!line) {
    parts.push(`點在 (${Math.round(diag.tapX * 100)}%, ${Math.round(diag.tapY * 100)}%)`);
    parts.push(diag.contrast < minContrast ? `亮線對比 ${Math.round(diag.contrast)}，要 ${minContrast} 以上` : `亮線對比 ${Math.round(diag.contrast)}，但沿著它找不到夠長的直線`);
  } else {
    parts.push(diag.width > 0 ? `線寬 ${Math.round(diag.width)}px` : '細線');
    parts.push(`看得到 ${Math.round(line.visible * 100)}%`);
  }
  return '診斷：' + parts.join(' · ');
}
