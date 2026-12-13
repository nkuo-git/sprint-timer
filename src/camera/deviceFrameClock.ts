import { PrecisionClock } from '../../modules/precision-clock';
import { FrameClock } from './frameClock';

/** 這支手機的影格時鐘（影格時間 → PrecisionClock.now() 時基） */
export function createDeviceFrameClock(): FrameClock {
  let source = 'unknown';
  let monotonicOffset = 0;
  try {
    source = PrecisionClock.cameraTimestampSource();
    monotonicOffset = PrecisionClock.monotonicOffset();
  } catch {
    // 查不到就當作未知，由 FrameClock 用影格送達的延遲判斷
  }
  return new FrameClock({ monotonicOffset, realtime: source === 'realtime' || source === 'host' });
}
