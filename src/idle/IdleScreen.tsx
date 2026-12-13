import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { ActivityBeacon, DEFAULT_IDLE_MIN, IdleTimer, idleChoice, sameIdleView, type IdleView } from '../core/idle';
import { fileStorage } from '../storage/fileStorage';
import { IdleWarning } from '../ui/IdleWarning';

/**
 * 閒置自動關閉螢幕（規則在 src/core/idle.ts）。
 *
 * - `IdleProvider` 包在整個 App 外面：記住設定、接住每一次碰螢幕、決定現在要不要讓螢幕保持亮著。
 * - 計時畫面（起點、終點、單手機）呼叫 `useIdleScreen()`：只有這些畫面會讓螢幕保持亮著，
 *   其他畫面本來就照手機系統的設定。
 * - 正在跑口令、正在計時的元件呼叫 `useIdleBusy(key, true)`：這段時間不關。
 */

const KEEP_AWAKE = 'idle-screen';
const file = fileStorage('settings.json');
const nowS = () => Date.now() / 1000;

type Ctx = {
  /** 閒置幾分鐘後關螢幕；null = 不關閉 */
  minutes: number | null;
  setMinutes(m: number | null): void;
  /** 計時畫面進場。[onLocalActive]：這支手機有動靜時呼叫（用來通知連線中的另一支裝置）。回傳離場時要呼叫的函式 */
  attach(onLocalActive: (() => void) | undefined): () => void;
  setBusy(key: string, on: boolean): void;
  /** 連線中的另一支裝置有動靜 */
  remote(): void;
};

const noop = () => {};
const Context = createContext<Ctx>({ minutes: DEFAULT_IDLE_MIN, setMinutes: noop, attach: () => noop, setBusy: noop, remote: noop });

export function IdleProvider({ children }: { children: React.ReactNode }) {
  const [minutes, setMinutesState] = useState<number | null>(DEFAULT_IDLE_MIN);
  const timer = useRef<IdleTimer | null>(null);
  if (!timer.current) timer.current = new IdleTimer(DEFAULT_IDLE_MIN * 60, nowS());
  const beacon = useRef(new ActivityBeacon());
  const senders = useRef(new Set<() => void>());
  // 目前有幾個計時畫面開著（正常是 0 或 1）
  const [screens, setScreens] = useState(0);
  const [view, setView] = useState<IdleView>({ state: 'awake' });
  const managed = screens > 0;

  const refresh = useCallback(() => {
    const v = timer.current!.check(nowS());
    setView((old) => (sameIdleView(old, v) ? old : v));
  }, []);

  const notifyPeer = useCallback(() => {
    senders.current.forEach((send) => {
      try {
        send();
      } catch {
        // 還沒連線或 socket 已關：不重要
      }
    });
  }, []);

  /** 這支手機自己的動靜：有人碰螢幕、App 回到前景 */
  const local = useCallback(() => {
    const now = nowS();
    timer.current!.activity(now);
    if (beacon.current.onActivity(now)) notifyPeer();
    refresh();
  }, [notifyPeer, refresh]);

  const remote = useCallback(() => {
    timer.current!.activity(nowS());
    refresh();
  }, [refresh]);

  // 讀設定
  useEffect(() => {
    let alive = true;
    file
      .load()
      .then((raw) => {
        if (!alive || !raw) return;
        const m = idleChoice(JSON.parse(raw).idleMin);
        setMinutesState(m);
        timer.current!.setTimeoutS(m === null ? null : m * 60, nowS());
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const setMinutes = useCallback(
    (m: number | null) => {
      setMinutesState(m);
      timer.current!.setTimeoutS(m === null ? null : m * 60, nowS());
      refresh();
      void file.save(JSON.stringify({ idleMin: m })).catch(() => {});
    },
    [refresh],
  );

  const attach = useCallback(
    (onLocalActive: (() => void) | undefined) => {
      // 剛進計時畫面本身就是動靜
      timer.current!.activity(nowS());
      if (onLocalActive) senders.current.add(onLocalActive);
      setScreens((n) => n + 1);
      refresh();
      return () => {
        if (onLocalActive) senders.current.delete(onLocalActive);
        setScreens((n) => n - 1);
      };
    },
    [refresh],
  );

  const setBusy = useCallback(
    (key: string, on: boolean) => {
      timer.current!.setBusy(key, on, nowS());
      refresh();
    },
    [refresh],
  );

  // 計時畫面開著時每秒看一次：要不要開始倒數、要不要放手；計時中順便通知另一支裝置
  useEffect(() => {
    if (!managed) return;
    const id = setInterval(() => {
      const now = nowS();
      if (beacon.current.onTick(now, timer.current!.isBusy(now))) notifyPeer();
      refresh();
    }, 1000);
    return () => clearInterval(id);
  }, [managed, notifyPeer, refresh]);

  // 螢幕關掉之後使用者按電源鍵回來：算動靜，螢幕重新保持亮著
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') local();
    });
    return () => sub.remove();
  }, [local]);

  // 真正控制螢幕的地方：計時畫面開著、而且還沒閒置到該關，才讓螢幕保持亮著
  const keepOn = managed && view.state !== 'released';
  useEffect(() => {
    if (!keepOn) return;
    void activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [keepOn]);

  const ctx = useMemo<Ctx>(() => ({ minutes, setMinutes, attach, setBusy, remote }), [minutes, setMinutes, attach, setBusy, remote]);
  return (
    <Context.Provider value={ctx}>
      {/* onTouchStart 不搶手勢：每一次碰螢幕（按鈕、捲動、點相機畫面）都會經過這裡 */}
      <View style={{ flex: 1 }} onTouchStart={local}>
        {children}
        {managed && view.state === 'warning' ? <IdleWarning secondsLeft={view.secondsLeft} onContinue={local} /> : null}
      </View>
    </Context.Provider>
  );
}

/**
 * 計時畫面用（取代原本的 useKeepAwake）：螢幕保持亮著，閒置太久才關。
 * @param onLocalActive 這支手機有人操作或正在計時時呼叫，用來通知連線中的另一支裝置；沒有連線對象就不用給
 * @returns remote()：收到另一支裝置的訊息時呼叫，兩支才會一起保持亮著
 */
export function useIdleScreen(onLocalActive?: () => void): { remote(): void } {
  const { attach, remote } = useContext(Context);
  const latest = useRef(onLocalActive);
  latest.current = onLocalActive;
  useEffect(() => attach(() => latest.current?.()), [attach]);
  return useMemo(() => ({ remote }), [remote]);
}

/** 正在跑口令或正在計時：這段時間螢幕不關。[key] 每個來源取一個固定的名字 */
export function useIdleBusy(key: string, busy: boolean) {
  const { setBusy } = useContext(Context);
  useEffect(() => {
    if (!busy) return;
    setBusy(key, true);
    return () => setBusy(key, false);
  }, [key, busy, setBusy]);
}

/** 設定頁用 */
export function useIdleSetting(): { minutes: number | null; setMinutes(m: number | null): void } {
  const { minutes, setMinutes } = useContext(Context);
  return { minutes, setMinutes };
}
