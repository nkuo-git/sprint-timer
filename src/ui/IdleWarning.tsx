import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Btn, C, NUM } from './kit';

/** 月亮圖示：螢幕要休息了（設計稿 44、45、46 共用） */
export function MoonIcon({ size = 24, color = C.warn }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no">
      <Path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </Svg>
  );
}

/**
 * 設計稿「45 快關螢幕前先倒數提醒」：蓋在計時畫面上，碰畫面任何地方就取消。
 * 底下的按鈕不會被這一下按到（整個畫面被這層接住）。
 */
export function IdleWarning({ secondsLeft, onContinue }: { secondsLeft: number; onContinue(): void }) {
  return (
    <Pressable accessibilityRole="alert" accessibilityLabel={`${secondsLeft} 秒後關閉螢幕，點一下繼續使用`} onPress={onContinue} style={styles.scrim}>
      <View style={styles.card}>
        <MoonIcon size={36} />
        <Text style={{ color: C.soft, fontSize: 15, lineHeight: 23, textAlign: 'center' }}>沒有在計時，也沒有人操作</Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={[NUM, { color: C.warn, fontSize: 88, fontWeight: '700', lineHeight: 96 }]}>{secondsLeft}</Text>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: '700' }}>秒後關閉螢幕</Text>
        </View>
        <Btn title="繼續使用" onPress={onContinue} style={{ alignSelf: 'stretch', minHeight: 64, borderRadius: 18, marginTop: 6 }} textStyle={{ fontSize: 20, fontWeight: '900' }} />
        <Text style={{ color: C.dim, fontSize: 13, lineHeight: 20, textAlign: 'center' }}>點畫面任何地方也可以。多久關閉可以到首頁的「設定」調整。</Text>
      </View>
    </Pressable>
  );
}

/** 設計稿「46」：連線中的另一支裝置沒有回應（多半是它的螢幕關了）。取代原本顯示連線狀態的那一列 */
export function PeerQuietBanner({ title, text }: { title: string; text: string }) {
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: '#3A2A0C', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ marginTop: 2 }}>
        <MoonIcon size={22} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: C.warn, fontSize: 16, fontWeight: '700' }}>{title}</Text>
        <Text style={{ color: '#FFE2A6', fontSize: 13, lineHeight: 20 }}>{text}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(8,10,14,0.82)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, zIndex: 100, elevation: 100 },
  card: { alignSelf: 'stretch', backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 24, paddingTop: 24, paddingHorizontal: 22, paddingBottom: 20, alignItems: 'center', gap: 12 },
});
