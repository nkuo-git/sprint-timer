/**
 * 兩支手機之間的訊息（UDP JSON）。時間一律是送出方的 PrecisionClock 秒數。
 * A = 起跑手機（時鐘 server），B = 終點手機（client）。
 */
export type Msg =
  | { type: 'hello'; role: 'start' | 'finish'; name: string; v: 1 }
  // 自動搜尋：終點對整個區網問「誰是起點裝置？」，起點裝置（手機或手錶）直接回 here。
  // 還沒連線就會收送，所以這兩則訊息不代表「已連線」。
  | { type: 'discover'; id: number; v: 1 }
  | { type: 'here'; id: number; role: 'start'; name: string; device: 'phone' | 'watch'; v: 1 }
  | { type: 'ping'; id: number; t0: number }
  | { type: 'pong'; id: number; t0: number; t1: number; t2: number }
  | { type: 'arm'; raceId: string } // B → A：終點已就緒，可以開始口令
  | { type: 'status'; raceId: string; phase: 'marks' | 'set' | 'aborted' }
  | { type: 'gun'; raceId: string; tGun: number }
  | { type: 'reaction'; raceId: string; tOnset: number | null }
  | { type: 'result'; raceId: string; raw: number; reaction?: number; falseStart?: boolean }
  | { type: 'ack'; of: string; raceId: string };

export function encode(m: Msg): string {
  return JSON.stringify(m);
}

export function decode(s: string): Msg | null {
  try {
    const m = JSON.parse(s);
    return m && typeof m.type === 'string' ? (m as Msg) : null;
  } catch {
    return null;
  }
}
