import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { PrecisionClock } from '../../modules/precision-clock';
import { announce, ttsOptions, type Command, type CommandLang, type VoiceInfo } from '../core/voice';

export type { CommandLang };

/** 手機上裝了哪些語音（用來挑台灣國語的聲音）。語音引擎還沒準備好時拿不到，之後要念的時候再問一次。 */
let voices: VoiceInfo[] = [];
function loadVoices() {
  Speech.getAvailableVoicesAsync()
    .then((v) => {
      if (v.length) voices = v;
    })
    .catch(() => {});
}
loadVoices();

/** 用手機系統的語音合成念一句話，locale 例如 'zh-TW'（台灣國語） */
export function say(text: string, locale: string, rate: number) {
  if (!voices.length) loadVoices();
  Speech.speak(text, { ...ttsOptions(locale, Platform.OS, voices), rate });
}

/**
 * 喊口令。中文播 App 內建的台灣國語錄音，英文（或錄音放不出來時）用語音合成。
 * 口令的時間不需精準，只有槍聲需要精準。
 */
export function speak(cmd: Command, lang: CommandLang) {
  void announce(cmd, lang, { playClip: PrecisionClock.playCommand, say });
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 等到 PrecisionClock 時間 t（秒），用 setTimeout，不需精準 */
export async function sleepUntil(now: () => number, t: number) {
  const ms = (t - now()) * 1000;
  if (ms > 0) await sleep(ms);
}
