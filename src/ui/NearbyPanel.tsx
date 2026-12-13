import React from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { NearbyDevice } from '../core/discovery';
import { Btn, C, NUM, s } from './kit';

/**
 * 終點手機還沒連線時，下半部顯示的「附近的起點裝置」。
 * 設計稿 35（搜尋中）、36（清單／連線中／手動輸入 IP）。
 */
export function NearbyPanel({
  devices,
  connectingKey,
  error,
  manual,
  host,
  onPick,
  onManual,
  onHost,
  onConnectHost,
}: {
  devices: NearbyDevice[];
  /** 正在連線的那一台（NearbyDevice.key），沒有就是 null */
  connectingKey: string | null;
  error?: string | null;
  /** true = 手動輸入 IP */
  manual: boolean;
  host: string;
  onPick(d: NearbyDevice): void;
  onManual(manual: boolean): void;
  onHost(v: string): void;
  onConnectHost(): void;
}) {
  if (manual) {
    return (
      <View style={{ gap: 12 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: '700' }}>手動輸入 IP</Text>
          <Text style={{ color: C.dim, fontSize: 14, lineHeight: 22 }}>IP 顯示在起點裝置的畫面上。</Text>
        </View>
        <View style={[s.row, { gap: 10 }]}>
          <TextInput
            style={[s.input, NUM, { flex: 1, textAlign: 'left', minHeight: 56, fontSize: 18, borderRadius: 16, paddingHorizontal: 16 }]}
            value={host}
            onChangeText={onHost}
            placeholder="起點裝置 IP"
            placeholderTextColor={C.faint}
            keyboardType="numbers-and-punctuation"
            accessibilityLabel="起點裝置 IP"
          />
          <Btn title={connectingKey ? '連線中…' : '連線'} onPress={onConnectHost} disabled={!!connectingKey} style={{ paddingHorizontal: 24 }} textStyle={{ fontSize: 18, fontWeight: '900' }} />
        </View>
        {error ? <Text style={{ color: C.badText, fontSize: 14, lineHeight: 22 }}>{error}</Text> : null}
        <LinkBtn title="回到自動搜尋" onPress={() => onManual(false)} />
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      {devices.length === 0 ? (
        <>
          <View style={[s.row, { gap: 10 }]}>
            <ActivityIndicator color={C.infoText} />
            <Text style={{ color: C.text, fontSize: 20, fontWeight: '700', flex: 1 }}>正在找附近的起點裝置…</Text>
          </View>
          <View style={{ backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, gap: 10 }}>
            <Text style={{ color: C.soft, fontSize: 14, fontWeight: '700' }}>一直找不到的話，檢查這兩件事</Text>
            <Check n={1} text="起點那一台已經打開 App，停在「起跑手機」畫面（手錶是「起點機」）。" />
            <Check n={2} text="兩台連同一個 Wi-Fi，或其中一台連上另一台開的熱點。" />
          </View>
        </>
      ) : (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ gap: 2, flex: 1 }}>
              <Text style={{ color: C.text, fontSize: 20, fontWeight: '700' }}>選擇起點裝置</Text>
              <Text style={{ color: C.dim, fontSize: 14 }}>點一下就會連線並同步時鐘</Text>
            </View>
            <View style={[s.row, { gap: 6, paddingBottom: 2 }]}>
              <ActivityIndicator size="small" color={C.dim} style={{ transform: [{ scale: 0.7 }] }} />
              <Text style={{ color: C.dim, fontSize: 13 }}>持續搜尋中</Text>
            </View>
          </View>
          {devices.map((d) => {
            const connecting = connectingKey === d.key;
            const dimmed = connectingKey !== null && !connecting;
            return (
              <Pressable
                key={d.key}
                accessibilityRole="button"
                accessibilityLabel={`連線到${d.device === 'watch' ? '手錶起點機' : '起跑手機'} ${d.name}`}
                disabled={connectingKey !== null}
                onPress={() => onPick(d)}
                style={({ pressed }) => ({
                  minHeight: 72,
                  borderWidth: 1,
                  borderColor: connecting ? C.info : C.line,
                  borderRadius: 16,
                  backgroundColor: C.card,
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  opacity: dimmed ? 0.45 : pressed ? 0.75 : 1,
                })}
              >
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: C.infoBg, alignItems: 'center', justifyContent: 'center' }}>
                  <DeviceIcon device={d.device} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={1} style={{ color: C.text, fontSize: 17, fontWeight: '700' }}>
                    {d.name}
                  </Text>
                  <Text numberOfLines={1} style={[NUM, { color: C.dim, fontSize: 13 }]}>
                    {d.device === 'watch' ? '手錶起點機' : '起跑手機'} · {d.address}
                  </Text>
                </View>
                {connecting ? (
                  <View style={[s.row, { gap: 6 }]}>
                    <ActivityIndicator size="small" color={C.infoText} />
                    <Text style={{ color: C.infoText, fontSize: 15, fontWeight: '700' }}>連線中…</Text>
                  </View>
                ) : (
                  <View style={{ minHeight: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: C.onAccent, fontSize: 16, fontWeight: '900' }}>連線</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      )}
      {error ? <Text style={{ color: C.badText, fontSize: 14, lineHeight: 22 }}>{error}</Text> : null}
      <LinkBtn title="找不到？手動輸入 IP" onPress={() => onManual(true)} />
    </View>
  );
}

function Check({ n, text }: { n: number; text: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <Text style={[NUM, { color: C.infoText, fontSize: 14, fontWeight: '700', width: 14, lineHeight: 22 }]}>{n}</Text>
      <Text style={{ color: C.dim, fontSize: 14, lineHeight: 22, flex: 1 }}>{text}</Text>
    </View>
  );
}

function LinkBtn({ title, onPress }: { title: string; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ color: C.soft, fontSize: 15, textDecorationLine: 'underline' }}>{title}</Text>
    </Pressable>
  );
}

function DeviceIcon({ device }: { device: 'phone' | 'watch' }) {
  const p = { fill: 'none', stroke: C.infoText, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return device === 'watch' ? (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={6} {...p} />
      <Path d="M9 6.8l.6-4h4.8l.6 4" {...p} />
      <Path d="M9 17.2l.6 4h4.8l.6-4" {...p} />
      <Path d="M12 9.5V12l1.5 1" {...p} />
    </Svg>
  ) : (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      <Rect x={7} y={2.5} width={10} height={19} rx={2.5} {...p} />
      <Path d="M11 18h2" {...p} />
    </Svg>
  );
}
