import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultStartSequence } from '../src/core/startSequence';
import { announce, commandClip, pickVoice, ttsOptions, type CommandClip, type VoiceInfo } from '../src/core/voice';

const root = join(__dirname, '..');
const androidRaw = join(root, 'modules/precision-clock/android/src/main/res/raw');
const iosAudio = join(root, 'modules/precision-clock/ios/audio');
const CLIPS: CommandClip[] = ['zh_marks', 'zh_set'];

/** 讀 wav 檔頭（只認 16-bit PCM） */
function wav(file: string) {
  const b = readFileSync(file);
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  expect(b.toString('ascii', 8, 12)).toBe('WAVE');
  let p = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(p + 8), channels: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') {
      if (!fmt) throw new Error('fmt chunk missing');
      const n = size / 2;
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(b.readInt16LE(p + 8 + i * 2)));
      return { ...fmt, seconds: n / fmt.channels / fmt.rate, peak: peak / 32768 };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error('data chunk missing');
}

describe('起跑口令的聲音', () => {
  it('中文口令用內建錄音，英文沒有錄音', () => {
    expect(commandClip('marks', 'zh')).toBe('zh_marks');
    expect(commandClip('set', 'zh')).toBe('zh_set');
    expect(commandClip('marks', 'en')).toBeNull();
    expect(commandClip('set', 'en')).toBeNull();
  });

  it('中文：播錄音，不用語音合成', async () => {
    const played: string[] = [];
    const said: string[] = [];
    const how = await announce('marks', 'zh', { playClip: async (c) => void played.push(c), say: (t) => void said.push(t) });
    expect(how).toBe('clip');
    expect(played).toEqual(['zh_marks']);
    expect(said).toEqual([]);
  });

  it('錄音放不出來：改用台灣國語的語音合成，還是有聲音', async () => {
    const said: unknown[][] = [];
    const how = await announce('set', 'zh', { playClip: () => Promise.reject(new Error('no clip')), say: (...a) => void said.push(a) });
    expect(how).toBe('tts');
    expect(said).toEqual([['預備', 'zh-TW', 0.9]]);
  });

  it('英文：語音合成', async () => {
    const played: string[] = [];
    const said: unknown[][] = [];
    await announce('marks', 'en', { playClip: async (c) => void played.push(c), say: (...a) => void said.push(a) });
    expect(played).toEqual([]);
    expect(said).toEqual([['On your marks', 'en-US', 0.9]]);
  });
});

describe('語音合成挑哪個聲音', () => {
  const v = (identifier: string, language: string, quality = 'Default'): VoiceInfo => ({ identifier, language, quality });
  const google = [
    v('en-us-x-sfg-local', 'en-US'),
    v('cmn-cn-x-ccc-local', 'zh-CN'),
    v('yue-hk-x-jar-local', 'yue-HK'),
    v('cmn-tw-x-ctc-network', 'zh-TW', 'Enhanced'),
    v('cmn-tw-x-ctc-local', 'zh-TW'),
    v('cmn-tw-x-ctd-local', 'zh-TW'),
  ];

  it('挑台灣國語，不挑大陸普通話或粵語；先挑不用上網的', () => {
    expect(pickVoice(google, 'zh-TW')?.identifier).toBe('cmn-tw-x-ctc-local');
    expect(pickVoice(google, 'en-US')?.identifier).toBe('en-us-x-sfg-local');
  });

  it('語言寫成 cmn-TW、zh_TW，或只有名字看得出地區，也認得', () => {
    expect(pickVoice([v('a', 'cmn-TW')], 'zh-TW')?.identifier).toBe('a');
    expect(pickVoice([v('b', 'zh_TW')], 'zh-TW')?.identifier).toBe('b');
    expect(pickVoice([v('cmn-tw-x-ctc-local', 'zh')], 'zh-TW')?.identifier).toBe('cmn-tw-x-ctc-local');
  });

  it('iOS：同樣是台灣國語時挑品質較好的', () => {
    const ios = [v('com.apple.voice.compact.zh-TW.Meijia', 'zh-TW'), v('com.apple.voice.enhanced.zh-TW.Meijia', 'zh-TW', 'Enhanced'), v('com.apple.voice.compact.zh-CN.Tingting', 'zh-CN')];
    expect(pickVoice(ios, 'zh-TW')?.identifier).toBe('com.apple.voice.enhanced.zh-TW.Meijia');
  });

  it('手機沒裝台灣國語：不指定聲音', () => {
    expect(pickVoice([v('cmn-cn-x-ccc-local', 'zh-CN'), v('zh-HK-x', 'zh-HK')], 'zh-TW')).toBeUndefined();
    expect(pickVoice([], 'zh-TW')).toBeUndefined();
  });

  it('Android 的語言代碼不能帶地區（帶了會整個被忽略），地區靠指定聲音', () => {
    expect(ttsOptions('zh-TW', 'android', google)).toEqual({ language: 'zh', voice: 'cmn-tw-x-ctc-local' });
    expect(ttsOptions('zh-TW', 'android', [])).toEqual({ language: 'zh' });
    expect(ttsOptions('zh-TW', 'ios', [])).toEqual({ language: 'zh-TW' });
  });
});

describe('內建的口令錄音檔', () => {
  for (const clip of CLIPS) {
    it(`${clip}：Android 和 iOS 是同一份、格式正確、夠大聲`, () => {
      const a = readFileSync(join(androidRaw, `cmd_${clip}.wav`));
      const i = readFileSync(join(iosAudio, `cmd_${clip}.wav`));
      expect(a.equals(i)).toBe(true);
      const w = wav(join(androidRaw, `cmd_${clip}.wav`));
      expect(w).toMatchObject({ format: 1, channels: 1, bits: 16 });
      expect(w.rate).toBeGreaterThanOrEqual(22050);
      expect(w.peak).toBeGreaterThan(0.8);
      expect(w.seconds).toBeGreaterThan(0.4);
    });
  }

  it('「預備」在鳴槍前就講完（預備到鳴槍最短間隔內留至少 0.5 秒安靜）', () => {
    const w = wav(join(androidRaw, 'cmd_zh_set.wav'));
    expect(w.seconds).toBeLessThan(defaultStartSequence.setToGunMin - 0.5);
  });

  it('「各就各位」在喊「預備」前就講完（中間留至少 1 秒安靜）', () => {
    const w = wav(join(androidRaw, 'cmd_zh_marks.wav'));
    expect(w.seconds).toBeLessThan(defaultStartSequence.marksToSet - 1);
  });

  it('手機（Android、iOS）的原生程式都認得每一段錄音', () => {
    const kt = readFileSync(join(root, 'modules/precision-clock/android/src/main/java/expo/modules/precisionclock/PrecisionClockModule.kt'), 'utf8');
    const swift = readFileSync(join(root, 'modules/precision-clock/ios/PrecisionClockModule.swift'), 'utf8');
    for (const clip of CLIPS) {
      expect(kt).toContain(`"${clip}" -> R.raw.cmd_${clip}`);
      expect(swift).toContain(`"${clip}"`);
    }
  });
});
