import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { IDLE_CHOICES } from '../core/idle';
import { useIdleSetting } from '../idle/IdleScreen';
import { MoonIcon } from '../ui/IdleWarning';
import { C, Header, NUM, s } from '../ui/kit';

const label = (m: number | null) => (m === null ? '不關閉' : `${m} 分`);

/** 設計稿「44 設定：閒置多久關閉螢幕」。從首頁右上角的設定鈕進來，不用登入 */
export function Settings({ onBack }: { onBack(): void }) {
  const { minutes, setMinutes } = useIdleSetting();
  const never = minutes === null;
  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.pad, { flexGrow: 1 }]}>
        <Header onBack={onBack} title="設定" />

        <View accessibilityLabel="螢幕與省電" style={[s.card, { borderRadius: 20, padding: 18, gap: 14 }]}>
          <View style={[s.row, { gap: 10 }]}>
            <MoonIcon size={24} color={C.accent} />
            <Text accessibilityRole="header" style={{ color: C.text, fontSize: 20, fontWeight: '700' }}>
              閒置時關閉螢幕
            </Text>
          </View>
          <Text style={{ color: C.soft, fontSize: 15, lineHeight: 24 }}>計時畫面沒有在計時、也沒有人操作，超過這個時間就關閉螢幕省電。</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="閒置多久關閉螢幕" style={{ flexDirection: 'row', gap: 6 }}>
            {IDLE_CHOICES.map((m) => {
              const on = m === minutes;
              return (
                <Pressable
                  key={String(m)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={m === null ? '不關閉' : `${m} 分鐘`}
                  onPress={() => setMinutes(m)}
                  style={({ pressed }) => [
                    { flex: 1, minHeight: 56, borderRadius: 12, borderWidth: 1, borderColor: on ? C.accent : C.line, backgroundColor: on ? C.accent : C.raised, alignItems: 'center', justifyContent: 'center' },
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Text style={[NUM, { color: on ? C.onAccent : C.text, fontSize: 16, fontWeight: '700' }]} numberOfLines={1} adjustsFontSizeToFit>
                    {label(m)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[s.row, { justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 14 }]}>
            <Text style={{ color: never ? C.warn : C.soft, fontSize: 15, flex: 1 }}>{never ? '螢幕一直亮著，比較耗電' : '閒置超過這個時間就關閉螢幕'}</Text>
            <Text style={[NUM, { color: never ? C.warn : C.text, fontSize: 22, fontWeight: '700' }]}>{never ? '不關閉' : `${minutes} 分鐘`}</Text>
          </View>
        </View>

        <View accessibilityLabel="這些時候螢幕不會關" style={{ backgroundColor: C.infoBg, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, gap: 8 }}>
          <Text style={{ color: C.infoText, fontSize: 16, fontWeight: '700' }}>這些時候螢幕不會關</Text>
          {['口令進行中、計時中、等成績回傳時', '有人碰螢幕', '連線中的另一支手機或手錶有人操作（兩支一起保持亮著）'].map((t) => (
            <View key={t} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ color: '#C5DFF7', fontSize: 14, lineHeight: 22 }}>•</Text>
              <Text style={{ color: '#C5DFF7', fontSize: 14, lineHeight: 22, flex: 1 }}>{t}</Text>
            </View>
          ))}
        </View>

        <Text style={{ color: C.dim, fontSize: 13, lineHeight: 21 }}>關閉前 30 秒會先倒數提醒。螢幕關閉後按電源鍵喚醒，會回到原本的畫面。</Text>
        <Text style={{ color: C.dim, fontSize: 13, lineHeight: 21 }}>只影響起點、終點、單手機這三個計時畫面，其他畫面和長跑照手機本身的設定。手機系統的螢幕逾時比這裡長的話，以系統的時間為準。</Text>
      </ScrollView>
    </View>
  );
}
