/**
 * 終點線辨識與追蹤（手持用）。
 *
 * 使用者在畫面上點一下跑道上的終點白線，系統：
 *  1. detectLine：在點擊位置附近找「比兩側都亮的細長條」（白線在深色跑道上），
 *     沿著它往上、往下延伸，擬合出一條直線 x(y) = x0 + slope·(y − y0) 與上下端點。
 *  2. trackLine：之後每一格在上一格位置附近重新找線、重新擬合，
 *     所以手晃、慢慢平移都跟得上。跑者遮住線的時候用沒被遮到的部分擬合；
 *     整條被遮住就照原本的移動速度暫時外推，等線重新露出來。
 *
 * 影格必須是已轉正的直向畫面，終點線在畫面中大致是「直的」（允許傾斜約 ±30°）。
 * 所有函式都是純函式 + 純資料狀態，可在 frame processor worklet 中執行。
 */

export interface LineState {
  /** 線在 y = y0 處的 x（px） */
  x0: number;
  /** dx/dy */
  slope: number;
  y0: number;
  /** 線的上端（遠端）與下端（近端）y（px） */
  yTop: number;
  yBot: number;
  /** 找線用的尺度（px）：線寬的一半到一倍之間 */
  h: number;
  /** 鎖定時量到的線寬（px，各列的第 75 百分位；線太細量不準時為 0） */
  w: number;
  /** 鎖定時的對比強度，用來判斷之後找到的是不是同一條線 */
  contrast: number;
  /** 線本身的亮度（會慢慢跟著曝光調整）。兩條腿中間露出的跑道也「比兩側亮」，但沒有線那麼亮 */
  level: number;
  locked: boolean;
  /** 連續幾格沒找到線 */
  lostFrames: number;
  /** 上一格擬合用到的列數 */
  inliers: number;
  /** x0 每格的移動量（px/格），遮蔽時外推用 */
  vx: number;
  /**
   * 這一格重新看到線時，實際位置和外推位置差多少（px）；沒有中斷過就是 0。
   * 差很多表示中斷期間的外推是錯的（手晃太快跟丟了，不是被跑者擋住）。
   */
  jump: number;
  // 暫存陣列（避免每格配置記憶體）
  sy: Float64Array;
  sx: Float64Array;
  sk: Uint8Array;
  /** 各追蹤列量到的線寬（px）與列編號 */
  sw: Float32Array;
  si: Uint8Array;
  /** 各追蹤列的參考線寬（線完整露出時學到的）。線被身體邊緣蓋住一半時會變窄，那種列不採用 */
  wRef: Float32Array;
}

export const TRACK_ROWS = 28;

/** 點擊處的亮條至少要比兩側亮這麼多（0–255）才當成線 */
export const MIN_CONTRAST = 14;
/** 超過這個尺度就算寬線：邊緣比較不整齊，擬合的容許誤差跟著放寬 */
const WIDE_H = 24;
/** 這個尺度以上（線寬約 8px 以上）量得出實際線寬，用它判斷線有沒有被蓋住一截（見 rowPeak） */
const WIDTH_H = 6;

/** (x, y) 處「比左右 h px 都亮多少」。純白線回傳正值，單純的亮暗邊界回傳 ≤ 0 */
function ridge(luma: Uint8Array, stride: number, x: number, y: number, h: number): number {
  'worklet';
  const o = y * stride + x;
  const a = luma[o - h];
  const b = luma[o + h];
  return luma[o] - (a > b ? a : b);
}

/** 在第 y 列的 [xc−S, xc+S] 找最強的亮條，回傳次像素 x（找不到回傳 NaN）；out[0] = 強度 */
function rowPeak(luma: Uint8Array, stride: number, W: number, y: number, xc: number, S: number, h: number, minLevel: number, out: number[]): number {
  'worklet';
  let lo = Math.round(xc - S);
  let hi = Math.round(xc + S);
  if (lo < h) lo = h;
  if (hi > W - 1 - h) hi = W - 1 - h;
  let best = -1e9;
  let bx = -1;
  for (let x = lo; x <= hi; x++) {
    if (luma[y * stride + x] < minLevel) continue;
    const r = ridge(luma, stride, x, y, h);
    if (r > best) {
      best = r;
      bx = x;
    }
  }
  out[0] = best;
  if (bx < 0 || best <= 0) return NaN;
  out[1] = luma[y * stride + bx];
  // 線有寬度，強度是平頂的：取強度過半的範圍的重心當作線中心
  let sw = 0;
  let sxw = 0;
  let wid = 0;
  // 重心的範圍不受搜尋範圍限制：寬線的平頂可能比搜尋範圍還寬，切掉一邊中心就會量偏
  const a = bx - h < h ? h : bx - h;
  const b = bx + h > W - 1 - h ? W - 1 - h : bx + h;
  for (let x = a; x <= b; x++) {
    const r = ridge(luma, stride, x, y, h);
    if (r > best * 0.5) {
      sw += r;
      sxw += r * x;
      wid++;
    }
  }
  const xf = sw > 0 ? sxw / sw : bx;
  if (h >= WIDTH_H) {
    // 夠寬的線：量實際線寬（中心左右 h 內夠亮的點數）。被身體邊緣蓋住一截時，強度過半的範圍反而變寬，
    // 看不出來，但亮的點數一定變少（深色衣服）或變多（白衣服）
    const c = Math.round(xf);
    const x1 = c - h < 0 ? 0 : c - h;
    const x2 = c + h > W - 1 ? W - 1 : c + h;
    const thr = luma[y * stride + bx] - best * 0.5;
    wid = 0;
    for (let x = x1; x <= x2; x++) if (luma[y * stride + x] >= thr) wid++;
  }
  out[2] = wid;
  return xf;
}

/**
 * 穩健直線擬合 x = a + b·(y − y0)。keep[i] 標記最後被採用的點。
 * 回傳 [a, b, 採用點數, 採用點的 y 範圍]；點太少回傳 null。
 */
function fitLine(ys: Float64Array, xs: Float64Array, n: number, y0: number, keep: Uint8Array, tol: number, fixedSlope: number): number[] | null {
  'worklet';
  for (let i = 0; i < n; i++) keep[i] = 1;
  let a = 0;
  let b = 0;
  let cnt = 0;
  let yMin = 0;
  let yMax = 0;
  for (let pass = 0; pass < 3; pass++) {
    let sy = 0;
    let sx = 0;
    cnt = 0;
    yMin = 1e9;
    yMax = -1e9;
    for (let i = 0; i < n; i++) {
      if (!keep[i]) continue;
      sy += ys[i] - y0;
      sx += xs[i];
      cnt++;
      if (ys[i] < yMin) yMin = ys[i];
      if (ys[i] > yMax) yMax = ys[i];
    }
    if (cnt < 2) return null;
    const my = sy / cnt;
    const mx = sx / cnt;
    let syy = 0;
    let syx = 0;
    for (let i = 0; i < n; i++) {
      if (!keep[i]) continue;
      const dy = ys[i] - y0 - my;
      syy += dy * dy;
      syx += dy * (xs[i] - mx);
    }
    // fixedSlope 不是 NaN 時只估位置（可用的列太集中，斜率不可靠）
    b = fixedSlope === fixedSlope ? fixedSlope : syy > 0 ? syx / syy : 0;
    a = mx - b * my;
    if (pass === 2) break;
    // 剔除離群點（例如找到跑道分道線或跑者的白衣服）
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (!keep[i]) continue;
      const res = xs[i] - (a + b * (ys[i] - y0));
      if (res > tol || res < -tol) {
        keep[i] = 0;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return [a, b, cnt, yMax - yMin];
}

/** 擬合容許誤差（px）：寬線的中心本來就量不到那麼準 */
function fitTol(h: number, base: number): number {
  'worklet';
  return h > WIDE_H ? Math.max(base, h * 0.12) : base;
}

/** 從點擊那一列用尺度 h 沿線往上、往下延伸並擬合。找不到回傳 null。 */
function extendLine(luma: Uint8Array, stride: number, W: number, H: number, y: number, h: number, xStart: number, contrast: number): LineState | null {
  'worklet';
  const out = [0, 0, 0];
  const minR = contrast * 0.4;
  const rs = Math.max(2, Math.round(H / 160));
  const maxPts = Math.ceil(H / rs) + 2;
  const ys = new Float64Array(maxPts);
  const xs = new Float64Array(maxPts);
  const keep = new Uint8Array(maxPts);
  let n = 0;
  const x00 = rowPeak(luma, stride, W, y, xStart, h + 2, h, 0, out);
  if (x00 !== x00) return null;
  let level = out[1];
  let levelN = 1;
  const minLevel = level - contrast * 0.5;
  const ws: number[] = [out[2]];
  ys[n] = y;
  xs[n] = x00;
  n++;
  const missLimit = 6;
  let nUp = 0;
  for (let dir = -1; dir <= 1; dir += 2) {
    let lastX = x00;
    let lastY = y;
    let sl = 0;
    let got = 0;
    let miss = 0;
    for (let yy = y + dir * rs; yy >= 2 && yy <= H - 3 && miss < missLimit && n < maxPts; yy += dir * rs) {
      const pred = lastX + sl * (yy - lastY);
      // 寬線的平頂很寬，搜尋範圍不用跟著尺度放那麼大；放太大線的盡頭會接到旁邊別的亮東西上
      const S = (h > WIDE_H ? 2 + h * 0.15 : 2 + h * 0.5) + miss;
      const xf = rowPeak(luma, stride, W, yy, pred, S, h, minLevel, out);
      if (xf === xf && out[0] >= minR && Math.abs(xf - pred) <= S + 1) {
        level += out[1];
        levelN++;
        ws.push(out[2]);
        const slNew = (xf - lastX) / (yy - lastY);
        got++;
        sl = got <= 2 ? slNew : sl * 0.7 + slNew * 0.3;
        lastX = xf;
        lastY = yy;
        ys[n] = yy;
        xs[n] = xf;
        n++;
        miss = 0;
      } else {
        miss++;
      }
    }
    if (dir === -1) nUp = n - 1;
  }
  if (n < 8) return null;
  const tol = fitTol(h, 2.5);
  let fit = fitLine(ys, xs, n, y, keep, tol, NaN);
  if (!fit || fit[2] < 8) return null;
  // 線的範圍 = 對得上直線的點「連續最長的一段」。不是從最上面的點到最下面的點：
  // 繩子彎掉的那一截、線的盡頭接到的別的東西，偶爾也有幾個點剛好落在直線上，
  // 把它們算進範圍的話，之後追蹤時那一截永遠對不上，畫面會一直以為線被擋住。
  // 找到那一段之後只用它重新擬合（彎的那一截會把直線拉歪），再重找一次，直到範圍不再變
  const gapMax = (missLimit + 1) * rs;
  const ys2 = new Float64Array(n);
  const xs2 = new Float64Array(n);
  const keep2 = new Uint8Array(n);
  let yTop = 0;
  let yBot = -1;
  let bestCnt = 0;
  for (let iter = 0; iter < 4; iter++) {
    let top = 0;
    let bot = -1;
    let best = 0;
    let runTop = 0;
    let runCnt = 0;
    let prevY = -1e9;
    // 依 y 由小到大走：往上延伸的點（倒著走）→ 點擊那一列 → 往下延伸的點
    for (let k = 0; k < n; k++) {
      const i = k < nUp ? nUp - k : k === nUp ? 0 : k;
      if (!keep[i]) continue;
      if (ys[i] - prevY > gapMax) {
        runTop = ys[i];
        runCnt = 0;
      }
      runCnt++;
      prevY = ys[i];
      if (runCnt > best) {
        best = runCnt;
        top = runTop;
        bot = ys[i];
      }
    }
    if (best < 8) return null;
    const same = top === yTop && bot === yBot;
    yTop = top;
    yBot = bot;
    bestCnt = best;
    if (same) break;
    let m = 0;
    for (let i = 0; i < n; i++) {
      if (!keep[i] || ys[i] < top || ys[i] > bot) continue;
      ys2[m] = ys[i];
      xs2[m] = xs[i];
      m++;
    }
    const f2 = fitLine(ys2, xs2, m, y, keep2, tol, NaN);
    if (!f2) break;
    fit = f2;
    for (let i = 0; i < n; i++) {
      const res = xs[i] - (f2[0] + f2[1] * (ys[i] - y));
      keep[i] = res <= tol && res >= -tol ? 1 : 0;
    }
  }
  if (yBot - yTop < H * 0.04) return null;
  ws.sort((p, q) => p - q);
  return {
    x0: fit[0],
    slope: fit[1],
    y0: y,
    yTop,
    yBot,
    h,
    w: h >= WIDTH_H ? ws[Math.floor(ws.length * 0.75)] : 0,
    contrast,
    level: level / levelN,
    locked: true,
    lostFrames: 0,
    inliers: bestCnt,
    vx: 0,
    jump: 0,
    sy: new Float64Array(TRACK_ROWS),
    sx: new Float64Array(TRACK_ROWS),
    sk: new Uint8Array(TRACK_ROWS),
    sw: new Float32Array(TRACK_ROWS),
    si: new Uint8Array(TRACK_ROWS),
    wRef: new Float32Array(TRACK_ROWS),
  };
}

/**
 * 使用者點擊 (tapX, tapY)（影格像素座標）後辨識終點線。找不到回傳 null。
 * dbg（選填）：dbg[0] 會填入點擊處附近最強的亮條對比。
 */
export function detectLine(luma: Uint8Array, stride: number, W: number, H: number, tapX: number, tapY: number, dbg?: number[]): LineState | null {
  'worklet';
  const R = Math.max(24, Math.round(W * 0.08));
  let y = Math.round(tapY);
  if (y < 3) y = 3;
  if (y > H - 4) y = H - 4;

  // 1. 每個尺度在點擊處附近找最強的亮條。
  //    線寬最多約 2 × 尺度：24 以下是一般跑道線（5 公分寬、2–3 公尺外拍），更大的給「畫面上看起來很寬的線」用
  //   （離線很近，或拿毛巾、寬膠帶代替終點線），上限是畫面寬度的 9%。
  const SCALES = [2, 3, 4, 6, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 128, 160, 192];
  const hMax = Math.max(WIDE_H, W * 0.09);
  const resp: number[] = [];
  const pos: number[] = [];
  let maxResp = 0;
  for (let s = 0; s < SCALES.length; s++) {
    const h = SCALES[s];
    if (h > hMax) break;
    let best = -1e9;
    let bestRaw = 0;
    let bx = -1;
    const lo = Math.max(h, Math.round(tapX) - R);
    const hi = Math.min(W - 1 - h, Math.round(tapX) + R);
    for (let x = lo; x <= hi; x++) {
      const r = (ridge(luma, stride, x, y - 2, h) + ridge(luma, stride, x, y, h) + ridge(luma, stride, x, y + 2, h)) / 3;
      // 離點擊位置越遠分數越低：使用者點的就是那條線
      const score = r * (1 - (0.5 * Math.abs(x - tapX)) / R);
      if (score > best) {
        best = score;
        bestRaw = r;
        bx = x;
      }
    }
    resp.push(bestRaw);
    pos.push(bx);
    if (bestRaw > maxResp) maxResp = bestRaw;
  }
  // 診斷用：點擊處附近最強的亮條對比（畫面上會顯示，找不到線時才看得出差多少）
  if (dbg) dbg[0] = maxResp;
  if (maxResp < MIN_CONTRAST) return null; // 點擊處附近沒有夠明顯的白線

  // 2. 強度夠（達最大值 85%）的尺度都沿線延伸看看，取「跟得最遠」的；差不多遠就取最小的尺度（定位最準）。
  //    只看點擊那一列會選錯：寬布條上的皺摺、線的反光邊緣在小尺度也是「細亮條」，但延伸不了多遠。
  let pick: LineState | null = null;
  let pickSpan = 0;
  for (let s = 0; s < resp.length; s++) {
    if (resp[s] < 0.85 * maxResp) continue;
    const l = extendLine(luma, stride, W, H, y, SCALES[s], pos[s], resp[s]);
    if (!l) continue;
    // 尺度比線寬大太多的不要：大尺度比較寬鬆，彎彎的細繩子它反而「跟得最遠」，
    // 但之後量線寬、判斷有沒有被擋住時，會把線旁邊幾十 px 內的亮東西（跑者的衣服、別的標線）也算進來
    if (l.w > 0 && SCALES[s] > Math.max(WIDTH_H, l.w * 1.5 + 4)) continue;
    const span = l.yBot - l.yTop;
    if (span > pickSpan * 1.1) {
      pick = l;
      pickSpan = span;
    }
  }
  return pick;
}

/** 線在第 y 列的 x */
export function lineX(st: LineState, y: number): number {
  'worklet';
  return st.x0 + st.slope * (y - st.y0);
}

/** 線相對於畫面垂直方向的傾斜角（度） */
export function lineTiltDeg(st: LineState): number {
  'worklet';
  return (Math.atan(st.slope) * 180) / Math.PI;
}

/**
 * 每一格呼叫：在上一格位置附近重新找線。回傳這一格是否有實際看到線。
 */
export function trackLine(st: LineState, luma: Uint8Array, stride: number, W: number, H: number, dt = 1 / 240): boolean {
  'worklet';
  const out = [0, 0, 0];
  const span = st.yBot - st.yTop;
  // dt：影格間隔（秒）。手晃的速度是固定的，影格率越低每格之間位移越大，
  // 所以搜尋範圍（60fps 以下）和遮蔽時每格的修正上限都跟著放大
  const searchScale = dt > 1 / 24 ? 2.5 : dt > 1 / 60 ? dt * 60 : 1;
  let S = Math.max(6, W * 0.014) * searchScale;
  if (st.lostFrames > 0) S *= 1 + Math.min(st.lostFrames, 6) * 0.5;
  const x0p = st.x0 + st.vx;
  const wide = st.h >= WIDTH_H;
  const minR = st.contrast * 0.35;
  // 線的亮度下限：平常嚴格（腿中間露出的跑道沒有線那麼亮）。
  // 但光線突然變暗時線本身也會低於下限，那樣就永遠找不回來，所以連續找不到一陣子之後逐漸放寬
  const relax = st.lostFrames > 8 ? (st.lostFrames - 8) * 0.05 : 0;
  const minLevel = st.level - st.contrast * (0.5 + relax);
  let lev = 0;
  let n = 0;
  for (let i = 0; i < TRACK_ROWS; i++) {
    const y = Math.round(st.yTop + ((i + 0.5) * span) / TRACK_ROWS);
    if (y < 1 || y > H - 2) continue;
    const xc = x0p + st.slope * (y - st.y0);
    const xf = rowPeak(luma, stride, W, y, xc, S, st.h, minLevel, out);
    // 線寬明顯比平常窄 = 被身體邊緣蓋住一部分，量到的中心會偏，不採用。
    // 寬線量的是實際線寬（見 rowPeak），蓋住幾 px 中心就偏一半，所以變寬變窄都不採用
    const wr = st.wRef[i];
    const covered = wr > 0 && (wide ? Math.abs(out[2] - wr) > Math.max(2, wr * 0.06) : out[2] < wr * 0.72);
    if (xf === xf && out[0] >= minR && !covered) {
      st.sy[n] = y;
      st.sx[n] = xf;
      st.sw[n] = out[2];
      st.si[n] = i;
      lev += out[1];
      n++;
    }
  }
  const need = 5;
  const tol = fitTol(st.h, 2);
  let fit: number[] | null = null;
  if (n >= need) {
    fit = fitLine(st.sy, st.sx, n, st.y0, st.sk, tol, NaN);
    // 線被跑者遮住一部分時斜率不可靠（看得到的那一段太短，或邊緣被身體蓋到）：沿用舊斜率，只更新位置。
    // 斜率只要錯一點點，離線比較遠的地方（取樣範圍最上面）就會差好幾 px。
    if (fit && (fit[3] < span * 0.35 || fit[2] < TRACK_ROWS * 0.6)) fit = fitLine(st.sy, st.sx, n, st.y0, st.sk, tol, st.slope);
  }
  if (fit && fit[2] >= need) {
    const partial = fit[2] < TRACK_ROWS * 0.6;
    if (partial) {
      // 只看到一部分線（其他被跑者擋住）：這種時候的量測比較不可靠，限制修正的速度
      //（240fps 時每格最多 1.5px，影格率低時等比例放大）
      const lim = 1.5 * (dt > 1 / 30 ? 8 : dt > 1 / 240 ? dt * 240 : 1);
      const d = fit[0] - x0p;
      if (d > lim) fit[0] = x0p + lim;
      else if (d < -lim) fit[0] = x0p - lim;
    } else {
      // 線大致完整：更新各列的參考線寬
      for (let k = 0; k < n; k++) {
        if (!st.sk[k]) continue;
        const i = st.si[k];
        st.wRef[i] = st.wRef[i] > 0 ? st.wRef[i] * 0.9 + st.sw[k] * 0.1 : st.sw[k];
      }
    }
    const dv = fit[0] - st.x0;
    st.jump = st.lostFrames > 0 ? fit[0] - x0p : 0;
    let vx = st.lostFrames > 0 ? 0 : st.vx * 0.5 + dv * 0.5;
    if (vx > S) vx = S;
    if (vx < -S) vx = -S;
    st.vx = vx;
    st.x0 = fit[0];
    st.slope = st.slope * 0.5 + fit[1] * 0.5;
    st.inliers = fit[2];
    st.level = st.level * 0.95 + (lev / n) * 0.05;
    st.locked = true;
    st.lostFrames = 0;
    return true;
  }
  // 沒看到線：照原本的移動速度外推，速度逐格衰減
  st.jump = 0;
  st.x0 += st.vx;
  st.vx *= 0.8;
  st.inliers = 0;
  st.lostFrames++;
  if (st.lostFrames > 90) st.locked = false;
  return false;
}
