/**
 * 起跑口令和語音播報要用哪個聲音。
 *
 * 中文口令（各就各位／預備）用 App 內建的台灣國語錄音，每支手機、手錶聽起來都一樣；
 * 錄音放不出來、或是英文口令、長跑報里程這類臨時組出來的句子，才用手機系統的語音合成。
 */

export type CommandLang = 'zh' | 'en';
export type Command = 'marks' | 'set';
/** App 內建的口令錄音（modules/precision-clock 的 playCommand 認得的名字） */
export type CommandClip = 'zh_marks' | 'zh_set';

export const COMMAND_TEXT: Record<CommandLang, Record<Command, string>> = {
  zh: { marks: '各就各位', set: '預備' },
  en: { marks: 'On your marks', set: 'Set' },
};

/** 語音合成時每種口令語言要的腔調 */
export const COMMAND_LOCALE: Record<CommandLang, string> = { zh: 'zh-TW', en: 'en-US' };

/** 這句口令有沒有內建錄音 */
export function commandClip(cmd: Command, lang: CommandLang): CommandClip | null {
  if (lang !== 'zh') return null;
  return cmd === 'marks' ? 'zh_marks' : 'zh_set';
}

export interface VoiceInfo {
  identifier: string;
  language: string;
  quality?: string;
}

/** 同一種語言的不同寫法：Android 的國語語音有的標 zh、有的標 cmn */
const SAME_LANGUAGE: Record<string, string[]> = { zh: ['zh', 'cmn'] };

const parts = (tag: string) => tag.toLowerCase().replace(/_/g, '-').split('-');

/**
 * 從手機裝的語音裡挑出指定語言＋地區的那一個（例如 zh-TW = 台灣國語），沒有就回傳 undefined。
 * 同樣符合時先挑不用上網的（田徑場不一定有網路），再挑品質較好的。
 */
export function pickVoice(voices: readonly VoiceInfo[], tag: string): VoiceInfo | undefined {
  const [lang, region] = parts(tag);
  if (!region) return undefined;
  const langs = SAME_LANGUAGE[lang] ?? [lang];
  const matches = (v: VoiceInfo) => {
    const [l, r] = parts(v.language);
    if (langs.includes(l) && r === region) return true;
    // 有些語音引擎沒標地區，只能從名字看（例如 cmn-tw-x-ctc-local）
    const [nl, nr] = parts(v.identifier);
    return !r && langs.includes(nl) && nr === region;
  };
  const score = (v: VoiceInfo) => (/network/i.test(v.identifier) ? 0 : 2) + (v.quality === 'Enhanced' ? 1 : 0);
  let best: VoiceInfo | undefined;
  for (const v of voices) if (matches(v) && (!best || score(v) > score(best))) best = v;
  return best;
}

/**
 * 語音合成要帶的語言和聲音。
 * Android 的 expo-speech 只吃不含地區的語言代碼：給 'zh-TW' 會被當成無效，結果用手機系統語言的聲音去念，
 * 所以 Android 上語言只給 'zh'，台灣國語要靠明確指定聲音。iOS 可以直接給 'zh-TW'。
 */
export function ttsOptions(tag: string, os: string, voices: readonly VoiceInfo[]): { language: string; voice?: string } {
  const voice = pickVoice(voices, tag)?.identifier;
  const language = os === 'android' ? parts(tag)[0] : tag;
  return voice ? { language, voice } : { language };
}

export interface AnnounceDeps {
  /** 播放內建錄音；放不出來要 reject */
  playClip(clip: CommandClip): Promise<void>;
  /** 用語音合成念一句話 */
  say(text: string, locale: string, rate: number): void;
}

/** 喊一句口令：有內建錄音就播錄音，沒有或播不出來就用語音合成。回傳實際用了哪一種。 */
export async function announce(cmd: Command, lang: CommandLang, deps: AnnounceDeps): Promise<'clip' | 'tts'> {
  const clip = commandClip(cmd, lang);
  if (clip) {
    try {
      await deps.playClip(clip);
      return 'clip';
    } catch {
      // 錄音放不出來：下面改用語音合成，至少有聲音
    }
  }
  deps.say(COMMAND_TEXT[lang][cmd], COMMAND_LOCALE[lang], 0.9);
  return 'tts';
}
