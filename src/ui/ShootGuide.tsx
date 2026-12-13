import React, { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { AimCheck, CheckState, NoRunnerReport } from '../finish/guide';
import { fileStorage } from '../storage/fileStorage';
import { Btn, C, NUM } from './kit';

/**
 * 拍攝引導（設計稿 39 怎麼拍說明、40 對準範圍與檢查清單、41 沒抓到人的原因）。
 * 判斷邏輯在 src/finish/guide.ts，這裡只負責畫。
 */

const WARN_BG = '#3A2A0C';
const WARN_TEXT = '#FFE2A6';

function CheckIcon({ state }: { state: CheckState }) {
  const color = state === 'ok' ? C.infoText : state === 'warn' ? C.warn : state === 'bad' ? C.badText : C.dim;
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round">
      {state === 'warn' ? (
        <Path d="M12 3l10 18H2zM12 10v4M12 17.5v.5" />
      ) : (
        <>
          <Circle cx={12} cy={12} r={9.5} />
          <Path d={state === 'ok' ? 'M7.5 12.5l3 3 6-6.5' : state === 'bad' ? 'M8.5 8.5l7 7M15.5 8.5l-7 7' : 'M8 12h8'} />
        </>
      )}
    </Svg>
  );
}

/** 設計稿 40：開始前的四項檢查。有問題的那一項變黃，右邊寫該怎麼調 */
export function AimChecklist({ checks }: { checks: AimCheck[] }) {
  return (
    <View accessibilityLabel="開始前檢查" style={{ gap: 8 }}>
      {checks.map((c) => (
        <View key={c.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 26 }}>
          <CheckIcon state={c.state} />
          <Text style={{ flex: 1, color: c.state === 'idle' ? C.dim : C.text, fontSize: 15 }}>{c.label}</Text>
          {c.note ? <Text style={{ color: c.state === 'bad' ? C.badText : c.state === 'warn' ? C.warn : C.dim, fontSize: 14, fontWeight: '700' }}>{c.note}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function DashedV({ left, top, height }: { left: number; top: number; height: number }) {
  const n = Math.max(0, Math.floor(height / 14));
  return (
    <View style={{ position: 'absolute', left: left - 1, top, width: 2, height, overflow: 'hidden' }}>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={{ width: 2, height: 8, marginBottom: 6, backgroundColor: 'rgba(242,244,247,0.75)' }} />
      ))}
    </View>
  );
}

/** 設計稿 40：相機畫面中間的虛線範圍，終點線要放在裡面。left/right 是畫面座標（px） */
export function AimZone({ left, right, top, height }: { left: number; right: number; top: number; height: number }) {
  if (!(right > left) || height <= 0) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
      <View style={{ position: 'absolute', left, top, width: right - left, height, backgroundColor: 'rgba(242,244,247,0.07)' }} />
      <DashedV left={left} top={top} height={height} />
      <DashedV left={right} top={top} height={height} />
      <View style={{ position: 'absolute', left, top: top + 8, width: right - left, alignItems: 'center' }}>
        <View style={{ backgroundColor: 'rgba(14,17,22,0.85)', borderRadius: 999, paddingVertical: 5, paddingHorizontal: 12 }}>
          <Text style={{ color: C.text, fontSize: 13 }}>終點線放在這個範圍</Text>
        </View>
      </View>
    </View>
  );
}

/** 相機畫面右上角的「?」：打開怎麼拍的說明 */
export function HelpButton({ onPress }: { onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="怎麼拍"
      onPress={onPress}
      style={({ pressed }) => [{ width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(14,17,22,0.85)', borderWidth: 2, borderColor: C.infoText, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}
    >
      <Text style={{ color: C.infoText, fontSize: 22, fontWeight: '700' }}>?</Text>
    </Pressable>
  );
}

/** 黃色提醒條（相機畫面上方）：線是斜的、相機時間是估計值 */
export function WarnStrip({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: WARN_BG, borderWidth: 2, borderColor: C.warn, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14 }}>
      <CheckIcon state="warn" />
      <Text style={{ color: WARN_TEXT, fontSize: 14, lineHeight: 21, flex: 1 }}>{text}</Text>
    </View>
  );
}

const RULES: Array<[string, string, string]> = [
  ['站在', '終點線的延長線上', '，手機直拿。'],
  ['離最近的跑者 ', '2–3 公尺', '，頭到腳都拍得到。'],
  ['整條線放在', '畫面中間', '，看起來是直的。'],
  ['', '線要比地面亮', '，白線配深色跑道最好。地上沒有畫線的場地目前抓不到。'],
  ['開始口令的那一刻', '線上不要站人', '，跑者在槍響後直接跑過去。'],
];

const DIAGRAM_W = 350;
const LANE = 'rgba(233,226,216,0.6)';

/** 俯視示意圖：手機站在終點線的延長線上，離最近的跑道 2–3 公尺，鏡頭順著終點線看過去 */
function TopDownDiagram() {
  const runner = (left: number, top: number) => (
    <React.Fragment key={`${left}-${top}`}>
      <View style={{ position: 'absolute', left, top, width: 14, height: 14, borderRadius: 7, backgroundColor: C.text }} />
      <Svg style={{ position: 'absolute', left: left + 20, top }} width={34} height={14} viewBox="0 0 34 14" fill="none" stroke={C.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <Path d="M2 7h28M24 2l6 5-6 5" />
      </Svg>
    </React.Fragment>
  );
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="從上面看的示意圖：手機站在終點線的延長線上，離最近的跑道 2 到 3 公尺，鏡頭順著終點線看過去"
      style={{ width: DIAGRAM_W, height: 200, alignSelf: 'center', backgroundColor: C.card, borderRadius: 16, overflow: 'hidden' }}
    >
      <View style={{ position: 'absolute', left: 0, top: 14, width: DIAGRAM_W, height: 110, backgroundColor: '#8E4636' }} />
      {[14, 50, 86, 122].map((y) => (
        <View key={y} style={{ position: 'absolute', left: 0, top: y, width: DIAGRAM_W, height: 2, backgroundColor: LANE }} />
      ))}
      {/* 鏡頭看出去的範圍 */}
      <Svg style={{ position: 'absolute', left: 165, top: 14 }} width={100} height={146}>
        <Path d="M0 0H100L50 146Z" fill="rgba(255,122,61,0.28)" />
      </Svg>
      <View style={{ position: 'absolute', left: 213, top: 14, width: 5, height: 110, backgroundColor: '#F4EFE6' }} />
      <Text style={{ position: 'absolute', left: 226, top: 20, fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>終點線</Text>
      {runner(62, 26)}
      {runner(104, 62)}
      {runner(40, 98)}
      <View style={{ position: 'absolute', left: 190, top: 126, width: 2, height: 32, backgroundColor: C.infoText }} />
      <View style={{ position: 'absolute', left: 186, top: 126, width: 10, height: 2, backgroundColor: C.infoText }} />
      <View style={{ position: 'absolute', left: 186, top: 156, width: 10, height: 2, backgroundColor: C.infoText }} />
      <Text style={[NUM, { position: 'absolute', left: 90, top: 132, width: 90, textAlign: 'right', fontSize: 13, fontWeight: '700', color: C.infoText }]}>2–3 公尺</Text>
      <View style={{ position: 'absolute', left: 206, top: 160, width: 18, height: 30, borderWidth: 3, borderColor: C.accent, borderRadius: 5, backgroundColor: C.bg }} />
      <Text style={{ position: 'absolute', left: 234, top: 165, fontSize: 13, fontWeight: '700', color: '#FF9A68' }}>手機站這裡</Text>
    </View>
  );
}

/** 設計稿 39：怎麼拍才抓得到人。第一次進到點選終點線時自動出現，之後按「?」再看 */
export function AimHelpSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  if (!visible) return null;
  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="關閉說明" style={{ flex: 1 }} onPress={onClose} />
        <View style={{ maxHeight: '88%', backgroundColor: C.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
          <ScrollView contentContainerStyle={{ paddingTop: 20, paddingHorizontal: 20, paddingBottom: 28, gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <Text accessibilityRole="header" style={{ color: C.text, fontSize: 22, fontWeight: '900', flex: 1 }}>
                怎麼拍才抓得到人
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="關閉說明"
                onPress={onClose}
                style={({ pressed }) => [{ width: 48, height: 48, borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}
              >
                <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={C.text} strokeWidth={2} strokeLinecap="round">
                  <Path d="M6 6l12 12M18 6L6 18" />
                </Svg>
              </Pressable>
            </View>
            <TopDownDiagram />
            <View style={{ gap: 10 }}>
              {RULES.map(([pre, key, post], i) => (
                <View key={i} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                  <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: C.raised, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={[NUM, { color: '#FF9A68', fontSize: 14, fontWeight: '700' }]}>{i + 1}</Text>
                  </View>
                  <Text style={{ flex: 1, color: C.text, fontSize: 15, lineHeight: 23, paddingTop: 1 }}>
                    {pre}
                    <Text style={{ color: '#FF9A68', fontWeight: '700' }}>{key}</Text>
                    {post}
                  </Text>
                </View>
              ))}
            </View>
            <Btn title="知道了" onPress={onClose} style={{ minHeight: 64, borderRadius: 20 }} textStyle={{ fontSize: 20, fontWeight: '900' }} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const prefs = fileStorage('guide-prefs.json');

/**
 * 「怎麼拍」說明的開關：第一次使用時自動打開一次（之後記在手機上），其他時候由「?」打開。
 * @param auto false 時先不自動打開（例如終點手機還沒連線、畫面上還沒有點選終點線的說明）
 */
export function useAimHelp(auto: boolean): { visible: boolean; open(): void; close(): void } {
  const [visible, setVisible] = useState(false);
  const [seen, setSeen] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    prefs
      .load()
      .then((raw) => alive && setSeen(!!raw && JSON.parse(raw).aimHelpSeen === true))
      .catch(() => alive && setSeen(true));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (auto && seen === false) {
      setVisible(true);
      setSeen(true);
      prefs.save(JSON.stringify({ aimHelpSeen: true })).catch(() => {});
    }
  }, [auto, seen]);
  const open = useCallback(() => setVisible(true), []);
  const close = useCallback(() => setVisible(false), []);
  return { visible, open, close };
}

/** 設計稿 41：這趟沒有偵測到跑者時，寫出最可能的原因和這趟的狀況 */
export function NoRunnerCard({ report }: { report: NoRunnerReport }) {
  return (
    <View style={{ gap: 14 }}>
      <View style={{ backgroundColor: WARN_BG, borderWidth: 2, borderColor: C.warn, borderRadius: 20, paddingVertical: 14, paddingHorizontal: 16, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <CheckIcon state="warn" />
          <Text accessibilityRole="header" style={{ color: WARN_TEXT, fontSize: 20, fontWeight: '900', flex: 1 }}>
            這趟沒有偵測到跑者
          </Text>
        </View>
        <Text style={{ color: WARN_TEXT, fontSize: 15, lineHeight: 23 }}>{report.reason}</Text>
      </View>
      <View accessibilityLabel="這趟的狀況" style={{ backgroundColor: C.card, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 2 }}>
        {report.rows.map((r, i) => (
          <View key={r.label} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: C.line }}>
            <Text style={{ color: C.soft, fontSize: 15 }}>{r.label}</Text>
            <Text style={[NUM, { color: r.warn ? C.warn : r.neutral ? C.soft : C.infoText, fontSize: 15, fontWeight: '700', textAlign: 'right', flexShrink: 1 }]}>{r.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
