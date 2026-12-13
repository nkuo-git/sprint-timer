import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

/**
 * 這支手機在區網上的樣子（原生模組）：有哪些網路介面、叫什麼名字。
 * 自動搜尋起點裝置用：
 *  - interfaces()：連 Wi-Fi 時是 Wi-Fi 的位址；自己開熱點時是熱點那個介面的位址
 *    （系統給 App 的「Wi-Fi IP」在開熱點時是 0.0.0.0，所以要直接列網路介面）。
 *  - deviceName()：顯示在終點手機清單上的名字。
 * 舊版安裝檔沒有這個原生模組時，interfaces() 回空陣列（呼叫端退回用 Wi-Fi IP），名字用機型。
 */
export interface LanInterface {
  name: string;
  address: string;
  prefixLength?: number;
  broadcast?: string | null;
}

interface NativeModule {
  interfaces(): LanInterface[];
  deviceName(): string;
}

const Native = requireOptionalNativeModule<NativeModule>('LanInfo');

function fallbackName(): string {
  if (Platform.OS === 'android') {
    const model = (Platform.constants as { Model?: string }).Model;
    return model || 'Android 手機';
  }
  return Platform.OS === 'ios' ? 'iPhone' : '手機';
}

export const LanInfo = {
  supported: !!Native,

  interfaces(): LanInterface[] {
    try {
      return Native ? Native.interfaces() : [];
    } catch {
      return [];
    }
  },

  deviceName(): string {
    try {
      const n = Native?.deviceName()?.trim();
      return n || fallbackName();
    } catch {
      return fallbackName();
    }
  },
};
