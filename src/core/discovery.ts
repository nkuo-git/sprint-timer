/**
 * 自動搜尋附近的起點裝置（純邏輯，不碰網路）。
 *
 * 做法：終點手機每隔幾秒對區網送 discover，起點裝置（起跑手機、手錶起點機）在原本的 port 回 here。
 * discover 同時用兩種方式送：
 *  1. 廣播（255.255.255.255 與子網路廣播位址）：一個封包全網段都收得到。
 *  2. 對同一個 /24 網段的每個位址各送一次（最多 254 個小封包）。
 * 為什麼兩種都要：iOS 沒有 Apple 特別核准的 multicast 權限就不能送廣播，但一般的單點封包可以；
 * 有些 Android 手機螢幕關掉時也會濾掉廣播。單點掃描在這些情況下照樣找得到。
 * 為什麼不用 mDNS/Bonjour：手機和手錶都要多一個原生服務，Android 各家實作不一致；
 * 這裡兩邊本來就開著同一個 UDP port，多兩則訊息就夠了。
 */

import type { Msg } from './protocol';

export interface Iface {
  /** 網路介面名稱（wlan0、ap0、en0…）。不知道就不填 */
  name?: string;
  /** IPv4 位址 */
  address: string;
  /** 子網路遮罩長度；不知道就當 /24 */
  prefixLength?: number;
  /** 子網路廣播位址；不知道就從遮罩算 */
  broadcast?: string | null;
}

export function parseIp(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s.trim());
  if (!m) return null;
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const b = Number(m[i]);
    if (b > 255) return null;
    n = n * 256 + b;
  }
  return n;
}

export function formatIp(n: number): string {
  return [Math.floor(n / 16777216) % 256, Math.floor(n / 65536) % 256, Math.floor(n / 256) % 256, n % 256].join('.');
}

/** 私有網段（家用 Wi-Fi、手機熱點都在這裡）：10/8、172.16/12、192.168/16 */
export function isPrivate(n: number): boolean {
  const a = Math.floor(n / 16777216);
  const b = Math.floor(n / 65536) % 256;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * Wi-Fi、熱點、有線這類「區網」介面的名稱開頭。
 * 行動網路（rmnet、ccmni、pdp_ip…）和 VPN（tun…）不在裡面：電信商給的位址常常也是 10.x，
 * 不擋掉的話會對電信網路亂掃。
 */
const LAN_NAME = /^(wlan|swlan|ap|softap|wl|wifi|wigig|eth|en|bridge|br|rndis|usb|ncm)/i;

export function isLanIface(i: Iface): boolean {
  const n = parseIp(i.address);
  if (n === null || !isPrivate(n)) return false;
  return i.name === undefined || LAN_NAME.test(i.name);
}

export interface Targets {
  /** 廣播位址（送不出去就算了） */
  broadcast: string[];
  /** 逐一掃描的位址 */
  unicast: string[];
}

/** 這一輪 discover 要送去哪些位址 */
export function discoveryTargets(ifaces: Iface[]): Targets {
  const broadcast = new Set<string>(['255.255.255.255']);
  const unicast = new Set<string>();
  const own = new Set<number>();
  for (const i of ifaces) {
    const n = parseIp(i.address);
    if (n !== null) own.add(n);
  }
  for (const i of ifaces) {
    if (!isLanIface(i)) continue;
    const addr = parseIp(i.address)!;
    const prefix = i.prefixLength !== undefined && i.prefixLength >= 1 && i.prefixLength <= 32 ? i.prefixLength : 24;
    const size = Math.pow(2, 32 - prefix);
    const net = Math.floor(addr / size) * size;
    const bcast = (i.broadcast ? parseIp(i.broadcast) : null) ?? net + size - 1;
    if (prefix < 31) broadcast.add(formatIp(bcast));
    // 網段比 /24 大（公司、學校）就只掃自己所在的那 256 個位址，其餘交給廣播
    const scan = Math.min(size, 256);
    const base = Math.floor(addr / scan) * scan;
    for (let k = 0; k < scan; k++) {
      const t = base + k;
      if (own.has(t)) continue;
      if (prefix < 31 && (t === net || t === bcast)) continue;
      unicast.add(formatIp(t));
    }
  }
  return { broadcast: [...broadcast], unicast: [...unicast] };
}

export interface NearbyDevice {
  /** address:port */
  key: string;
  address: string;
  port: number;
  name: string;
  device: 'phone' | 'watch';
  firstSeen: number;
  lastSeen: number;
}

/** 多久沒回應就從清單拿掉（秒）。搜尋每 2 秒一輪，所以是連續漏掉 3 輪 */
export const NEARBY_TTL = 6.5;

/** 找到的起點裝置清單：依出現順序排，太久沒回應的拿掉 */
export class NearbyList {
  private map = new Map<string, NearbyDevice>();

  constructor(private ttl = NEARBY_TTL) {}

  /** 收到 here。回傳清單內容有沒有變（要不要重畫） */
  seen(m: { name: string; device: 'phone' | 'watch' }, from: { address: string; port: number }, now: number): boolean {
    const key = `${from.address}:${from.port}`;
    const name = m.name.trim() || (m.device === 'watch' ? '手錶' : '手機');
    const device = m.device === 'watch' ? 'watch' : 'phone';
    const old = this.map.get(key);
    if (old) {
      const changed = old.name !== name || old.device !== device;
      old.lastSeen = now;
      old.name = name;
      old.device = device;
      return changed;
    }
    this.map.set(key, { key, address: from.address, port: from.port, name, device, firstSeen: now, lastSeen: now });
    return true;
  }

  /** 拿掉太久沒回應的。回傳清單有沒有變 */
  prune(now: number): boolean {
    let changed = false;
    for (const [k, d] of this.map) {
      if (now - d.lastSeen > this.ttl) {
        this.map.delete(k);
        changed = true;
      }
    }
    return changed;
  }

  list(): NearbyDevice[] {
    return [...this.map.values()].sort((a, b) => a.firstSeen - b.firstSeen || (a.key < b.key ? -1 : 1));
  }

  clear() {
    this.map.clear();
  }
}

/** 把位址切成小批，一批一批送，避免一次塞 254 個封包給 Wi-Fi 晶片 */
export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export interface ScannerDeps {
  /** 把 discover 送到某個位址的起點 port。送不出去（沒網路、系統不准廣播）要自己吞掉，不能丟例外 */
  send(m: Msg, address: string): void;
  /** 這支手機目前的網路介面（每一輪都重新問，換 Wi-Fi、開熱點都跟得上） */
  ifaces(): Promise<Iface[]> | Iface[];
  /** 單調時鐘（秒） */
  now(): number;
  onChange(list: NearbyDevice[]): void;
  /** 每一輪間隔（毫秒） */
  intervalMs?: number;
  /** 逐一掃描時每批幾個位址、每批間隔幾毫秒 */
  batch?: number;
  batchGapMs?: number;
}

/**
 * 終點手機的搜尋迴圈：每 [intervalMs] 送一輪 discover，收 here 維護清單。
 * 只在「還沒連線」的畫面開著時跑；連上就 stop()。
 */
export class Scanner {
  private list = new NearbyList();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private round = 0;
  private running = false;

  constructor(private deps: ScannerDeps) {}

  get devices(): NearbyDevice[] {
    return this.list.list();
  }

  start() {
    if (this.running) return;
    this.running = true;
    void this.tick();
  }

  stop() {
    this.running = false;
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.list.clear();
  }

  /** 收到任何訊息都丟進來；只有起點裝置的 here 會被記下 */
  onMessage(m: Msg, from: { address: string; port: number }) {
    if (!this.running || m.type !== 'here' || m.role !== 'start') return;
    if (this.list.seen(m, from, this.deps.now())) this.deps.onChange(this.list.list());
  }

  private later(f: () => void, ms: number) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.running) f();
    }, ms);
    this.timers.add(t);
  }

  private async tick() {
    let ifaces: Iface[] = [];
    try {
      ifaces = await this.deps.ifaces();
    } catch {
      // 問不到介面：只送廣播
    }
    if (!this.running) return;
    const targets = discoveryTargets(ifaces);
    const msg: Msg = { type: 'discover', id: ++this.round, v: 1 };
    for (const a of targets.broadcast) this.deps.send(msg, a);
    chunk(targets.unicast, this.deps.batch ?? 32).forEach((group, i) => {
      this.later(() => group.forEach((a) => this.deps.send(msg, a)), (i + 1) * (this.deps.batchGapMs ?? 25));
    });
    if (this.list.prune(this.deps.now())) this.deps.onChange(this.list.list());
    this.later(() => void this.tick(), this.deps.intervalMs ?? 2000);
  }
}
