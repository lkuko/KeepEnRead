import { useCallback } from 'react';
import { AppState, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Volume2 } from 'lucide-react-native';
import { speechSummary } from '@/src/data/speechConfig';
import { speakWord, stopSpeaking } from '@/src/speech';
import { FONT_SIZES, READER_BACKGROUNDS, saveSettings, useApp, type Settings } from '@/src/store';
import { Card, Hint, Page, Row, report } from '@/src/ui';

const themes: { value: Settings['themeMode']; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'light', label: '日间' },
  { value: 'dark', label: '夜间' },
];

const sizeLabels: Record<number, string> = {
  15: '小',
  16: '中',
  18: '大',
  20: '特大',
};

export default function ReadingSettings() {
  const { settings, colors } = useApp();

  useFocusEffect(
    useCallback(() => {
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') stopSpeaking();
      });
      return () => {
        subscription.remove();
        stopSpeaking();
      };
    }, []),
  );

  function update(patch: Partial<Settings>) {
    saveSettings(patch).catch(report);
  }

  const preset = READER_BACKGROUNDS.find((item) => item.key === settings.readerBg);
  const previewBg = preset?.color ?? colors.bg;
  const previewText = preset?.text ?? colors.text;

  return (
    <Page title="阅读设置">
      <Card style={styles.stack}>
        <Text style={[styles.label, { color: colors.text }]}>主题</Text>
        <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel="主题">
          {themes.map((theme) => {
            const active = settings.themeMode === theme.value;
            return (
              <Pressable
                key={theme.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => update({ themeMode: theme.value })}
                style={({ pressed }) => [
                  styles.segment,
                  {
                    backgroundColor: active ? colors.accent : colors.bg,
                    borderColor: active ? colors.accent : colors.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={{ color: active ? colors.onAccent : colors.text, fontWeight: '600', fontSize: 15 }}>
                  {theme.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.label, { color: colors.text, marginTop: 4 }]}>字号</Text>
        <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel="字号">
          {FONT_SIZES.map((size) => {
            const active = settings.fontSize === size;
            return (
              <Pressable
                key={size}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => update({ fontSize: size })}
                style={({ pressed }) => [
                  styles.segment,
                  {
                    backgroundColor: active ? colors.accent : colors.bg,
                    borderColor: active ? colors.accent : colors.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={{ color: active ? colors.onAccent : colors.text, fontWeight: '600', fontSize: 15 }}>
                  {sizeLabels[size] ?? String(size)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.label, { color: colors.text, marginTop: 4 }]}>页面配色</Text>
        <View style={styles.swatches} accessibilityRole="radiogroup" accessibilityLabel="页面配色">
          {READER_BACKGROUNDS.map((item) => {
            const active = settings.readerBg === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => update({ readerBg: item.key })}
                style={({ pressed }) => [
                  styles.swatch,
                  {
                    backgroundColor: active ? colors.tint : colors.bg,
                    borderColor: active ? colors.accent : colors.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: item.color ?? colors.bg, borderColor: colors.border },
                  ]}
                />
                <Text
                  style={{
                    color: active ? colors.accent : colors.text,
                    fontWeight: active ? '600' : '400',
                    fontSize: 14,
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Card style={styles.stack}>
        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text, flex: 1 }]}>点词自动发音</Text>
          <Switch
            value={settings.autoPronounce}
            onValueChange={(autoPronounce) => update({ autoPronounce })}
            accessibilityLabel="点词自动发音"
            trackColor={{ true: colors.accent, false: colors.border }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="试听英语发音"
            onPress={() => speakWord('Reading slowly makes the meaning clearer.')}
            style={({ pressed }) => [
              styles.testButton,
              { borderColor: colors.border, backgroundColor: colors.bg, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Volume2 size={16} color={colors.accent} />
            <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 14 }}>试听</Text>
          </Pressable>
        </View>
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
          <Row
            label="语音设置"
            detail={speechSummary(settings.speechEngine, settings.speechVoice)}
            onPress={() => router.push('/speech-settings')}
          />
        </View>
        <Hint>可在「语音设置」切换本机离线语音、DeepSeek 语音或 OpenAI 兼容语音。自动主题在 23 点至次日 7 点切至夜间。</Hint>
      </Card>

      <View style={[styles.preview, { backgroundColor: previewBg, borderColor: colors.border }]}>
        <Text
          style={{
            fontFamily: 'serif',
            fontSize: settings.fontSize,
            lineHeight: Math.round(settings.fontSize * 1.86),
            color: previewText,
          }}
        >
          Reading slowly is not a waste of time. When you pause on a sentence and let its rhythm settle, the
          meaning often becomes clearer than it was on the first pass.
        </Text>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  label: { fontSize: 16, fontWeight: '600' },
  segments: { flexDirection: 'row', gap: 8 },
  segment: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  swatch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 44,
  },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  testButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 42,
  },
  preview: { borderRadius: 18, borderWidth: 1, padding: 18 },
});
