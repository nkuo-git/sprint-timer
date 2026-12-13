import React, { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { PrecisionClock } from '../../modules/precision-clock';
import { ClockModel } from '../core/clockSync';
import { twoPhoneResult, type RaceResult } from '../core/result';
import type { NearbyDevice } from '../core/discovery';
import { useIdleScreen } from '../idle/IdleScreen';
import { Link, PORT, syncRound } from '../net/link';
import { useNearby } from '../net/nearby';
import { HandheldFinish, type HandheldHandle } from '../ui/HandheldFinish';
import { C, Chip, s } from '../ui/kit';
import { NearbyPanel } from '../ui/NearbyPanel';

/** 雙手機模式：終點手機（B）。和起跑手機同步時鐘、用高速相機抓衝線。 */
export function TwoPhoneFinish({ onBack }: { onBack(): void }) {
  const hh = useRef<HandheldHandle>(null);
  const link = useRef<Link | null>(null);
  // 螢幕保持亮著，閒置太久才關。這支有人操作或正在記錄時通知起點裝置，兩支一起亮、一起關
  const idle = useIdleScreen(() => {
    const l = link.current;
    if (l?.peer) l.send({ type: 'active' });
  });
  const clock = useRef(new ClockModel());
  const race = useRef<{ id: string; gun?: number; cross?: { t: number; frameInterval: number }; onset?: number | null; sent?: boolean }>({ id: '' });
  const [host, setHost] = useState('192.168.');
  const [connected, setConnected] = useState(false);
  // 連線中的那一台：清單上的 key；手動輸入 IP 時是 'manual'
  const [connecting, setConnecting] = useState<{ key: string; name: string } | null>(null);
  const [connectErr, setConnectErr] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [peerName, setPeerName] = useState('');
  const connectTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [sync, setSync] = useState<string>('尚未同步');
  const [syncErr, setSyncErr] = useState<number | null>(null);
  // 同步的來回訊息都沒有回來：起點裝置的螢幕關了、App 關了，或走出 Wi-Fi 範圍
  const [startQuiet, setStartQuiet] = useState(false);
  const [gunLocal, setGunLocal] = useState<number | null>(null);
  const [raceNo, setRaceNo] = useState(1);
  // 雙手機模式沒有事先設定距離：在成績畫面選，選過之後同一次計時沿用
  const [distance, setDistance] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const [result, setResult] = useState<RaceResult | null>(null);
  const [linkReady, setLinkReady] = useState(false);

  const finish = () => {
    const r = race.current;
    if (r.gun === undefined || !r.cross || !clock.current.ready) return;
    const res = twoPhoneResult({
      gunOnA: r.gun,
      crossOnB: r.cross.t,
      clock: clock.current,
      frameInterval: r.cross.frameInterval,
      motionOnsetOnA: r.onset ?? undefined,
    });
    setResult(res);
    if (!r.sent) {
      r.sent = true;
      link.current?.sendReliable({ type: 'result', raceId: r.id, raw: res.raw, reaction: res.reaction, falseStart: res.falseStart });
    }
  };

  useEffect(() => {
    const l = new Link(0); // 隨機本機 port
    link.current = l;
    setLinkReady(true);
    const off = l.on((m) => {
      // 起點那邊有動靜（有人操作、開始口令）：這支也不要因為閒置關螢幕。同步用的 pong、搜尋用的 here 不算
      if (m.type !== 'pong' && m.type !== 'here') idle.remote();
      if (m.type === 'hello') setConnected(true);
      else if (m.type === 'status') {
        if (m.phase === 'marks' && race.current.id !== m.raceId) {
          race.current = { id: m.raceId };
          setResult(null);
          setGunLocal(null);
          setStatus(hh.current?.arm() ? '各就各位' : '還沒鎖定終點線，這趟無法計時');
        } else if (m.phase === 'set') setStatus('預備');
      } else if (m.type === 'gun' && m.raceId === race.current.id && race.current.gun === undefined) {
        race.current.gun = m.tGun;
        setGunLocal(clock.current.ready ? clock.current.serverToClient(m.tGun) : PrecisionClock.now());
        setStatus('已鳴槍，計時中');
        finish();
      } else if (m.type === 'reaction' && m.raceId === race.current.id && race.current.onset === undefined) {
        race.current.onset = m.tOnset;
        race.current.sent = false;
        finish();
      }
    });
    return () => {
      off();
      l.close();
    };
  }, []);

  // 連線後每 8 秒同步一次，持續追蹤時鐘漂移
  useEffect(() => {
    if (!connected) return;
    let alive = true;
    const loop = async () => {
      while (alive) {
        try {
          const r = await syncRound(link.current!, clock.current);
          setSyncErr(r.errMs);
          setStartQuiet(false);
          setSync(`時鐘差 ${r.offsetMs.toFixed(1)}ms，誤差 ±${r.errMs.toFixed(2)}ms，漂移 ${clock.current.skewPpm.toFixed(1)}ppm`);
        } catch (e: any) {
          setSync(e.message);
          if (alive) setStartQuiet(true);
        }
        await new Promise((r) => setTimeout(r, 8000));
      }
    };
    loop();
    return () => {
      alive = false;
    };
  }, [connected]);

  // 還沒連線時自動搜尋同一個 Wi-Fi／熱點上的起點裝置（連上就停）
  const nearby = useNearby(link, linkReady && !connected);

  const stopConnecting = () => {
    connectTimers.current.forEach(clearTimeout);
    connectTimers.current = [];
  };
  useEffect(() => stopConnecting, []);

  /** 對起點裝置說 hello，等它回 hello 才算連上。UDP 會掉封包，所以多送幾次；3 秒沒回應就當作連不上 */
  const connectTo = (address: string, port: number, key: string, name: string) => {
    const l = link.current;
    if (!l) return;
    stopConnecting();
    setConnectErr(null);
    setConnecting({ key, name });
    setPeerName(name);
    l.connect(address, port);
    for (let i = 0; i < 6; i++) {
      connectTimers.current.push(setTimeout(() => l.sendTo({ type: 'hello', role: 'finish', name: 'finish', v: 1 }, { address, port }), i * 400));
    }
    connectTimers.current.push(
      setTimeout(() => {
        setConnecting(null);
        setConnectErr(`連不上「${name}」。確認它還停在起點畫面，再點一次。`);
      }, 3000),
    );
  };

  const pick = (d: NearbyDevice) => connectTo(d.address, d.port, d.key, d.name);

  const connectHost = () => {
    const h = host.trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
      setConnectErr('IP 的格式像 192.168.1.23，請再檢查一次。');
      return;
    }
    connectTo(h, PORT, 'manual', h);
  };

  useEffect(() => {
    if (!connected) return;
    stopConnecting();
    setConnecting(null);
    setConnectErr(null);
  }, [connected]);

  const onRunner = (t: number, frameInterval: number) => {
    const r = race.current;
    if (r.cross) return;
    // 鳴槍前經過終點線的人不算
    if (r.gun !== undefined && clock.current.ready && t <= clock.current.serverToClient(r.gun)) return;
    r.cross = { t, frameInterval };
    finish();
  };

  const onArmed = () => {
    if (race.current.id) link.current?.sendReliable({ type: 'arm', raceId: race.current.id });
  };

  const first = result;
  const note =
    first?.reaction !== undefined
      ? `第 1 位反應時間（參考）：${first.reaction.toFixed(3)} s${first.falseStart ? '　⚠ 搶跑' : ''}`
      : undefined;

  return (
    <HandheldFinish
      ref={hh}
      onBack={onBack}
      mode="two-phone"
      distanceM={distance}
      onDistanceChange={setDistance}
      raceExtra={result ? { reaction: result.reaction, falseStart: result.falseStart } : undefined}
      raceNo={raceNo}
      fps={240}
      startAt={gunLocal}
      status={status}
      resultNote={note}
      chips={
        connected && startQuiet ? (
          <Chip tone="warn" dot text="起點沒有回應" />
        ) : (
          <Chip tone="overlay" dot text={syncErr !== null ? `同步 ±${syncErr.toFixed(1)}ms` : connected ? '同步中…' : '未連線'} />
        )
      }
      onArmed={onArmed}
      onRunner={onRunner}
      onAgain={() => {
        setResult(null);
        setGunLocal(null);
        setRaceNo((n) => n + 1);
        setStatus('');
      }}
      idleControls={(locked) =>
        connected ? (
          <>
            {!locked && status ? <Text style={{ color: C.warn, fontSize: 14 }}>{status}</Text> : null}
            <Text style={s.note}>
              {locked ? '準備好了。等起點按「開始口令」就會自動開始記錄。' : '先鎖定終點線，再請起點按「開始口令」。'}
              {'\n'}
              {peerName ? `已連線：${peerName}　` : ''}
              {sync}
            </Text>
          </>
        ) : (
          <NearbyPanel
            devices={nearby}
            connectingKey={connecting?.key ?? null}
            error={connectErr}
            manual={manual}
            host={host}
            onPick={pick}
            onManual={(m) => {
              setManual(m);
              setConnectErr(null);
            }}
            onHost={setHost}
            onConnectHost={connectHost}
          />
        )
      }
      idleOnly={!connected}
    />
  );
}
