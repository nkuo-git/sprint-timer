/**
 * 手持、多人終點偵測（photo-finish 式）。
 *
 * 每一格沿著「追蹤到的終點線」取一小塊影像（patch）：列 = 沿著線的位置，欄 = 線左右的水平位移。
 * 因為 patch 是跟著線取的，手晃造成的左右位移已經被抵銷；上下位移另外用線兩側的直向亮度
 * 輪廓（跑道分道線是很好的特徵）對齊。所以 patch 等於是一段「穩定過的終點線影像」。
 *
 * 之後的流程：
 *  - 背景：待命前學 0.4 秒，記下每個取樣點亮度的最小/最大值（手晃時的自然變動也學進去）。
 *  - 前景：亮度超出背景範圍的點。
 *  - 終點攝影條（strip）：每格把線上那一欄存下來，橫軸就是時間——和正式比賽的終點攝影相同。
 *  - 跑者：線上的前景在「時間 × 位置」中連成一塊就是一位跑者（blob）。每一列記下身體前緣
 *    通過線的時間（用前後格前緣位置內插到次影格），最後取軀幹高度帶（身高 15%–50%）
 *    各列通過時間的第 25 百分位數，避開伸在前面的手臂。
 *  - 方向：每位跑者各自判斷。兩個方向的前緣都記下來，看哪一邊有「先在線的旁邊、下一格到線上」
 *    的列比較多。兩邊都沒有的不是跑者（光線變化讓線上突然變成前景），不算。
 *  - 影格率低（30fps）時，手臂、頭這些窄的部位可能上一格還在線的一側、這一格已經在另一側，
 *    從來沒有剛好壓在線上：這種列也算通過，用兩格的前緣位置內插。
 *  - 這個時間是自動建議值；介面上可以在終點攝影條上手動調整或補上被擋住的跑者。
 */
import type { LumaFrame } from './finishLine';
import { detectLine, lineTiltDeg, lineX, trackLine, TRACK_ROWS, type LineState } from './lineTracker';

export interface MultiConfig {
  /** 沿線取樣點數 */
  rows: number;
  /** 線左右取樣欄數（奇數）。這是高影格率時的欄數；影格率低時會加寬，見 maxCols */
  cols: number;
  /** 欄間距（px）。影格率低、需要的範圍超過 maxCols 欄時會加大 */
  colStep: number;
  /**
   * 欄數上限（奇數）。跑者每格移動的距離和影格間隔成正比：30fps 時近道跑者一格就移動上百 px，
   * 取樣範圍太窄會看不到「過線前」「過線後」的身體前緣，只能猜在兩格中間。
   * 所以取樣半寬 = 畫面寬 × 0.35 ×（影格間隔 ÷ 1/30 秒），不小於 cols 欄、不大於畫面寬 × 0.35。
   */
  maxCols: number;
  /** 取樣範圍往線的遠端（畫面上方）延伸多少倍線長：近道跑者的上半身會高過跑道遠緣 */
  aboveFactor: number;
  /** 亮度差門檻 */
  diffThreshold: number;
  /** 線上連續幾個取樣點是前景才算數 */
  minRunRows: number;
  /** 跑者最小高度（佔取樣範圍的比例） */
  minBlobFrac: number;
  /** 線上沒有前景超過這麼久，該跑者就算通過完畢（秒） */
  closeGapSec: number;
  /** 跑者方向：+1 左→右，−1 右→左，0 自動判斷 */
  direction: 0 | 1 | -1;
  /** 背景學習時間（秒） */
  learnSec: number;
  /** 終點攝影條每幾格送出一次 */
  stripChunkFrames: number;
  /** 衝線截圖縮小倍率 */
  thumbScale: number;
  /** 超過這麼久還在線上的不是跑者（有人站在線上），丟棄（秒） */
  maxBlobSec: number;
  /**
   * 同一個取樣點連續這麼久都是前景，就當成背景變了（光線變化、影子、有人把東西放在線旁、
   * 站在線上的人），併入背景。必須比 maxBlobSec 長，這樣它造成的假跑者會先被丟棄。
   * 沒有這個機制的話，背景一變那幾列就永遠是前景，之後通過的跑者會被併進去一起丟掉。
   */
  absorbSec: number;
  /** 整個取樣範圍幾乎都是前景（比例超過 relearnFrac）持續這麼久 = 整體光線或曝光變了，重新學背景（秒） */
  relearnAfterSec: number;
  relearnFrac: number;
  /**
   * 跑者的各列裡，至少要有這個比例是「前一格前景在線的旁邊、這一格到了線上」，
   * 也就是看得出是從旁邊移動過來的。光線變化造成的前景是憑空出現的，沒有這個過程。
   */
  minApproachFrac: number;
}

export function defaultMultiConfig(): MultiConfig {
  'worklet';
  return {
    rows: 160,
    cols: 33,
    colStep: 3,
    maxCols: 65,
    aboveFactor: 1.0,
    diffThreshold: 26,
    minRunRows: 3,
    minBlobFrac: 0.07,
    closeGapSec: 0.012,
    direction: 0,
    learnSec: 0.4,
    stripChunkFrames: 30,
    thumbScale: 4,
    maxBlobSec: 1.5,
    absorbSec: 1.6,
    relearnAfterSec: 0.4,
    relearnFrac: 0.9,
    minApproachFrac: 0.3,
  };
}

export interface Thumb {
  w: number;
  h: number;
  /** 灰階像素，長度 w*h */
  data: number[];
  /** 終點線在截圖上端與下端的 x（截圖像素） */
  lineXTop: number;
  lineXBot: number;
  t: number;
}

/**
 * 一位（可能的）跑者。和方向有關的資料兩個方向各記一份，長度 2N：
 * 索引 d·N + r，d = 0 是往右跑（+x），d = 1 是往左跑。
 */
interface Blob {
  id: number;
  lo: number;
  hi: number;
  startT: number;
  lastT: number;
  frames: number;
  mass: number;
  /** 各列第一次到線上（或跳過線）的那一格、以及前一格的時間 */
  postT: Float64Array;
  preT: Float64Array;
  /** 前一格、這一格身體前緣相對於線的位置（px，過線前為負）。沒有 = NaN */
  preE: Float64Array;
  postE: Float64Array;
  postSat: Uint8Array;
  /** 前緣速度樣本（px/秒），兩個方向各一組 */
  adv: number[][];
  thumb: Thumb | null;
}

export type FinishEvent =
  | {
      type: 'line';
      found: boolean;
      locked: boolean;
      /** 以下皆為 0–1 的畫面座標 */
      xTop: number;
      yTop: number;
      xBot: number;
      yBot: number;
      tiltDeg: number;
      /** 取樣範圍的上緣（0–1） */
      scanTop: number;
      /** 這一格終點線看得到的比例（0–1）。鎖定後明顯小於 1 = 線上有人或東西擋住 */
      visible: number;
      /**
       * 診斷用（畫面上顯示一行小字，使用者截圖回報時看得出程式實際看到什麼）：
       * 最近一次點擊的位置（0–1 影格座標）、點擊處亮條的對比（0–255，低於 MIN_CONTRAST 就找不到線）、
       * 鎖定的線寬（影格 px，量不出來為 0）、點擊次數
       */
      diag?: { tapX: number; tapY: number; contrast: number; width: number; taps: number };
    }
  | { type: 'armed'; t: number }
  /** 待命中終點線有一段時間完全找不到（跑出畫面或整條被擋住）。from、to 為本機時鐘（秒） */
  | { type: 'lineLost'; from: number; to: number }
  /**
   * 線上有東西通過但沒有算成跑者：
   *  - stayed：停在線上超過 maxBlobSec（站在線上的人、放在線上的東西）
   *  - appeared：不是從旁邊移動過來的（光線變化、影子）
   * t = 開始出現在線上的時間，sec = 持續多久
   */
  | { type: 'rejected'; t: number; reason: 'stayed' | 'appeared'; sec: number }
  | { type: 'direction'; direction: 1 | -1 }
  | {
      type: 'runner';
      id: number;
      /** 軀幹通過終點線的時間（秒，本機時鐘） */
      t: number;
      /** 跑者在取樣範圍中的列範圍（對應 strip 的 y） */
      rowLo: number;
      rowHi: number;
      /** 跑者在畫面中的上下範圍（0–1） */
      yTop: number;
      yBot: number;
      speedPxPerSec: number;
      frameInterval: number;
      /** 用來估計的軀幹列數 */
      rowsUsed: number;
      thumb: Thumb | null;
    }
  | {
      type: 'strip';
      /** 每一欄（影格）的時間 */
      t: number[];
      /** 灰階像素，一格接一格，每格 rows 個（由上到下） */
      d: number[];
      rows: number;
    };

/** 終點線完全找不到超過這麼久才回報 lineLost（秒） */
const LOST_REPORT_SEC = 0.3;

export type EnginePhase = 'idle' | 'aim' | 'learning' | 'armed';

export interface EngineState {
  cfg: MultiConfig;
  phase: EnginePhase;
  line: LineState | null;
  W: number;
  H: number;
  // patch 幾何（待命/瞄準時由線的端點決定）
  N: number;
  M: number;
  mid: number;
  /** 實際的欄間距（px） */
  step: number;
  yA: number;
  pitch: number;
  yTop0: number;
  yBot0: number;
  /** 上下位移（px），相對於點擊當下 */
  dy: number;
  lineHalfCols: number;
  /** 診斷用：最近一次點擊的位置（0–1）、點擊處亮條對比、點擊次數 */
  tapX: number;
  tapY: number;
  tapContrast: number;
  taps: number;
  // 直向輪廓（上下對齊用）
  profN: number;
  profRef: Float32Array;
  /** 兩條直向輪廓離線多遠（px） */
  profOff: number;
  // 橫向輪廓（左右對位用，線被擋住時代替線的追蹤）。hN = 0：沒在用
  hN: number;
  hHalf: number;
  hY: Int32Array;
  hX: Int32Array;
  hRef: Float32Array;
  /** 背景相對於點擊當下的左右位移（px） */
  dxH: number;
  hOk: boolean;
  /** 線的位置 − 背景位移（看得到整條線時記下來） */
  lineMinusBg: number;
  hSynced: boolean;
  // 背景範圍、目前值、前景
  mn: Float32Array;
  mx: Float32Array;
  cur: Float32Array;
  fg: Uint8Array;
  /** 各取樣點從什麼時候開始連續是前景（NaN = 現在不是前景） */
  fgSince: Float64Array;
  rowOk: Uint8Array;
  /** 各列在畫面內的欄範圍（線靠近畫面邊緣時，外側的欄會超出畫面） */
  jLo: Int16Array;
  jHi: Int16Array;
  /** 各列這一格：0 = 線上沒東西，1 = 線上有前景，2 = 從左邊跳過線，3 = 從右邊跳過線 */
  cRow: Uint8Array;
  prevC: Uint8Array;
  /** 身體前緣相對於線的位置，兩個方向各一份（索引 d·N + r，見 Blob） */
  eRow: Float64Array;
  satRow: Uint8Array;
  prevE: Float64Array;
  /**
   * 線旁邊的前景是不是正在「靠近」線（索引同 eRow）。剛通過的跑者還在線的另一側、正在遠離，
   * 不能把他當成下一位跑者「過線前的位置」，也不能當成「從那一側跳過線」。
   */
  apr: Uint8Array;
  prevApr: Uint8Array;
  prevT: number;
  dt: number;
  bright: number;
  learnStart: number;
  learnCount: number;
  /** 待命中重新學背景（整體光線變了）：這段期間不偵測。NaN = 沒有在重學 */
  relearnStart: number;
  /** 取樣範圍幾乎全是前景是從什麼時候開始的（NaN = 目前不是） */
  floodSince: number;
  /** 待命中終點線從什麼時候開始完全找不到（NaN = 目前找得到） */
  lostFrom: number;
  /** 最近一位跑者的方向（0 = 還不知道） */
  dir: 0 | 1 | -1;
  blobs: Blob[];
  nextId: number;
  stripT: number[];
  stripD: number[];
  lastTel: number;
  out: FinishEvent[];
}

export function createEngine(cfg: Partial<MultiConfig> = {}): EngineState {
  'worklet';
  const d = defaultMultiConfig();
  const c: MultiConfig = { ...d, ...cfg };
  if (c.cols % 2 === 0) c.cols += 1;
  if (c.maxCols % 2 === 0) c.maxCols += 1;
  if (c.maxCols < c.cols) c.maxCols = c.cols;
  if (c.absorbSec <= c.maxBlobSec) c.absorbSec = c.maxBlobSec + 0.1;
  const N = c.rows;
  const M = c.cols;
  return {
    cfg: c,
    phase: 'idle',
    line: null,
    W: 0,
    H: 0,
    N,
    M,
    mid: (M - 1) / 2,
    step: c.colStep,
    yA: 0,
    pitch: 1,
    yTop0: 0,
    yBot0: 0,
    dy: 0,
    lineHalfCols: 1,
    tapX: 0,
    tapY: 0,
    tapContrast: 0,
    taps: 0,
    profN: 0,
    profRef: new Float32Array(0),
    profOff: 0,
    hN: 0,
    hHalf: 0,
    hY: new Int32Array(2),
    hX: new Int32Array(2),
    hRef: new Float32Array(0),
    dxH: 0,
    hOk: false,
    lineMinusBg: 0,
    hSynced: false,
    mn: new Float32Array(N * M),
    mx: new Float32Array(N * M),
    cur: new Float32Array(N * M),
    fg: new Uint8Array(N * M),
    fgSince: new Float64Array(N * M),
    rowOk: new Uint8Array(N),
    jLo: new Int16Array(N),
    jHi: new Int16Array(N),
    cRow: new Uint8Array(N),
    prevC: new Uint8Array(N),
    eRow: new Float64Array(2 * N),
    satRow: new Uint8Array(2 * N),
    prevE: new Float64Array(2 * N),
    apr: new Uint8Array(2 * N),
    prevApr: new Uint8Array(2 * N),
    prevT: NaN,
    dt: NaN,
    bright: 0,
    learnStart: NaN,
    learnCount: 0,
    relearnStart: NaN,
    floodSince: NaN,
    lostFrom: NaN,
    dir: c.direction,
    blobs: [],
    nextId: 1,
    stripT: [],
    stripD: [],
    lastTel: -1,
    out: [],
  };
}

function lineEvent(eng: EngineState, found: boolean): FinishEvent {
  'worklet';
  const l = eng.line;
  const diag = { tapX: eng.tapX, tapY: eng.tapY, contrast: eng.tapContrast, width: l ? l.w : 0, taps: eng.taps };
  if (!l) return { type: 'line', found: false, locked: false, xTop: 0, yTop: 0, xBot: 0, yBot: 0, tiltDeg: 0, scanTop: 0, visible: 0, diag };
  return {
    type: 'line',
    found,
    locked: l.locked,
    xTop: lineX(l, l.yTop) / eng.W,
    yTop: l.yTop / eng.H,
    xBot: lineX(l, l.yBot) / eng.W,
    yBot: l.yBot / eng.H,
    tiltDeg: lineTiltDeg(l),
    scanTop: Math.max(0, eng.yA + eng.dy) / eng.H,
    visible: l.lostFrames > 0 ? 0 : Math.min(1, l.inliers / TRACK_ROWS),
    diag,
  };
}

/**
 * 上下對位每格搜尋的範圍（px）。影格率低時每格之間手晃得比較多，範圍放大一點；
 * 但不能太大：背景有規律的花紋（欄杆、磚牆）時，範圍一大就可能對到隔壁一格花紋上。
 */
function regRadius(eng: EngineState): number {
  'worklet';
  return eng.dt > 1 / 45 ? 6 : 4;
}

/**
 * 取上下對齊用的直向輪廓：線左右兩側各一欄（離線 profOff px），每 px 一點。
 * 第 i 點對應 y = yA + i − pad + dyInt。
 */
function sampleProfile(eng: EngineState, luma: Uint8Array, stride: number, dyInt: number, pad: number, out: Float32Array): void {
  'worklet';
  const l = eng.line!;
  const off = eng.profOff;
  const P = eng.profN + 2 * pad;
  const W = eng.W;
  const H = eng.H;
  const y0 = Math.round(eng.yA) - pad + dyInt;
  for (let i = 0; i < P; i++) {
    const y = y0 + i;
    if (y < 0 || y >= H) {
      out[i] = -1;
      out[P + i] = -1;
      continue;
    }
    const xl = l.x0 + l.slope * (y - l.y0);
    const xa = Math.round(xl - off);
    const xb = Math.round(xl + off);
    out[i] = xa >= 0 && xa < W ? luma[y * stride + xa] : -1;
    out[P + i] = xb >= 0 && xb < W ? luma[y * stride + xb] : -1;
  }
}

/**
 * 兩組一維亮度輪廓（各 2 條）的最佳位移。ref 每條 P 點；cur 每條 P + 2R 點，第 R 點對應 ref 的第 0 點。
 * 逐一比對 ±R 的位移（差異有上限，被跑者擋住的點影響有限），再用拋物線取次像素。
 * 沒有特徵（整片均勻，每個位移都差不多）回傳 NaN。
 */
function bestShift(ref: Float32Array, cur: Float32Array, P: number, R: number): number {
  'worklet';
  const PW = P + 2 * R;
  const g = globalThis as any;
  // 整體亮度差（曝光、光線變了）：先扣掉，不然每個位移的差異都一樣大，會亂選。
  // 取中位數：跑者擋住一部分（不到一半）也不受影響。
  let hist: Int32Array = g.__mfHist;
  if (!hist) {
    hist = new Int32Array(511);
    g.__mfHist = hist;
  }
  for (let i = 0; i < 511; i++) hist[i] = 0;
  let cntAll = 0;
  for (let c = 0; c < 2; c++) {
    const ro = c * P;
    const co = c * PW + R;
    for (let i = 0; i < P; i += 2) {
      const r = ref[ro + i];
      const v = cur[co + i];
      if (r < 0 || v < 0) continue;
      hist[Math.round(v - r) + 255]++;
      cntAll++;
    }
  }
  let bias = 0;
  if (cntAll > P * 0.2) {
    let acc = 0;
    for (let i = 0; i < 511; i++) {
      acc += hist[i];
      if (acc * 2 >= cntAll) {
        bias = i - 255;
        break;
      }
    }
  }
  let best = 1e18;
  let bestS = 0;
  let worst = 0;
  const sad: number[] = [];
  for (let s = -R; s <= R; s++) {
    let sum = 0;
    let cnt = 0;
    for (let c = 0; c < 2; c++) {
      const ro = c * P;
      const co = c * PW + R + s;
      for (let i = 0; i < P; i += 2) {
        const r = ref[ro + i];
        const v = cur[co + i];
        if (r < 0 || v < 0) continue;
        let d = v - r - bias;
        if (d < 0) d = -d;
        sum += d > 45 ? 45 : d;
        cnt++;
      }
    }
    const m = cnt > P * 0.3 ? sum / cnt : 1e9;
    sad.push(m);
    if (m < best) {
      best = m;
      bestS = s;
    }
    if (m > worst && m < 1e8) worst = m;
  }
  if (!(best < 1e8 && worst - best > 1.5)) return NaN;
  let sub = 0;
  const k = bestS + R;
  if (k > 0 && k < 2 * R && sad[k - 1] < 1e8 && sad[k + 1] < 1e8) {
    const den = sad[k - 1] - 2 * sad[k] + sad[k + 1];
    if (den > 1e-6) sub = (0.5 * (sad[k - 1] - sad[k + 1])) / den;
  }
  return bestS + sub;
}

function scratch(name: string, n: number): Float32Array {
  'worklet';
  const g = globalThis as any;
  let a: Float32Array = g[name];
  if (!a || a.length !== n) {
    a = new Float32Array(n);
    g[name] = a;
  }
  return a;
}

/** 估計這一格相對於點擊當下的上下位移，更新 eng.dy。沒有特徵時維持原值。 */
function registerVertical(eng: EngineState, luma: Uint8Array, stride: number): void {
  'worklet';
  const P = eng.profN;
  const R = regRadius(eng);
  const cur = scratch('__mfProf', (P + 2 * R) * 2);
  const dyInt = Math.round(eng.dy);
  sampleProfile(eng, luma, stride, dyInt, R, cur);
  const s = bestShift(eng.profRef, cur, P, R);
  if (s === s) eng.dy = dyInt + s;
  const l = eng.line!;
  l.yTop = eng.yTop0 + eng.dy;
  l.yBot = eng.yBot0 + eng.dy;
}

/**
 * 左右對位用的橫向輪廓：取樣範圍最上面（高過近道跑者的頭）挑兩列，每 px 一點。
 * 第 i 點對應 x = hX[c] − hHalf − pad + dxInt + i。
 */
function sampleRows(eng: EngineState, luma: Uint8Array, stride: number, dxInt: number, pad: number, out: Float32Array): void {
  'worklet';
  const P = eng.hN + 2 * pad;
  const W = eng.W;
  const H = eng.H;
  const dyInt = Math.round(eng.dy);
  for (let c = 0; c < 2; c++) {
    const y = eng.hY[c] + dyInt;
    const x0 = eng.hX[c] - eng.hHalf - pad + dxInt;
    const o = c * P;
    if (y < 0 || y >= H) {
      for (let i = 0; i < P; i++) out[o + i] = -1;
      continue;
    }
    for (let i = 0; i < P; i++) {
      const x = x0 + i;
      out[o + i] = x >= 0 && x < W ? luma[y * stride + x] : -1;
    }
  }
}

/**
 * 準備左右對位：在取樣範圍最上面 30% 找兩列直向邊緣最多的（背景的柱子、看台、樹）。
 * 終點線被跑者整條擋住時，線的位置只能外推；手還在晃，外推會偏掉。
 * 這時改看背景往左右移了多少，線就跟著移多少。背景沒有特徵（整片天空）就不用，照舊外推。
 */
function setupHorizontal(eng: EngineState, luma: Uint8Array, stride: number): void {
  'worklet';
  const l = eng.line!;
  const W = eng.W;
  const H = eng.H;
  const half = Math.floor(Math.min(W * 0.3, 240));
  eng.hHalf = half;
  eng.hN = 0;
  eng.dxH = 0;
  eng.hOk = false;
  eng.hSynced = false;
  const scanH = eng.pitch * (eng.N - 1);
  let e1 = 0;
  let e2 = 0;
  let y1 = -1;
  let y2 = -1;
  for (let k = 0; k < 8; k++) {
    const y = Math.round(eng.yA + (scanH * 0.3 * (k + 0.5)) / 8);
    if (y < 0 || y >= H) continue;
    const xc = Math.round(l.x0 + l.slope * (y - l.y0));
    let e = 0;
    for (let x = Math.max(0, xc - half); x < Math.min(W - 2, xc + half); x++) {
      const d = luma[y * stride + x + 2] - luma[y * stride + x];
      e += d < 0 ? -d : d;
    }
    if (e > e1) {
      e2 = e1;
      y2 = y1;
      e1 = e;
      y1 = y;
    } else if (e > e2) {
      e2 = e;
      y2 = y;
    }
  }
  if (y1 < 0 || y2 < 0) return;
  eng.hY[0] = y1;
  eng.hY[1] = y2;
  eng.hX[0] = Math.round(l.x0 + l.slope * (y1 - l.y0));
  eng.hX[1] = Math.round(l.x0 + l.slope * (y2 - l.y0));
  eng.hN = 2 * half + 1;
  eng.hRef = new Float32Array(eng.hN * 2);
  sampleRows(eng, luma, stride, 0, 0, eng.hRef);
}

// 注意順序：worklets 的 Babel plugin 會把每個 'worklet' 函式改寫成 const，並在「定義當下」抓住它用到的其他函式。
// 所以被呼叫的函式一定要寫在呼叫它的函式「前面」：寫在後面的話，打包後抓到的是 undefined，
// 在手機的相機執行緒上一呼叫就中斷（Node 測試沒有經過這個 plugin，函式宣告會提升，測不出來）。
// setupGeometry 用到 setupHorizontal，所以放在它後面。test/workletBuild.test.ts 會檢查這件事。
/** 設定 patch 幾何（點擊辨識到線之後） */
function setupGeometry(eng: EngineState, luma: Uint8Array, stride: number): void {
  'worklet';
  const l = eng.line!;
  const c = eng.cfg;
  // 取樣寬度依影格率決定（見 MultiConfig.maxCols）
  const dt = eng.dt === eng.dt ? eng.dt : 1 / 30;
  const minHalf = ((c.cols - 1) / 2) * c.colStep;
  let half = eng.W * 0.35 * dt * 30;
  if (half > eng.W * 0.35) half = eng.W * 0.35;
  if (half < minHalf) half = minHalf;
  const maxSide = (c.maxCols - 1) / 2;
  const step = Math.max(c.colStep, Math.ceil(half / maxSide));
  const side = Math.min(maxSide, Math.ceil(half / step));
  const M = 2 * side + 1;
  eng.step = step;
  eng.mid = side;
  if (M !== eng.M) {
    const N = eng.N;
    eng.M = M;
    eng.mn = new Float32Array(N * M);
    eng.mx = new Float32Array(N * M);
    eng.cur = new Float32Array(N * M);
    eng.fg = new Uint8Array(N * M);
    eng.fgSince = new Float64Array(N * M);
  }
  const span = l.yBot - l.yTop;
  const top = Math.max(0, l.yTop - span * eng.cfg.aboveFactor);
  const bot = Math.min(eng.H - 2, l.yBot + span * 0.04);
  eng.yA = top;
  eng.pitch = (bot - top) / (eng.N - 1);
  eng.yTop0 = l.yTop;
  eng.yBot0 = l.yBot;
  eng.dy = 0;
  // 線本身佔的欄數（單側）。量得到線寬就用線寬（多留 2px）：這個範圍的邊界如果剛好落在線的邊緣上，
  // 手一晃邊緣那一欄就忽亮忽暗，會被當成「線兩側都有東西」而提早觸發
  const halfW = l.w > 0 ? l.w * 0.5 + 2 : l.h * 0.5 + 1;
  eng.lineHalfCols = Math.max(1, Math.ceil(halfW / step));
  eng.profN = Math.max(8, Math.floor(bot - top));
  // 兩條輪廓要離得夠開：慢慢通過的近道跑者很寬，離線太近的話兩條會同時被他擋住，上下對位就會亂掉
  eng.profOff = Math.max(side * step, Math.round(eng.W * 0.3));
  eng.profRef = new Float32Array(eng.profN * 2);
  sampleProfile(eng, luma, stride, 0, 0, eng.profRef);
  setupHorizontal(eng, luma, stride);
}

/** 估計背景相對於點擊當下的左右位移（eng.dxH）。eng.hOk：這一格有沒有量到 */
function registerHorizontal(eng: EngineState, luma: Uint8Array, stride: number): void {
  'worklet';
  eng.hOk = false;
  const P = eng.hN;
  if (P === 0) return;
  // 左右手晃通常比上下大，而且線跟丟時更需要它：範圍比上下對位大一點
  const R = regRadius(eng) * 2;
  const cur = scratch('__mfRows', (P + 2 * R) * 2);
  const dxInt = Math.round(eng.dxH);
  sampleRows(eng, luma, stride, dxInt, R, cur);
  const s = bestShift(eng.hRef, cur, P, R);
  if (s !== s) return;
  eng.dxH = dxInt + s;
  eng.hOk = true;
}

/**
 * 沿線取 patch 到 eng.cur。線靠近畫面邊緣時，超出畫面的欄不取（jLo/jHi 記下各列有效的欄範圍）；
 * 線本身那幾欄也超出畫面的列整列不用。
 */
function samplePatch(eng: EngineState, luma: Uint8Array, stride: number): void {
  'worklet';
  const l = eng.line!;
  const N = eng.N;
  const M = eng.M;
  const mid = eng.mid;
  const step = eng.step;
  const W = eng.W;
  const H = eng.H;
  const need = eng.lineHalfCols + 1;
  const dyInt = Math.round(eng.dy);
  for (let i = 0; i < N; i++) {
    const y = Math.round(eng.yA + i * eng.pitch) + dyInt;
    const xl = l.x0 + l.slope * (y - l.y0);
    const xa = Math.round(xl - mid * step);
    const j0 = xa < 0 ? Math.ceil(-xa / step) : 0;
    const j1 = xa + (M - 1) * step >= W ? Math.floor((W - 1 - xa) / step) : M - 1;
    if (y < 0 || y >= H - 1 || j0 > mid - need || j1 < mid + need) {
      eng.rowOk[i] = 0;
      continue;
    }
    eng.rowOk[i] = 1;
    eng.jLo[i] = j0;
    eng.jHi[i] = j1;
    const o = y * stride + xa;
    const o2 = o + stride;
    const p = i * M;
    for (let j = j0; j <= j1; j++) {
      const k = j * step;
      eng.cur[p + j] = (luma[o + k] + luma[o2 + k]) * 0.5;
    }
  }
}

/**
 * 背景範圍往左右各放寬一欄：線被跑者整條擋住的那幾格，線的位置是外推的，
 * 會有 1–3px 誤差，背景紋理的邊緣不能因此被當成前景。
 * 線本身那幾欄不放寬（否則白線旁邊的跑道會被併進白線的範圍）。
 */
function dilateBackground(eng: EngineState): void {
  'worklet';
  const N = eng.N;
  const M = eng.M;
  const zl = eng.mid - eng.lineHalfCols;
  const zr = eng.mid + eng.lineHalfCols;
  const a = new Float32Array(M);
  const b = new Float32Array(M);
  for (let i = 0; i < N; i++) {
    const p = i * M;
    for (let j = 0; j < M; j++) {
      a[j] = eng.mn[p + j];
      b[j] = eng.mx[p + j];
    }
    for (let j = 0; j < M; j++) {
      if (j >= zl && j <= zr) continue;
      for (let d = -1; d <= 1; d += 2) {
        const k = j + d;
        if (k < 0 || k >= M || (k >= zl && k <= zr)) continue;
        if (a[k] < eng.mn[p + j]) eng.mn[p + j] = a[k];
        if (b[k] > eng.mx[p + j]) eng.mx[p + j] = b[k];
      }
    }
  }
}

function median(a: number[]): number {
  'worklet';
  if (a.length === 0) return NaN;
  const s = a.slice().sort((p, q) => p - q);
  return s[s.length >> 1];
}

function newBlob(eng: EngineState, t: number): Blob {
  'worklet';
  const N = eng.N;
  const b: Blob = {
    id: eng.nextId++,
    lo: N,
    hi: -1,
    startT: t,
    lastT: NaN,
    frames: 0,
    mass: 0,
    postT: new Float64Array(N),
    preT: new Float64Array(N),
    preE: new Float64Array(2 * N),
    postE: new Float64Array(2 * N),
    postSat: new Uint8Array(2 * N),
    adv: [[], []],
    thumb: null,
  };
  for (let i = 0; i < N; i++) {
    b.preT[i] = NaN;
    b.postT[i] = NaN;
  }
  for (let i = 0; i < 2 * N; i++) {
    b.preE[i] = NaN;
    b.postE[i] = NaN;
  }
  return b;
}

function mergeBlobs(a: Blob, b: Blob, N: number): void {
  'worklet';
  for (let r = 0; r < N; r++) {
    const q = b.postT[r];
    if (q === q && !(a.postT[r] <= q)) {
      a.postT[r] = q;
      a.preT[r] = b.preT[r];
      for (let d = 0; d < 2; d++) {
        const k = d * N + r;
        a.postE[k] = b.postE[k];
        a.postSat[k] = b.postSat[k];
        a.preE[k] = b.preE[k];
      }
    }
  }
  if (b.lo < a.lo) a.lo = b.lo;
  if (b.hi > a.hi) a.hi = b.hi;
  if (b.startT < a.startT) a.startT = b.startT;
  if (b.lastT > a.lastT) a.lastT = b.lastT;
  a.frames = Math.max(a.frames, b.frames);
  a.mass += b.mass;
  for (let d = 0; d < 2; d++) for (let i = 0; i < b.adv[d].length; i++) a.adv[d].push(b.adv[d][i]);
  if (!a.thumb) a.thumb = b.thumb;
}

function takeThumb(eng: EngineState, luma: Uint8Array, stride: number, t: number): Thumb {
  'worklet';
  const s = eng.cfg.thumbScale;
  const w = Math.floor(eng.W / s);
  const h = Math.floor(eng.H / s);
  const data: number[] = new Array(w * h);
  let k = 0;
  for (let y = 0; y < h; y++) {
    const o = y * s * stride;
    for (let x = 0; x < w; x++) data[k++] = luma[o + x * s];
  }
  const l = eng.line!;
  return { w, h, data, lineXTop: lineX(l, 0) / s, lineXBot: lineX(l, eng.H - 1) / s, t };
}

/** 某一列身體前緣通過終點線的時間（次影格）。k = d·N + r（d：方向），v：前緣速度 */
function rowTime(b: Blob, r: number, k: number, v: number, dt: number): number {
  'worklet';
  const q = b.postT[r];
  const e1 = b.postE[k];
  if (q !== q || e1 !== e1) return NaN;
  const p = b.preT[r];
  const e0 = b.preE[k];
  const hasPre = e0 === e0;
  const sat = b.postSat[k] === 1;
  if (hasPre && !sat) {
    // 過線前、後各有一個前緣位置：線性內插
    return p + ((0 - e0) / (e1 - e0)) * (q - p);
  }
  if (hasPre && v > 0) {
    const tt = p - e0 / v;
    return tt > q ? q : tt;
  }
  if (!sat && v > 0) {
    const tt = q - e1 / v;
    return tt < q - dt ? q - dt : tt;
  }
  return q - dt / 2;
}

function finalizeBlob(eng: EngineState, b: Blob): void {
  'worklet';
  const N = eng.N;
  const hgt = b.hi - b.lo + 1;
  const minRows = Math.max(4, Math.round(N * eng.cfg.minBlobFrac));
  if (hgt < minRows || b.mass < minRows * 1.5) return;
  if (b.lastT - b.startT > eng.cfg.maxBlobSec) {
    eng.out.push({ type: 'rejected', t: b.startT, reason: 'stayed', sec: b.lastT - b.startT });
    return;
  }
  // 方向：哪一邊有比較多列是「前一格在線的旁邊、這一格到線上」
  let nPost = 0;
  let nPreR = 0;
  let nPreL = 0;
  for (let r = b.lo; r <= b.hi; r++) {
    if (b.postT[r] !== b.postT[r]) continue;
    nPost++;
    if (b.preE[r] === b.preE[r]) nPreR++;
    if (b.preE[N + r] === b.preE[N + r]) nPreL++;
  }
  const want = eng.cfg.direction;
  const d = want === 1 ? 0 : want === -1 ? 1 : nPreR >= nPreL ? 0 : 1;
  // 跑者是從旁邊移動到線上的。線上的前景如果是憑空出現（光線、曝光變化），那不是跑者
  const nPre = d === 0 ? nPreR : nPreL;
  if (nPre < 2 || nPre < nPost * eng.cfg.minApproachFrac) {
    eng.out.push({ type: 'rejected', t: b.startT, reason: 'appeared', sec: b.lastT - b.startT });
    return;
  }
  const dirSign: 1 | -1 = d === 0 ? 1 : -1;
  if (eng.dir !== dirSign) {
    eng.dir = dirSign;
    eng.out.push({ type: 'direction', direction: dirSign });
  }
  const dt = eng.dt === eng.dt ? eng.dt : 0;
  const v = median(b.adv[d]);
  // 軀幹高度帶：身高的 15%–50%（頭約佔上面 13%，腰約在一半）
  const ta = b.lo + Math.floor(hgt * 0.15);
  const tb = b.lo + Math.ceil(hgt * 0.5);
  let times: number[] = [];
  for (let r = ta; r <= tb; r++) {
    const tt = rowTime(b, r, d * N + r, v, dt);
    if (tt === tt) times.push(tt);
  }
  if (times.length < 3) {
    times = [];
    for (let r = b.lo; r <= b.hi; r++) {
      const tt = rowTime(b, r, d * N + r, v, dt);
      if (tt === tt) times.push(tt);
    }
  }
  if (times.length === 0) return;
  times.sort((p, q) => p - q);
  // 第 25 百分位數：比軀幹早的少數幾列是伸在前面的手臂
  const t = times[Math.floor((times.length - 1) * 0.25)];
  const yPx = (r: number) => eng.yA + r * eng.pitch + eng.dy;
  eng.out.push({
    type: 'runner',
    id: b.id,
    t,
    rowLo: b.lo,
    rowHi: b.hi,
    yTop: yPx(b.lo) / eng.H,
    yBot: yPx(b.hi) / eng.H,
    speedPxPerSec: v === v ? v : 0,
    frameInterval: dt,
    rowsUsed: times.length,
    thumb: b.thumb,
  });
}

function flushStrip(eng: EngineState): void {
  'worklet';
  if (eng.stripT.length === 0) return;
  eng.out.push({ type: 'strip', t: eng.stripT, d: eng.stripD, rows: eng.N });
  eng.stripT = [];
  eng.stripD = [];
}

/** 忘掉上一格各列的狀態（剛待命、剛重學背景：上一格沒有可比較的前景） */
function clearPrev(eng: EngineState): void {
  'worklet';
  for (let i = 0; i < 2 * eng.N; i++) {
    eng.prevE[i] = NaN;
    eng.prevApr[i] = 0;
  }
  for (let i = 0; i < eng.N; i++) eng.prevC[i] = 0;
}

/** 這一格線上那一欄存進終點攝影條 */
function pushStrip(eng: EngineState, t: number): void {
  'worklet';
  const N = eng.N;
  const M = eng.M;
  const mid = eng.mid;
  eng.stripT.push(t);
  for (let i = 0; i < N; i++) eng.stripD.push(eng.rowOk[i] ? Math.round(eng.cur[i * M + mid]) : 0);
  if (eng.stripT.length >= eng.cfg.stripChunkFrames) flushStrip(eng);
}

/**
 * 用這一格更新背景範圍（各取樣點亮度的最小/最大值）。first = 重新開始學。
 * 沒學到的點（一直在畫面外）是 NaN，之後第一次進到畫面時才學。
 */
function learnFrame(eng: EngineState, first: boolean): void {
  'worklet';
  const N = eng.N;
  const M = eng.M;
  const cur = eng.cur;
  const mn = eng.mn;
  const mx = eng.mx;
  if (first) {
    for (let q = 0; q < N * M; q++) {
      mn[q] = NaN;
      mx[q] = NaN;
    }
  }
  for (let i = 0; i < N; i++) {
    if (!eng.rowOk[i]) continue;
    const p = i * M;
    const j1 = eng.jHi[i];
    for (let j = eng.jLo[i]; j <= j1; j++) {
      const v = cur[p + j];
      const lo = mn[p + j];
      if (lo !== lo || v < lo) mn[p + j] = v;
      const hi = mx[p + j];
      if (hi !== hi || v > hi) mx[p + j] = v;
    }
  }
}

/** 使用者點擊畫面（nx, ny 為 0–1 畫面座標）。下一格 engineStep 會用這一格影像辨識。 */
export function engineTap(eng: EngineState, f: LumaFrame, nx: number, ny: number): boolean {
  'worklet';
  eng.W = f.width;
  eng.H = f.height;
  const dbg = [0];
  const l = detectLine(f.luma, f.stride, f.width, f.height, nx * f.width, ny * f.height, dbg);
  eng.tapX = nx;
  eng.tapY = ny;
  eng.tapContrast = dbg[0];
  eng.taps++;
  if (!l) {
    eng.line = null;
    eng.phase = 'idle';
    eng.out.push(lineEvent(eng, false));
    return false;
  }
  eng.line = l;
  eng.phase = 'aim';
  eng.blobs = [];
  setupGeometry(eng, f.luma, f.stride);
  eng.out.push(lineEvent(eng, true));
  return true;
}

/** 開始學背景，學完自動進入待命（會送出 'armed' 事件）。需要先鎖定終點線。 */
export function engineArm(eng: EngineState): boolean {
  'worklet';
  if (!eng.line || !eng.line.locked) return false;
  flushStrip(eng);
  eng.phase = 'learning';
  eng.learnStart = NaN;
  eng.learnCount = 0;
  eng.blobs = [];
  eng.dir = eng.cfg.direction;
  eng.bright = 0;
  eng.relearnStart = NaN;
  eng.floodSince = NaN;
  eng.lostFrom = NaN;
  for (let q = 0; q < eng.N * eng.M; q++) eng.fgSince[q] = NaN;
  clearPrev(eng);
  return true;
}

/** 停止記錄（保留終點線鎖定），把還沒送出的資料送出 */
export function engineStop(eng: EngineState): void {
  'worklet';
  if (eng.phase === 'armed') {
    for (let i = 0; i < eng.blobs.length; i++) finalizeBlob(eng, eng.blobs[i]);
    eng.blobs = [];
    flushStrip(eng);
    if (eng.lostFrom === eng.lostFrom && eng.prevT - eng.lostFrom >= LOST_REPORT_SEC) {
      eng.out.push({ type: 'lineLost', from: eng.lostFrom, to: eng.prevT });
    }
  }
  eng.lostFrom = NaN;
  if (eng.line) eng.phase = 'aim';
}

/**
 * 每一格呼叫一次。回傳這一格產生的事件（可能是空陣列）。
 */
export function engineStep(eng: EngineState, f: LumaFrame): FinishEvent[] {
  'worklet';
  const out = eng.out;
  eng.out = [];
  eng.W = f.width;
  eng.H = f.height;
  const t = f.t;
  if (eng.prevT === eng.prevT) {
    const d = t - eng.prevT;
    // 超過半秒不是正常的影格間隔（相機暫停過，或時基剛被修正）：不拿來算影格率
    if (d > 0 && d < 0.5) eng.dt = eng.dt === eng.dt ? eng.dt * 0.9 + d * 0.1 : d;
  }
  const l = eng.line;
  if (!l || eng.phase === 'idle') {
    eng.prevT = t;
    return out;
  }
  const luma = f.luma;
  const stride = f.stride;
  const wasLocked = l.locked;
  trackLine(l, luma, stride, f.width, f.height, eng.dt === eng.dt ? eng.dt : 1 / 30);
  registerVertical(eng, luma, stride);
  registerHorizontal(eng, luma, stride);
  if (eng.hOk) {
    if (l.lostFrames === 0 && l.inliers >= 17) {
      // 整條線都看得到：記下線和背景的相對位置
      eng.lineMinusBg = l.x0 - eng.dxH;
      eng.hSynced = true;
    } else if (l.lostFrames > 0 && eng.hSynced) {
      // 線被擋住：背景移了多少，線就移了多少（比照原本速度外推準）
      l.x0 = eng.lineMinusBg + eng.dxH;
      l.vx = 0;
    }
  }
  // 線中斷一陣子後重新出現，位置卻和當時用的差很多：中斷期間取樣的位置是錯的
  //（手晃太快跟丟了），那段時間線上的「前景」不可信，進行中的跑者全部作廢
  const jumpMax = Math.max(16, eng.step * 4);
  if (l.jump > jumpMax || l.jump < -jumpMax) {
    eng.blobs = [];
    clearPrev(eng);
  }
  eng.out = out;
  if (t - eng.lastTel >= 0.1 || t < eng.lastTel || l.locked !== wasLocked) {
    eng.lastTel = t;
    out.push(lineEvent(eng, true));
  }
  // 待命中整條線找不到的時段（跑者短暫擋住整條線很正常，夠久才回報）
  if (eng.phase === 'armed' && l.lostFrames > 0) {
    if (eng.lostFrom !== eng.lostFrom) eng.lostFrom = t;
  } else if (eng.lostFrom === eng.lostFrom) {
    if (eng.phase === 'armed' && t - eng.lostFrom >= LOST_REPORT_SEC) out.push({ type: 'lineLost', from: eng.lostFrom, to: t });
    eng.lostFrom = NaN;
  }
  if (eng.phase === 'aim') {
    eng.prevT = t;
    eng.out = [];
    return out;
  }

  samplePatch(eng, luma, stride);
  const N = eng.N;
  const M = eng.M;
  const mid = eng.mid;
  const cur = eng.cur;
  const mn = eng.mn;
  const mx = eng.mx;

  if (eng.phase === 'learning') {
    if (eng.learnStart !== eng.learnStart) eng.learnStart = t;
    learnFrame(eng, eng.learnCount === 0);
    eng.learnCount++;
    if (t - eng.learnStart >= eng.cfg.learnSec && eng.learnCount >= 8) {
      dilateBackground(eng);
      eng.phase = 'armed';
      out.push({ type: 'armed', t });
    }
    eng.prevT = t;
    eng.out = [];
    return out;
  }

  // ---- armed：整體光線變了，重新學背景中（這段期間不偵測，終點攝影條照錄） ----
  if (eng.relearnStart === eng.relearnStart) {
    learnFrame(eng, eng.learnCount === 0);
    eng.learnCount++;
    if (t - eng.relearnStart >= eng.cfg.learnSec && eng.learnCount >= 8) {
      dilateBackground(eng);
      eng.relearnStart = NaN;
    }
    pushStrip(eng, t);
    clearPrev(eng);
    eng.prevT = t;
    eng.out = [];
    return out;
  }

  // ---- armed：前景 ----
  const thr = eng.cfg.diffThreshold;
  const absorb = eng.cfg.absorbSec;
  const fg = eng.fg;
  const fgSince = eng.fgSince;
  const br = eng.bright;
  let bsum = 0;
  let bcnt = 0;
  let fgCount = 0;
  let validCount = 0;
  for (let i = 0; i < N; i++) {
    const p = i * M;
    if (!eng.rowOk[i]) {
      for (let j = 0; j < M; j++) fg[p + j] = 0;
      continue;
    }
    const j0 = eng.jLo[i];
    const j1 = eng.jHi[i];
    for (let j = 0; j < j0; j++) fg[p + j] = 0;
    for (let j = j1 + 1; j < M; j++) fg[p + j] = 0;
    for (let j = j0; j <= j1; j++) {
      const q = p + j;
      const v = cur[q] - br;
      const lo = mn[q];
      const hi = mx[q];
      validCount++;
      if (lo !== lo) {
        // 學背景時這一點在畫面外（線靠近畫面邊緣，手一晃才進到畫面裡）：現在學
        mn[q] = v;
        mx[q] = v;
        fg[q] = 0;
        fgSince[q] = NaN;
        continue;
      }
      if (v > hi + thr || v < lo - thr) {
        const since = fgSince[q];
        if (since !== since) {
          fgSince[q] = t;
        } else if (t - since > absorb) {
          // 一直是前景：不是跑者，是背景變了（見 MultiConfig.absorbSec）
          mn[q] = v;
          mx[q] = v;
          fg[q] = 0;
          fgSince[q] = NaN;
          continue;
        }
        fg[q] = 1;
        fgCount++;
      } else {
        fg[q] = 0;
        fgSince[q] = NaN;
        // 背景範圍：超出就立刻放寬，否則慢慢收窄，跟上光線變化
        if (v < lo) mn[q] = v;
        else mn[q] = lo + (v - lo) * 0.002;
        if (v > hi) mx[q] = v;
        else mx[q] = hi + (v - hi) * 0.002;
        bsum += cur[q] - (lo + hi) * 0.5;
        bcnt++;
      }
    }
  }
  // 整體亮度偏移（自動曝光在跑者經過時會變）
  if (bcnt > validCount * 0.3) eng.bright = eng.bright * 0.8 + (bsum / bcnt) * 0.2;

  // 幾乎整個取樣範圍都是前景而且持續一陣子：不是跑者（跑者一下就過去了），是整體光線或曝光變了。
  // 重新學背景，這段期間線上的東西都不算。
  if (validCount > 0 && fgCount > validCount * eng.cfg.relearnFrac) {
    if (eng.floodSince !== eng.floodSince) eng.floodSince = t;
    else if (t - eng.floodSince >= eng.cfg.relearnAfterSec) {
      eng.floodSince = NaN;
      eng.relearnStart = t;
      eng.bright = 0;
      eng.blobs = [];
      for (let q = 0; q < N * M; q++) fgSince[q] = NaN;
      learnFrame(eng, true);
      eng.learnCount = 1;
      pushStrip(eng, t);
      clearPrev(eng);
      eng.prevT = t;
      eng.out = [];
      return out;
    }
  } else {
    eng.floodSince = NaN;
  }

  // 白衣服蓋在白線上看不出差異：線兩側都是前景時，線上也算前景
  const lhc = eng.lineHalfCols;
  const jL = mid - lhc - 1;
  const jR = mid + lhc + 1;
  if (jL >= 0 && jR < M) {
    for (let i = 0; i < N; i++) {
      const p = i * M;
      if (fg[p + jL] && fg[p + jR]) for (let j = jL + 1; j < jR; j++) fg[p + j] = 1;
    }
  }

  // ---- 每一列：線上是否有前景、身體前緣相對於線的位置（兩個方向都算） ----
  // 往右跑（d = 0）：前緣是身體最右邊，過線前在線的左邊（負值）。往左跑（d = 1）相反。
  const step = eng.step;
  const cRow = eng.cRow;
  const prevC = eng.prevC;
  const eRow = eng.eRow;
  const satRow = eng.satRow;
  const prevE = eng.prevE;
  const apr = eng.apr;
  const prevApr = eng.prevApr;
  const pt = eng.prevT;
  // 影格率低時，窄的部位一格就能從線的一側到另一側（見檔案開頭的說明）
  const canJump = eng.dt > 0.012 && pt === pt;
  for (let i = 0; i < N; i++) {
    const p = i * M;
    cRow[i] = 0;
    satRow[i] = 0;
    satRow[N + i] = 0;
    apr[i] = 0;
    apr[N + i] = 0;
    if (!eng.rowOk[i]) {
      eRow[i] = NaN;
      eRow[N + i] = NaN;
      continue;
    }
    const j0 = eng.jLo[i];
    const j1 = eng.jHi[i];
    // 線上是前景，而且旁邊至少一欄也是（單獨一欄多半是對位誤差造成的）
    if (fg[p + mid] && (fg[p + mid - 1] || fg[p + mid + 1])) {
      cRow[i] = 1;
      let j = mid;
      while (j + 1 <= j1 && fg[p + j + 1]) j++;
      eRow[i] = (j - mid) * step;
      // 前緣已經超出取樣範圍：只知道「至少到這裡」
      if (j + 1 > j1) satRow[i] = 1;
      j = mid;
      while (j - 1 >= j0 && fg[p + j - 1]) j--;
      eRow[N + i] = (mid - j) * step;
      if (j - 1 < j0) satRow[N + i] = 1;
      continue;
    }
    // 線上沒東西：兩側離線最近的前景（連續兩欄才算）
    let kl = 0;
    for (let k = 1; k <= mid; k++) {
      const j = mid - k;
      if (j < j0) break;
      if (fg[p + j] && (j - 1 < j0 || fg[p + j - 1])) {
        kl = k;
        break;
      }
    }
    let kr = 0;
    for (let k = 1; k <= mid; k++) {
      const j = mid + k;
      if (j > j1) break;
      if (fg[p + j] && (j + 1 > j1 || fg[p + j + 1])) {
        kr = k;
        break;
      }
    }
    eRow[i] = kl ? -kl * step : NaN;
    eRow[N + i] = kr ? -kr * step : NaN;
    // 正在靠近線：上一格比較遠，或上一格這一側（和線上）還沒有東西。位置沒變就沿用上一格的判斷
    for (let d = 0; d < 2; d++) {
      const q = d * N + i;
      const e = eRow[q];
      if (e !== e) continue;
      const pe = prevE[q];
      if (pe !== pe) apr[q] = prevC[i] === 0 ? 1 : 0;
      else if (pe < e) apr[q] = 1;
      else if (pe === e) apr[q] = prevApr[q];
    }
    if (canJump && prevC[i] === 0) {
      const hadL = prevE[i] === prevE[i];
      const hadR = prevE[N + i] === prevE[N + i];
      if (kr && hadL && !hadR && prevApr[i] === 1) {
        // 上一格只有左邊有（而且正在靠近）、這一格右邊出現了：從左邊跳過線。前緣 = 右邊那一段的最右端
        let j = mid + kr;
        while (j + 1 <= j1 && fg[p + j + 1]) j++;
        cRow[i] = 2;
        eRow[i] = (j - mid) * step;
        if (j + 1 > j1) satRow[i] = 1;
      } else if (kl && hadR && !hadL && prevApr[N + i] === 1) {
        let j = mid - kl;
        while (j - 1 >= j0 && fg[p + j - 1]) j--;
        cRow[i] = 3;
        eRow[N + i] = (mid - j) * step;
        if (j - 1 < j0) satRow[N + i] = 1;
      }
    }
  }

  // ---- 終點攝影條 ----
  pushStrip(eng, t);

  // ---- 線上的前景連成段，歸到跑者 ----
  const minRun = eng.cfg.minRunRows;
  let i = 0;
  while (i < N) {
    if (!cRow[i]) {
      i++;
      continue;
    }
    let a = i;
    let b = i;
    let count = 0;
    let gap = 0;
    let k = i;
    while (k < N && gap <= 2) {
      if (cRow[k]) {
        b = k;
        count++;
        gap = 0;
      } else {
        gap++;
      }
      k++;
    }
    i = b + 1;
    if (count < minRun) continue;
    let blob: Blob | null = null;
    for (let q = eng.blobs.length - 1; q >= 0; q--) {
      const B = eng.blobs[q];
      if (B.lo - 2 <= b && a <= B.hi + 2) {
        if (!blob) {
          blob = B;
        } else {
          mergeBlobs(B, blob, N);
          eng.blobs.splice(eng.blobs.indexOf(blob), 1);
          blob = B;
        }
      }
    }
    if (!blob) {
      blob = newBlob(eng, t);
      eng.blobs.push(blob);
    }
    if (a < blob.lo) blob.lo = a;
    if (b > blob.hi) blob.hi = b;
    if (blob.lastT !== t) blob.frames++;
    blob.lastT = t;
    blob.mass += count;
    for (let r = a; r <= b; r++) {
      const c = cRow[r];
      if (!c) continue;
      const first = blob.postT[r] !== blob.postT[r];
      if (first) {
        blob.postT[r] = t;
        blob.preT[r] = pt;
      }
      for (let d = 0; d < 2; d++) {
        // 跳過線的列只對它跳的那個方向有意義
        if ((c === 2 && d === 1) || (c === 3 && d === 0)) continue;
        const q = d * N + r;
        const e = eRow[q];
        const pe = prevE[q];
        const adv = blob.adv[d];
        if (first) {
          blob.postE[q] = e;
          blob.postSat[q] = satRow[q];
          if (pe === pe && pe < 0 && prevApr[q] === 1 && pt === pt) {
            blob.preE[q] = pe;
            if (!satRow[q] && adv.length < 400) adv.push((e - pe) / (t - pt));
          }
        } else if (c === 1 && !satRow[q] && pe === pe && e > pe && pt === pt && adv.length < 400) {
          adv.push((e - pe) / (t - pt));
        }
      }
    }
    if (!blob.thumb && blob.frames >= (eng.dt > 0.012 ? 1 : 2)) blob.thumb = takeThumb(eng, luma, stride, t);
  }
  // 通過完畢的跑者
  const closeGap = Math.max(eng.cfg.closeGapSec, (eng.dt === eng.dt ? eng.dt : 0) * 1.6);
  for (let q = eng.blobs.length - 1; q >= 0; q--) {
    const B = eng.blobs[q];
    if (t - B.lastT > closeGap) {
      eng.blobs.splice(q, 1);
      finalizeBlob(eng, B);
    }
  }
  for (let r = 0; r < 2 * N; r++) {
    prevE[r] = eRow[r];
    prevApr[r] = apr[r];
  }
  for (let r = 0; r < N; r++) prevC[r] = cRow[r];
  eng.prevT = t;
  eng.out = [];
  return out;
}
