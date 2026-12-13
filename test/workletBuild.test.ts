import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeScene } from './scene';

/**
 * 相機執行緒（frame processor）跑的不是原始碼，而是 react-native-worklets 的 Babel plugin 改寫過的版本：
 * 每個 'worklet' 函式變成一個 const，並在「定義當下」把它用到的其他函式、常數抓進 closure，
 * 之後只有 closure 裡的東西會被送到相機執行緒。其他測試跑的都是沒改寫過的原始碼，測不到這一層。
 *
 * 實際出過的事（v0.14–v0.17）：setupGeometry 呼叫了寫在它後面的 setupHorizontal，
 * 改寫後抓到的是 undefined。結果在手機上「點終點線而且找得到線」時相機執行緒就丟例外，
 * 畫面完全沒反應；點在沒有線的地方反而正常（會顯示找不到）。
 *
 * 這個測試把所有含 'worklet' 的 .ts 用同一個 plugin 改寫，然後：
 *  1. 檢查沒有任何 worklet 用到「寫在它後面」的東西；
 *  2. 模擬相機執行緒：只給每個 worklet 它 closure 抓到的東西，在獨立的 context 裡把整個流程跑一遍
 *    （點錯、點對、待命、有人通過），結果要和原始碼跑的一樣。
 */

const root = join(__dirname, '..');
const req = createRequire(join(root, 'package.json'));

function workletSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) workletSources(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && readFileSync(p, 'utf8').includes("'worklet'")) out.push(p);
  }
  return out;
}

let outDir = '';
const built: { src: string; out: string; code: string }[] = [];

beforeAll(() => {
  const babel = req('@babel/core');
  outDir = mkdtempSync(join(tmpdir(), 'worklet-build-'));
  // 同一個資料夾裡被 import 的檔案也要一起編（例如 multiFinish import lineTracker）
  const files = new Set(workletSources(join(root, 'src')));
  for (const src of files) {
    const res = babel.transformSync(readFileSync(src, 'utf8'), {
      filename: src,
      babelrc: false,
      configFile: false,
      presets: [[req.resolve('@babel/preset-typescript'), {}]],
      plugins: [req.resolve('react-native-worklets/plugin'), req.resolve('@babel/plugin-transform-modules-commonjs')],
    });
    const out = join(outDir, relative(root, src).replace(/\.ts$/, '.js'));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, res.code);
    built.push({ src: relative(root, src), out, code: res.code });
  }
});

describe('worklet 改寫後的程式（相機執行緒實際跑的版本）', () => {
  it('找得到要檢查的檔案', () => {
    const names = built.map((b) => b.src);
    expect(names).toContain('src/core/multiFinish.ts');
    expect(names).toContain('src/core/lineTracker.ts');
  });

  it('沒有 worklet 用到寫在它後面的函式或常數', () => {
    const bad: string[] = [];
    for (const b of built) {
      const lines = b.code.split('\n');
      const defLine = new Map<string, number>();
      lines.forEach((l, i) => {
        const m = l.match(/^(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/);
        if (m && !defLine.has(m[1])) defLine.set(m[1], i);
      });
      let cur: string | null = null;
      let curLine = 0;
      let factories = 0;
      lines.forEach((l, i) => {
        const m = l.match(/^const ([A-Za-z_$][\w$]*) = (?:exports\.[\w$]+ = )?function \w*Factory\(/);
        if (m) {
          cur = m[1];
          curLine = i;
          factories++;
        }
        const c = l.match(/^\}\(\[(.*)\]\);$/);
        if (c && cur) {
          for (const id of c[1].split(',').map((s) => s.trim())) {
            const d = defLine.get(id);
            if (d !== undefined && d > curLine) bad.push(`${b.src}: ${cur} 用到寫在它後面的 ${id}`);
          }
          cur = null;
        }
      });
      // plugin 的輸出格式如果變了，上面的比對會什麼都找不到：那樣要讓測試失敗，不能默默通過
      expect(factories, `${b.src} 找不到改寫後的 worklet`).toBeGreaterThan(0);
    }
    expect(bad).toEqual([]);
  });

  it('只靠 closure 抓到的東西，就能在獨立的執行環境跑完整個終點流程', () => {
    const plain = req(built.find((b) => b.src === 'src/core/multiFinish.ts')!.out);
    const ctx = vm.createContext({});
    const cache = new Map<unknown, unknown>();
    const problems: string[] = [];
    // 模擬把 worklet 送到相機執行緒：函式用它的原始碼字串在另一個 context 重建，只帶 closure
    const ship = (v: any, where: string): any => {
      if (v === null || v === undefined) return v;
      const t = typeof v;
      if (t === 'number' || t === 'string' || t === 'boolean') return v;
      if (t === 'function') {
        if (!v.__initData) {
          problems.push(`${where} 抓到不是 worklet 的函式 ${v.name}`);
          return undefined;
        }
        if (cache.has(v)) return cache.get(v);
        const holder: { __closure: unknown[] } = { __closure: [] };
        const fn = vm.runInContext(v.__initData.code, ctx);
        const bound = (...a: unknown[]) => fn.apply(holder, a);
        cache.set(v, bound);
        holder.__closure = (v.__closure ?? []).map((c: unknown, i: number) => ship(c, `${v.name}.closure[${i}]`));
        return bound;
      }
      if (Array.isArray(v)) return v.map((x, i) => ship(x, `${where}[${i}]`));
      if (ArrayBuffer.isView(v)) {
        problems.push(`${where} 抓到 typed array（送不過去）`);
        return undefined;
      }
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) problems.push(`${where} 抓到不是純資料的物件`);
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v)) o[k] = ship(v[k], `${where}.${k}`);
      return o;
    };
    const shipped: any = {};
    for (const k of ['createEngine', 'engineTap', 'engineArm', 'engineStop', 'engineStep']) shipped[k] = ship(plain[k], k);
    expect(problems).toEqual([]);

    const crossT = 1.2;
    const sc = makeScene({ fps: 60, duration: 1.8, shakeX: 3, shakeY: 2, runners: [{ crossT, feetY: 590, height: 330, speed: 1700 }] });
    const run = (api: any) => {
      const eng = api.createEngine();
      const evs: any[] = [];
      sc.frames.forEach((f, k) => {
        if (k === 2) api.engineTap(eng, f, 60 / sc.W, 420 / sc.H); // 點在沒有線的地方
        if (k === 4) api.engineTap(eng, f, sc.lineXAt(480) / sc.W, 480 / sc.H); // 點在線上
        if (k === 8) api.engineArm(eng);
        for (const e of api.engineStep(eng, f)) evs.push(e);
      });
      api.engineStop(eng);
      for (const e of api.engineStep(eng, sc.frames[sc.frames.length - 1])) evs.push(e);
      const lines = evs.filter((e) => e.type === 'line');
      return {
        missFirst: lines[0]?.found === false,
        locked: lines.some((e) => e.found && e.locked),
        armed: evs.some((e) => e.type === 'armed'),
        runners: evs.filter((e) => e.type === 'runner').map((e) => e.t as number),
        strips: evs.filter((e) => e.type === 'strip').length,
      };
    };
    const a = run(plain);
    const b = run(shipped);
    expect(b.missFirst).toBe(true);
    expect(b.locked).toBe(true);
    expect(b.armed).toBe(true);
    expect(b.runners.length).toBe(1);
    expect(Math.abs(b.runners[0] - crossT)).toBeLessThan(0.005);
    expect(b.strips).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });
});
