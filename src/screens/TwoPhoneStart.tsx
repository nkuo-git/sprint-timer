import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LanInfo } from '../../modules/lan-info';
import { PrecisionClock } from '../../modules/precision-clock';
import { isLanIface } from '../core/discovery';
import { peerQuiet } from '../core/idle';
import { MotionOnsetDetector, defaultMotionConfig } from '../core/reaction';
import { ShakeMeter } from '../finish/guide';
import { useIdleBusy, useIdleScreen } from '../idle/IdleScreen';
import { defaultStartSequence, planStart } from '../core/startSequence';
import { StartCamera } from '../camera/StartCamera';
import { Link } from '../net/link';
import { lanInterfaces } from '../net/nearby';
import { Btn, C, Chip, Header, IconBtn, NUM, NumField, Segmented, SectionTitle, Stat, s } from '../ui/kit';
import { PeerQuietBanner } from '../ui/IdleWarning';
import { ResultView, type RunRecord } from '../ui/ResultView';
import { speak, sleepUntil, type CommandLang } from './commands';

type Phase = 'idle' | 'marks' | 'set' | 'gun' | 'done';

/** 雙手機模式：起跑手機（A）。發口令、鳴槍、（選用）用相機量反應時間。也是時鐘同步的 server。 */
export function TwoPhoneStart({ onBack }: { onBack(): void }) {
  const link = useRef<Link | null>(null);
  // 螢幕保持亮著，閒置太久才關。這支有人操作或正在跑口令時通知終點手機，兩支一起亮、一起關
  const idle = useIdleScreen(() => {
    const l = link.current;
    if (l?.peer) l.send({ type: 'active' });
  });
  const motion = useRef(new MotionOnsetDetector());
  const reported = useRef(false);
  const race = useRef<{ id: string; set: number; gun?: number; watchFrom: number } | null>(null);
  const [ip, setIp] = useState('…');
  // 終點手機的清單上顯示的名字
  const myName = useRef(LanInfo.deviceName()).current;
  const [peer, setPeer] = useState<string | null>(null);
  const [finishReady, setFinishReady] = useState(false);
  // 終點手機很久沒消息（它的螢幕關了、App 關了）：這時候開始口令也計不到時（設計稿 46）
  const [finishQuiet, setFinishQuiet] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  // 口令進行中到鳴槍後兩秒不關螢幕；之後等成績的期間靠終點手機「正在記錄」的通知保持亮著
  useIdleBusy('start-sequence', phase === 'marks' || phase === 'set' || phase === 'gun');
  const [lang, setLang] = useState<CommandLang>('zh');
  const [useCam, setUseCam] = useState(true);
  const [speakerDist, setSpeakerDist] = useState(defaultMotionConfig.speakerDistanceM);
  const [setMin, setSetMin] = useState(defaultStartSequence.setToGunMin);
  const [setMax, setSetMax] = useState(defaultStartSequence.setToGunMax);
  const [reaction, setReaction] = useState<number | null>(null);
  const [result, setResult] = useState<{ raw: number } | null>(null);
  const [gunInfo, setGunInfo] = useState('');
  // 待命時相機畫面一直在動 = 手機沒放穩，這樣量不到反應時間（設計稿 42）
  const shake = useRef(new ShakeMeter());
  const [shaky, setShaky] = useState(false);

  useEffect(() => {
    // 手動連線備用的 IP。每幾秒重問一次：進畫面之後才連上 Wi-Fi 或打開熱點也會更新
    let alive = true;
    const readIp = () =>
      lanInterfaces()
        .then((all) => alive && setIp(all.find(isLanIface)?.address ?? '（沒有連上 Wi-Fi 或熱點）'))
        .catch(() => alive && setIp('（取得失敗）'));
    readIp();
    const ipTimer = setInterval(readIp, 4000);
    PrecisionClock.prepareAudio().catch((e) => setGunInfo(`音訊初始化失敗：${e.message}`));
    const l = new Link();
    // 讓終點手機搜尋得到這一台
    l.identity = { name: myName, device: 'phone' };
    link.current = l;
    const quietTimer = setInterval(() => setFinishQuiet(peerQuiet(l.lastHeardAt === null ? null : l.lastHeardAt / 1000, Date.now() / 1000)), 2000);
    const off = l.on((m, from) => {
      // 終點那邊有動靜（有人操作、正在記錄、傳來成績）：這支也不要因為閒置關螢幕
      idle.remote();
      setFinishQuiet(false);
      if (m.type === 'hello') {
        setPeer(from.address);
        l.connect(from.address, from.port);
        l.send({ type: 'hello', role: 'start', name: myName, v: 1 });
      } else if (m.type === 'arm') setFinishReady(true);
      else if (m.type === 'result' && m.raceId === race.current?.id) setResult({ raw: m.raw });
    });
    return () => {
      alive = false;
      clearInterval(ipTimer);
      clearInterval(quietTimer);
      off();
      l.close();
    };
  }, []);

  const onEnergy = (t: number, e: number) => {
    const r = race.current;
    // 沒有在跑口令（還沒開始，或已鳴槍超過兩秒）時，順便看手機有沒有放穩
    if (!r || (r.gun !== undefined && t > r.gun + 2)) setShaky(shake.current.push(t, e));
    if (!r) return;
    // 預備後 0.6–1.2 秒當作「靜止基準」，之後開始偵測（鳴槍前的動作也會被抓到 = 搶跑）
    if (t < r.watchFrom - 0.6) return;
    const onset = motion.current.push(t, e, t < r.watchFrom ? 'still' : 'watch');
    if (onset && !reported.current && r.gun !== undefined) reportReaction(onset.t);
  };

  const reportReaction = (tOnset: number) => {
    const r = race.current!;
    if (r.gun === undefined || reported.current) return;
    reported.current = true;
    const heard = r.gun + speakerDist / 343.2;
    const rt = tOnset - heard;
    setReaction(rt);
    link.current?.sendReliable({ type: 'reaction', raceId: r.id, tOnset });
  };

  const start = async () => {
    const l = link.current!;
    const now = PrecisionClock.now;
    const id = Math.random().toString(36).slice(2, 8);
    const plan = planStart({ ...defaultStartSequence, setToGunMin: setMin, setToGunMax: Math.max(setMin, setMax) });
    const t0 = now();
    motion.current.reset();
    shake.current.reset();
    setShaky(false);
    reported.current = false;
    setReaction(null);
    setResult(null);
    setFinishReady(false);
    race.current = { id, set: t0 + plan.set, watchFrom: t0 + plan.set + 1.2 };

    // 通知終點：開始學背景、進入待命
    if (peer) l.sendReliable({ type: 'status', raceId: id, phase: 'marks' });
    await sleepUntil(now, t0 + plan.marks);
    setPhase('marks');
    speak('marks', lang);
    await sleepUntil(now, t0 + plan.set);
    setPhase('set');
    speak('set', lang);
    if (peer) l.sendReliable({ type: 'status', raceId: id, phase: 'set' });
    // 槍聲由原生端排程在精準時間播放，回傳實際從喇叭發出的時間
    const gun = await PrecisionClock.playGunAt(t0 + plan.gun);
    race.current.gun = gun.emittedAt;
    setGunInfo(`鳴槍量測方式：${gun.method}，輸出延遲 ${(gun.outputLatency * 1000).toFixed(1)}ms`);
    setPhase('gun');
    if (peer) l.sendReliable({ type: 'gun', raceId: id, tGun: gun.emittedAt }, 6);
    // 鳴槍前就偵測到動作（搶跑）
    const pre = motion.current.onset;
    if (pre) reportReaction(pre.t);
    setTimeout(() => {
      if (!motion.current.onset && useCam) link.current?.sendReliable({ type: 'reaction', raceId: id, tOnset: null });
      setPhase('done');
    }, 2000);
  };

  const [showSettings, setShowSettings] = useState(false);
  const [history, setHistory] = useState<RunRecord[]>([]);
  const lastRace = useRef('');
  const falseStart = reaction !== null && reaction < FALSE_START;

  // 收到成績就記一筆
  useEffect(() => {
    const id = race.current?.id;
    if (!result || !id || lastRace.current === id) return;
    lastRace.current = id;
    setHistory((h) => [...h, { n: h.length + 1, raw: falseStart ? null : result.raw }]);
  }, [result, falseStart]);

  if (result) {
    return (
      <ResultView
        raw={result.raw}
        reaction={reaction ?? undefined}
        falseStart={falseStart}
        context="雙手機"
        history={history}
        onAgain={() => {
          setResult(null);
          setReaction(null);
          setPhase('idle');
        }}
        onHome={onBack}
      />
    );
  }

  const busy = phase === 'marks' || phase === 'set';
  const step = PHASE_VIEW[phase];
  const stepIdx = ['marks', 'set', 'gun'].indexOf(phase === 'done' ? 'gun' : phase);
  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.pad, { flexGrow: 1 }]}>
        <Header onBack={onBack} kicker="雙手機 · 起點" title="起跑手機" right={<IconBtn label="設定" glyph="⋯" onPress={() => setShowSettings((v) => !v)} />} />
        {peer && finishQuiet ? (
          <PeerQuietBanner title="終點手機沒有回應" text="它的螢幕可能關了。去喚醒它、確認終點線還鎖定著，再開始口令。" />
        ) : peer ? (
          <View style={s.wrap}>
            <Chip tone="info" dot text={finishReady ? '終點已連線 · 待命中' : '終點已連線'} />
            {history.length ? <Chip text={`第 ${history.length + 1} 趟`} /> : null}
          </View>
        ) : (
          // 設計稿 37：不用輸入 IP，終點手機會自己找到這一台
          <View style={{ backgroundColor: C.infoBg, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <ActivityIndicator color={C.infoText} style={{ marginTop: 2 }} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: C.infoText, fontSize: 16, fontWeight: '700' }}>等待終點手機連線</Text>
              <Text style={{ color: C.soft, fontSize: 14, lineHeight: 22 }}>在終點手機的清單點「{myName}」就會連上，不用輸入任何東西。</Text>
              <Text style={[NUM, { color: C.dim, fontSize: 13 }]}>手動連線用的 IP：{ip}</Text>
            </View>
          </View>
        )}

        {useCam ? (
          // 設計稿 42：直式大畫面，看到的範圍就是偵測的範圍；口令狀態疊在預覽下緣
          <View style={styles.preview}>
            <StartCamera onEnergy={onEnergy} />
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={[styles.frame, { borderColor: shaky ? C.warn : C.text }]} />
              <View style={styles.previewTop}>
                <View style={[s.chip, styles.overlayChip]}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: shaky ? C.warn : C.infoText }} />
                  <Text style={{ color: shaky ? C.warn : C.infoText, fontSize: 13, fontWeight: '700' }}>{shaky ? '手機在晃' : '畫面穩定'}</Text>
                </View>
                <View style={[s.chip, styles.overlayChip]}>
                  <Text style={{ color: C.text, fontSize: 13 }}>起跑線上的跑者放進框裡</Text>
                </View>
              </View>
              {falseStart ? (
                <View style={[styles.previewPanel, { backgroundColor: 'rgba(58,18,24,0.94)' }]}>
                  <View style={{ gap: 2, flex: 1 }}>
                    <Text style={{ color: '#FFC2CA', fontSize: 13 }}>低於 0.100 秒判定搶跑，這趟不計</Text>
                    <Text style={{ color: C.badText, fontSize: 36, fontWeight: '900', lineHeight: 44 }}>搶跑</Text>
                  </View>
                  <Text style={[NUM, { color: '#FFC2CA', fontSize: 20, fontWeight: '700' }]}>{reaction!.toFixed(3)} s</Text>
                </View>
              ) : (
                <View style={styles.previewPanel}>
                  <View style={{ gap: 2, flex: 1 }}>
                    <Text style={{ color: C.soft, fontSize: 13, letterSpacing: 1 }}>{step.label}</Text>
                    <Text style={{ color: step.color, fontSize: 36, fontWeight: '900', lineHeight: 44 }}>{step.text}</Text>
                  </View>
                  <View style={[s.row, { gap: 6 }]}>
                    {[0, 1, 2].map((i) => (
                      <View key={i} style={{ width: 32, height: 6, borderRadius: 3, backgroundColor: i <= stepIdx ? C.accent : '#3A414D' }} />
                    ))}
                  </View>
                </View>
              )}
            </View>
          </View>
        ) : falseStart ? (
          <View style={[styles.panel, { backgroundColor: C.badBg, borderWidth: 2, borderColor: C.bad }]}>
            <Text style={{ color: C.badText, fontSize: 44, fontWeight: '900' }}>搶跑</Text>
            <Text style={[NUM, { color: '#FFC2CA', fontSize: 22 }]}>反應 {reaction!.toFixed(3)} s</Text>
            <Text style={{ color: '#FFC2CA', fontSize: 15 }}>低於 0.100 秒判定搶跑，這趟不計。</Text>
          </View>
        ) : (
          <View style={[styles.panel, { backgroundColor: C.card, borderWidth: 1, borderColor: C.line }]}>
            <Text style={{ color: C.dim, fontSize: 15, letterSpacing: 1.5 }}>{step.label}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: step.color, fontSize: 64, fontWeight: '900' }}>
              {step.text}
            </Text>
            <View style={[s.row, { marginTop: 8 }]}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={{ width: 40, height: 6, borderRadius: 3, backgroundColor: i <= stepIdx ? C.accent : C.line }} />
              ))}
            </View>
            <Text style={{ color: C.dim, fontSize: 14, marginTop: 8 }}>
              預備→鳴槍 隨機 {setMin}–{Math.max(setMin, setMax)} 秒
            </Text>
          </View>
        )}

        <View style={[s.row, { gap: 10, alignItems: 'stretch' }]}>
          <Stat label="反應時間（參考）" value={reaction !== null ? `${reaction.toFixed(3)} s` : '—'} color={falseStart ? C.badText : undefined} small />
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="起跑偵測相機"
            accessibilityState={{ checked: useCam }}
            onPress={() => setUseCam(!useCam)}
            style={({ pressed }) => [s.card, { flex: 1, minHeight: 60, padding: 12, gap: 4, borderRadius: 14, justifyContent: 'center' }, pressed && { opacity: 0.75 }]}
          >
            <Text style={{ color: C.dim, fontSize: 12 }}>起跑偵測相機</Text>
            <Text style={{ color: useCam ? C.infoText : C.dim, fontSize: 18, fontWeight: '700' }}>{useCam ? '開啟' : '關閉'}</Text>
          </Pressable>
        </View>
        <Text style={{ color: useCam && shaky ? C.warn : C.dim, fontSize: 13, lineHeight: 20 }}>
          {!useCam
            ? '相機已關閉，不用對準任何東西。這趟不量反應時間、也不判定搶跑，跑步成績不受影響。'
            : shaky
              ? '畫面一直在動，這樣量不到反應時間。把手機靠著東西立好，不要用手拿。'
              : '只用來量反應時間和抓搶跑，不影響成績。手機立著放穩在跑者側面 2–3 公尺，不需要可以關掉。'}
        </Text>

        {showSettings ? (
          <View style={s.card}>
            <SectionTitle>口令語言</SectionTitle>
            <Segmented<CommandLang> options={['zh', 'en']} value={lang} onChange={setLang} fmt={(l) => (l === 'zh' ? '中文' : 'English')} />
            <NumField label="預備→鳴槍 最短" value={setMin} onChange={setSetMin} unit="秒" />
            <NumField label="預備→鳴槍 最長" value={setMax} onChange={setSetMax} unit="秒" />
            <NumField label="手機喇叭到跑者距離" value={speakerDist} onChange={setSpeakerDist} unit="公尺" />
            {gunInfo ? <Text style={s.note}>{gunInfo}</Text> : null}
          </View>
        ) : null}

        {useCam ? null : <View style={{ flex: 1 }} />}
        {busy ? (
          <Btn big kind="danger" title={phase === 'marks' ? '各就各位…' : '預備…'} onPress={() => {}} disabled />
        ) : falseStart ? (
          <Btn big title="重新起跑" onPress={start} />
        ) : (
          <Btn big title={phase === 'idle' ? '開始口令' : '再一次'} onPress={start} />
        )}
        {phase === 'gun' || phase === 'done' ? <Text style={[s.note, { textAlign: 'center' }]}>已鳴槍，等待終點回傳成績…</Text> : null}
      </ScrollView>
    </View>
  );
}

const FALSE_START = 0.1;

const PHASE_VIEW: Record<Phase, { label: string; text: string; color: string }> = {
  idle: { label: '準備好就按開始', text: '待命', color: C.text },
  marks: { label: 'ON YOUR MARKS', text: '各就各位', color: C.text },
  set: { label: 'SET', text: '預備', color: C.warn },
  gun: { label: 'GO', text: '砰！', color: C.accent },
  done: { label: 'GO', text: '砰！', color: C.accent },
};

const styles = StyleSheet.create({
  panel: { minHeight: 260, borderRadius: 24, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  preview: { flexGrow: 1, minHeight: 320, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000' },
  previewTop: { position: 'absolute', left: 12, right: 12, top: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' },
  overlayChip: { backgroundColor: 'rgba(14,17,22,0.85)', paddingVertical: 5, paddingHorizontal: 11 },
  frame: { position: 'absolute', left: '11.5%', right: '11.5%', top: 56, bottom: 104, borderWidth: 2, borderStyle: 'dashed', borderRadius: 16 },
  previewPanel: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(14,17,22,0.88)', paddingTop: 12, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
