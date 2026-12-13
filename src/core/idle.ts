/**
 * 閒置自動關閉螢幕的判斷。這裡只有規則，不碰螢幕、計時器或網路，所以可以直接測試。
 *
 * 計時畫面（起點、終點、單手機）平常讓螢幕保持亮著。沒有在計時、也沒有人操作，超過使用者設定的時間，
 * 就不再讓螢幕保持亮著，交給手機系統把螢幕關掉。App 沒辦法自己直接關螢幕，所以手機系統的螢幕逾時
 * 如果比這裡設定的還長，實際關閉的時間以系統為準。
 *
 * 時間一律用秒，由呼叫的人傳進來。
 */

/** 可以選的閒置時間（分鐘）；null = 不關閉 */
export const IDLE_CHOICES: readonly (number | null)[] = [1, 3, 5, 10, null];
export const DEFAULT_IDLE_MIN = 3;
/** 關閉前幾秒開始倒數提醒 */
export const WARN_LEAD_S = 30;
/**
 * 「正在計時」最多算多久。短跑一趟不會超過這個時間；超過多半是按了開始之後人走了、忘了按結束，
 * 不能因為這樣讓螢幕亮到沒電。
 */
export const BUSY_MAX_S = 15 * 60;

export type IdleView =
  /** 螢幕保持亮著 */
  | { state: 'awake' }
  /** 快要關了：畫面上倒數，碰一下就取消 */
  | { state: 'warning'; secondsLeft: number }
  /** 已經放手讓系統關螢幕。要有新的動靜才會回到 awake */
  | { state: 'released' };

/** 存檔裡的值 → 合法的選項。看不懂的值（舊版、壞檔）用預設 */
export function idleChoice(v: unknown): number | null {
  if (v === null) return null;
  return typeof v === 'number' && IDLE_CHOICES.includes(v) ? v : DEFAULT_IDLE_MIN;
}

export class IdleTimer {
  private last: number;
  /** 正在計時的來源（例如「口令進行中」「終點記錄中」）→ 從什麼時候開始 */
  private busy = new Map<string, number>();
  private released = false;

  /** [timeoutS]：閒置幾秒後關螢幕；null = 不關閉 */
  constructor(
    private timeoutS: number | null,
    now: number,
  ) {
    this.last = now;
  }

  /** 使用者改了設定：從現在重新算 */
  setTimeoutS(timeoutS: number | null, now: number) {
    this.timeoutS = timeoutS;
    this.activity(now);
  }

  /** 有動靜：有人碰螢幕、另一支裝置有人操作、收到比賽訊息、App 回到前景 */
  activity(now: number) {
    this.last = now;
    this.released = false;
  }

  /** 開始／結束計時。結束的那一刻也算動靜：成績剛出來，不要馬上關螢幕 */
  setBusy(key: string, on: boolean, now: number) {
    if (on) {
      if (!this.busy.has(key)) this.busy.set(key, now);
    } else if (this.busy.delete(key)) {
      this.activity(now);
    }
  }

  isBusy(now: number): boolean {
    for (const since of this.busy.values()) if (now - since < BUSY_MAX_S) return true;
    return false;
  }

  /** 現在螢幕該怎樣。時間到了會記住「已放手」，之後一直回傳 released，直到有新的動靜 */
  check(now: number): IdleView {
    if (this.released) return { state: 'released' };
    if (this.timeoutS === null || this.isBusy(now)) return { state: 'awake' };
    // 閒置時間從最後一次動靜算起；計時撐太久被截斷的話，從截斷的那一刻算起
    let from = this.last;
    for (const since of this.busy.values()) from = Math.max(from, since + BUSY_MAX_S);
    const left = from + this.timeoutS - now;
    if (left <= 0) {
      this.released = true;
      return { state: 'released' };
    }
    if (left <= Math.min(WARN_LEAD_S, this.timeoutS / 2)) return { state: 'warning', secondsLeft: Math.ceil(left) };
    return { state: 'awake' };
  }
}

export function sameIdleView(a: IdleView, b: IdleView): boolean {
  if (a.state !== b.state) return false;
  return a.state !== 'warning' || a.secondsLeft === (b as typeof a).secondsLeft;
}

/**
 * 兩支裝置連線時要一起亮、一起關：這一支有人操作或正在計時，就告訴另一支「這邊有動靜」。
 * 這裡決定什麼時候該送，避免每碰一下螢幕就送一個封包。
 * 只有自己這邊的動靜才送；收到對方的通知不會再轉送回去，否則兩支會互相叫醒、永遠不關。
 */
export class ActivityBeacon {
  private lastSent = Number.NEGATIVE_INFINITY;

  constructor(
    /** 連續操作時最快多久送一次 */
    private minGapS = 5,
    /** 計時中沒有人碰螢幕，也要每隔這麼久送一次 */
    private busyEveryS = 10,
  ) {}

  /** 自己這邊有人操作。回傳 true = 現在該送 */
  onActivity(now: number): boolean {
    if (now - this.lastSent < this.minGapS) return false;
    this.lastSent = now;
    return true;
  }

  /** 每秒呼叫一次。回傳 true = 現在該送 */
  onTick(now: number, busy: boolean): boolean {
    if (!busy || now - this.lastSent < this.busyEveryS) return false;
    this.lastSent = now;
    return true;
  }
}

/**
 * 另一支裝置多久沒消息就當作「沒有回應」（螢幕關了、App 被關、走出 Wi-Fi 範圍）。
 * 終點手機每 8 秒左右同步一輪，漏兩輪以上才算。
 */
export const PEER_QUIET_S = 25;

export function peerQuiet(lastHeardAt: number | null, now: number): boolean {
  return lastHeardAt !== null && now - lastHeardAt > PEER_QUIET_S;
}
