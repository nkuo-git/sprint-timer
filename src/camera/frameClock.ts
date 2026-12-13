/**
 * 相機影格時間 → 和 PrecisionClock.now() 同一個時基的「秒」。
 *
 * 兩件事要處理：
 *  1. 單位。VisionCamera 的 frame.timestamp 在 iOS 是秒，在 Android 是奈秒（CameraX 的
 *     ImageInfo.timestamp 原樣傳出來）。frameSeconds() 依大小判斷：開機後的秒數不可能超過 1e9。
 *  2. 時基。Android 的影格時間戳依手機而定（SENSOR_INFO_TIMESTAMP_SOURCE）：
 *     REALTIME 的手機和 now() 一樣是 elapsedRealtime；其他手機多半是 CLOCK_MONOTONIC
 *     （不含休眠時間），兩者差「開機以來休眠了多久」，可能是好幾個小時。
 *     FrameClock 用「影格送到 JS 時的 now() − 影格時間」來判斷是哪一種，算出要加回去的差值。
 */

/** frame.timestamp → 秒（可在 frame processor worklet 中呼叫） */
export function frameSeconds(ts: number): number {
  'worklet';
  return ts > 1e9 ? ts * 1e-9 : ts;
}

/**
 * same：影格時間和 now() 同時基。monotonic：差一個固定值（由系統量得，準確）。
 * estimated：兩種都對不上，只能用影格送達的延遲估計，會有幾十毫秒的誤差。
 */
export type FrameClockMode = 'pending' | 'same' | 'monotonic' | 'estimated';

export interface FrameClockOptions {
  /** CLOCK_BOOTTIME − CLOCK_MONOTONIC（秒）。iOS 為 0 */
  monotonicOffset: number;
  /** 系統說影格時間戳就是 elapsedRealtime（或 iOS 的 host time） */
  realtime: boolean;
  /** 對不上時假設的「曝光 → 送到 JS」延遲（秒） */
  latency?: number;
  /** 估計模式用前幾個樣本的最小延遲，之後固定不變（比賽中途時間不能跳） */
  samples?: number;
}

/** 影格從曝光到送到 JS 的延遲，合理範圍（秒） */
const LAG_MIN = -0.005;
const LAG_MAX = 0.25;

export class FrameClock {
  /** 影格時間（秒）加上這個值 = now() 時基 */
  offset = 0;
  mode: FrameClockMode = 'pending';
  private minLag = Infinity;
  private n = 0;

  constructor(private o: FrameClockOptions) {}

  /** 每收到一個影格的時間就呼叫：tFrame = frameSeconds(frame.timestamp)，now = 收到時的 PrecisionClock.now() */
  observe(tFrame: number, now: number): void {
    if (this.mode === 'same' || this.mode === 'monotonic') return;
    if (this.n >= (this.o.samples ?? 12)) return;
    const lag = now - tFrame;
    if (!Number.isFinite(lag)) return;
    this.n++;
    // 取最小值：JS 忙的時候影格會晚送到，最快送到的那次最接近真正的延遲
    if (lag < this.minLag) this.minLag = lag;
    const mono = this.o.monotonicOffset;
    const candidates = this.o.realtime ? [0, mono] : [mono, 0];
    for (const c of candidates) {
      const l = this.minLag - c;
      if (l > LAG_MIN && l < LAG_MAX) {
        this.offset = c;
        this.mode = c === 0 ? 'same' : 'monotonic';
        return;
      }
    }
    this.mode = 'estimated';
    this.offset = this.minLag - (this.o.latency ?? 0.05);
  }

  /** 換到 now() 時基 */
  toClock(tFrame: number): number {
    return tFrame + this.offset;
  }
}
