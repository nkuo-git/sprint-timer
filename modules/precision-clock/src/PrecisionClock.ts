import { requireNativeModule } from 'expo-modules-core';

/**
 * 精準時鐘與鳴槍（原生模組）。
 *
 * now() 的時基刻意和相機影格 timestamp 相同：
 *  - iOS：host time（mach_absolute_time），AVCaptureSession 影格時間也是它
 *  - Android：SystemClock.elapsedRealtimeNanos（CLOCK_BOOTTIME），
 *    相機 SENSOR_INFO_TIMESTAMP_SOURCE = REALTIME 時影格時間也是它
 * 所以時鐘同步、鳴槍時間、衝線時間可以直接相減。
 */
export interface AudioInfo {
  sampleRate: number;
  /** 系統回報的輸出延遲（秒） */
  outputLatency: number;
}

export interface GunResult {
  /** 槍聲第一個樣本實際從喇叭發出的時間（now() 時基，秒） */
  emittedAt: number;
  /** 這次量測用的輸出延遲（秒） */
  outputLatency: number;
  /** 量測方式：ios-scheduled / android-timestamp / android-estimated */
  method: string;
}

/** App 內建的口令錄音：台灣國語的「各就各位」「預備」 */
export type CommandClip = 'zh_marks' | 'zh_set';

interface NativeModule {
  now(): number;
  prepareAudio(): Promise<AudioInfo>;
  playGunAt(at: number): Promise<GunResult>;
  /** 播放內建的口令錄音；放不出來會 reject */
  playCommand(clip: CommandClip): Promise<void>;
  /** Android：後鏡頭影格時間戳來源。'realtime' 才能直接比較；iOS 一律回 'host' */
  cameraTimestampSource(): string;
  /** Android：CLOCK_BOOTTIME − CLOCK_MONOTONIC（秒）。影格時間戳不是 realtime 的手機要加回這個值；iOS 回 0 */
  monotonicOffset?(): number;
}

const Native = requireNativeModule<NativeModule>('PrecisionClock');

export const PrecisionClock = {
  now: (): number => Native.now(),
  prepareAudio: () => Native.prepareAudio(),
  playGunAt: (at: number) => Native.playGunAt(at),
  playCommand: (clip: CommandClip) => Native.playCommand(clip),
  cameraTimestampSource: () => Native.cameraTimestampSource(),
  monotonicOffset: (): number => Native.monotonicOffset?.() ?? 0,
};
