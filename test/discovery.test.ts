import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NearbyList, Scanner, discoveryTargets, formatIp, isLanIface, parseIp, type NearbyDevice } from '../src/core/discovery';
import { decode, encode, type Msg } from '../src/core/protocol';

describe('搜尋要送去哪些位址', () => {
  it('IP 字串來回轉換', () => {
    expect(parseIp('192.168.43.1')).toBe(3232246529);
    expect(formatIp(3232246529)).toBe('192.168.43.1');
    expect(parseIp('192.168.1')).toBeNull();
    expect(parseIp('192.168.1.256')).toBeNull();
    expect(parseIp('abc')).toBeNull();
  });

  it('一般家用 Wi-Fi（/24）：廣播 + 同網段其他 253 個位址，不含自己', () => {
    const t = discoveryTargets([{ name: 'wlan0', address: '192.168.1.23', prefixLength: 24, broadcast: '192.168.1.255' }]);
    expect(t.broadcast).toEqual(['255.255.255.255', '192.168.1.255']);
    expect(t.unicast).toHaveLength(253);
    expect(t.unicast).toContain('192.168.1.1');
    expect(t.unicast).toContain('192.168.1.254');
    expect(t.unicast).not.toContain('192.168.1.23');
    expect(t.unicast).not.toContain('192.168.1.0');
    expect(t.unicast).not.toContain('192.168.1.255');
  });

  it('自己開熱點：掃熱點那個介面，不掃行動網路', () => {
    const t = discoveryTargets([
      { name: 'rmnet_data0', address: '10.123.45.67', prefixLength: 30 },
      { name: 'ap0', address: '192.168.43.1', prefixLength: 24 },
    ]);
    expect(t.broadcast).toEqual(['255.255.255.255', '192.168.43.255']);
    expect(t.unicast).toHaveLength(253);
    expect(t.unicast.every((a) => a.startsWith('192.168.43.'))).toBe(true);
  });

  it('行動網路、VPN、公網位址不算區網', () => {
    expect(isLanIface({ name: 'rmnet_data1', address: '10.0.0.5' })).toBe(false);
    expect(isLanIface({ name: 'pdp_ip0', address: '10.0.0.5' })).toBe(false);
    expect(isLanIface({ name: 'tun0', address: '10.8.0.2' })).toBe(false);
    expect(isLanIface({ name: 'wlan0', address: '8.8.8.8' })).toBe(false);
    expect(isLanIface({ name: 'en0', address: '172.20.10.2' })).toBe(true); // iPhone 熱點的網段
    expect(isLanIface({ name: 'bridge100', address: '172.20.10.1' })).toBe(true);
    expect(isLanIface({ name: 'swlan0', address: '192.168.210.1' })).toBe(true);
    expect(isLanIface({ address: '192.168.0.9' })).toBe(true); // 不知道介面名稱（退回用 Wi-Fi IP）
  });

  it('不知道遮罩就當 /24', () => {
    const t = discoveryTargets([{ address: '10.0.0.7' }]);
    expect(t.broadcast).toContain('10.0.0.255');
    expect(t.unicast).toHaveLength(253);
  });

  it('大網段（/22）只掃自己所在的 256 個位址，其餘靠廣播', () => {
    const t = discoveryTargets([{ name: 'wlan0', address: '10.1.6.200', prefixLength: 22 }]);
    expect(t.broadcast).toContain('10.1.7.255');
    expect(t.unicast).toHaveLength(255);
    expect(t.unicast).toContain('10.1.6.0'); // 在 /22 裡是一般位址
    expect(t.unicast).toContain('10.1.6.255');
    expect(t.unicast).not.toContain('10.1.5.1');
  });

  it('iPhone 熱點的小網段（/28）只掃 13 個位址', () => {
    const t = discoveryTargets([{ name: 'en0', address: '172.20.10.2', prefixLength: 28 }]);
    expect(t.broadcast).toContain('172.20.10.15');
    expect(t.unicast).toHaveLength(13);
    expect(t.unicast).toContain('172.20.10.1');
  });

  it('沒有網路：只剩全域廣播', () => {
    expect(discoveryTargets([])).toEqual({ broadcast: ['255.255.255.255'], unicast: [] });
  });
});

describe('找到的裝置清單', () => {
  it('依出現順序、重複回應不重複列、太久沒回應就拿掉', () => {
    const l = new NearbyList(6.5);
    expect(l.seen({ name: 'Pixel 8', device: 'phone' }, { address: '192.168.43.1', port: 47800 }, 0)).toBe(true);
    expect(l.seen({ name: 'Galaxy Watch6', device: 'watch' }, { address: '192.168.43.27', port: 47800 }, 1)).toBe(true);
    expect(l.seen({ name: 'Pixel 8', device: 'phone' }, { address: '192.168.43.1', port: 47800 }, 2)).toBe(false);
    expect(l.list().map((d) => d.name)).toEqual(['Pixel 8', 'Galaxy Watch6']);
    expect(l.prune(8)).toBe(true); // 手錶 7 秒沒回應
    expect(l.list().map((d) => d.name)).toEqual(['Pixel 8']);
    expect(l.prune(8)).toBe(false);
  });

  it('沒有名字的用種類代替', () => {
    const l = new NearbyList();
    l.seen({ name: '  ', device: 'watch' }, { address: '10.0.0.2', port: 47800 }, 0);
    expect(l.list()[0].name).toBe('手錶');
  });
});

describe('搜尋迴圈（模擬區網）', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** 模擬的區網：位址 → 起點裝置。allowBroadcast=false 模擬 iOS 不准送廣播 */
  function lan(devices: Record<string, { name: string; device: 'phone' | 'watch' }>, opts: { allowBroadcast: boolean }) {
    let now = 0;
    let changes: NearbyDevice[][] = [];
    const sent: string[] = [];
    const online = new Set(Object.keys(devices));
    const scanner: Scanner = new Scanner({
      now: () => now,
      ifaces: () => [{ name: 'wlan0', address: '192.168.43.50', prefixLength: 24 }],
      onChange: (l) => changes.push(l),
      send: (m, address) => {
        sent.push(address);
        // 過一次真的編碼／解碼，確認訊息格式兩邊對得上
        const wire = decode(encode(m))!;
        expect(wire.type).toBe('discover');
        const isBroadcast = address.endsWith('.255');
        if (isBroadcast && !opts.allowBroadcast) return;
        for (const [addr, d] of Object.entries(devices)) {
          if (!online.has(addr)) continue;
          if (isBroadcast || addr === address) {
            const reply: Msg = { type: 'here', id: (wire as any).id, role: 'start', name: d.name, device: d.device, v: 1 };
            scanner.onMessage(decode(encode(reply))!, { address: addr, port: 47800 });
          }
        }
      },
    });
    const advance = async (ms: number) => {
      now += ms / 1000;
      await vi.advanceTimersByTimeAsync(ms);
    };
    return { scanner, sent, online, advance, changes: () => changes };
  }

  it('不能廣播（iOS）也找得到：逐一掃描', async () => {
    const net = lan({ '192.168.43.1': { name: 'Pixel 8', device: 'phone' }, '192.168.43.27': { name: 'Galaxy Watch6', device: 'watch' } }, { allowBroadcast: false });
    net.scanner.start();
    await net.advance(500);
    expect(net.scanner.devices.map((d) => `${d.name}@${d.address}`).sort()).toEqual(['Galaxy Watch6@192.168.43.27', 'Pixel 8@192.168.43.1']);
    // 第一輪：2 個廣播 + 253 個位址，沒有送給自己
    expect(net.sent).toHaveLength(255);
    expect(net.sent).not.toContain('192.168.43.50');
    net.scanner.stop();
  });

  it('可以廣播時第一個封包就找到', async () => {
    const net = lan({ '192.168.43.1': { name: 'Pixel 8', device: 'phone' } }, { allowBroadcast: true });
    net.scanner.start();
    await net.advance(1);
    expect(net.scanner.devices.map((d) => d.name)).toEqual(['Pixel 8']);
    net.scanner.stop();
  });

  it('起點裝置離開畫面：幾秒後從清單消失；回來又出現', async () => {
    const net = lan({ '192.168.43.1': { name: 'Pixel 8', device: 'phone' } }, { allowBroadcast: false });
    net.scanner.start();
    await net.advance(500);
    expect(net.scanner.devices).toHaveLength(1);
    net.online.delete('192.168.43.1');
    await net.advance(4000);
    expect(net.scanner.devices).toHaveLength(1); // 還在容忍時間內
    await net.advance(5000);
    expect(net.scanner.devices).toHaveLength(0);
    expect(net.changes().at(-1)).toEqual([]);
    net.online.add('192.168.43.1');
    await net.advance(2500);
    expect(net.scanner.devices).toHaveLength(1);
    net.scanner.stop();
  });

  it('停止後不再送封包，清單清空', async () => {
    const net = lan({ '192.168.43.1': { name: 'Pixel 8', device: 'phone' } }, { allowBroadcast: true });
    net.scanner.start();
    await net.advance(100);
    net.scanner.stop();
    const n = net.sent.length;
    await net.advance(10000);
    expect(net.sent).toHaveLength(n);
    expect(net.scanner.devices).toEqual([]);
  });

  it('只認起點裝置的 here，其他訊息不會進清單', async () => {
    const net = lan({}, { allowBroadcast: true });
    net.scanner.start();
    await net.advance(1);
    net.scanner.onMessage({ type: 'hello', role: 'start', name: 'x', v: 1 }, { address: '192.168.43.9', port: 47800 });
    net.scanner.onMessage({ type: 'arm', raceId: 'r' }, { address: '192.168.43.9', port: 47800 });
    expect(net.scanner.devices).toEqual([]);
    net.scanner.stop();
  });
});
