import * as Network from 'expo-network';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { LanInfo } from '../../modules/lan-info';
import { PrecisionClock } from '../../modules/precision-clock';
import { Scanner, type Iface, type NearbyDevice } from '../core/discovery';
import { PORT, type Link } from './link';

/** 這支手機目前在區網上的位址。原生模組列得出來就用它（開熱點也看得到），否則退回系統回報的 Wi-Fi IP */
export async function lanInterfaces(): Promise<Iface[]> {
  const native = LanInfo.interfaces();
  if (native.length) return native;
  try {
    const ip = await Network.getIpAddressAsync();
    return ip && ip !== '0.0.0.0' ? [{ address: ip }] : [];
  } catch {
    return [];
  }
}

/**
 * 終點手機：[enabled] 時持續搜尋同一個 Wi-Fi／熱點上的起點裝置，回傳目前找到的清單。
 * 連上之後把 enabled 設成 false 就停止（不再對區網送封包）。
 */
export function useNearby(link: RefObject<Link | null>, enabled: boolean): NearbyDevice[] {
  const [devices, setDevices] = useState<NearbyDevice[]>([]);
  const scanner = useRef<Scanner | null>(null);

  useEffect(() => {
    const l = link.current;
    if (!enabled || !l) return;
    const sc = new Scanner({
      send: (m, address) => l.sendTo(m, { address, port: PORT }),
      ifaces: lanInterfaces,
      now: () => PrecisionClock.now(),
      onChange: setDevices,
    });
    scanner.current = sc;
    const off = l.on((m, from) => sc.onMessage(m, from));
    sc.start();
    return () => {
      off();
      sc.stop();
      scanner.current = null;
      setDevices([]);
    };
  }, [enabled, link]);

  return devices;
}
