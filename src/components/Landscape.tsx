import { useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Leaf, Settings, Sparkles } from 'lucide-react-native';
import { router } from 'expo-router';
import type { Stage } from '@/src/data/reading';
import { useApp } from '@/src/store';
import { ART, heroQuotes } from './Art';
import { SpringPressable } from './Motion';

export function Landscape({
  stage,
  top,
  scrollY,
  hasResume = false,
}: {
  stage?: Stage;
  top: number;
  scrollY?: Animated.Value;
  hasResume?: boolean;
}) {
  const { dark, colors: c } = useApp();
  const quotes = useMemo(() => heroQuotes(dark, hasResume), [dark, hasResume]);
  const [quoteIdx, setQuoteIdx] = useState(0);
  const bubbleAnim = useRef(new Animated.Value(1)).current;

  const quote = quotes[quoteIdx % quotes.length];
  const heroSource = dark ? ART.heroNight : ART.heroDay;
  const scrimColor = dark ? '#162127' : '#f2f5ee';

  function cycleQuote() {
    setQuoteIdx((n) => (n + 1) % quotes.length);
    bubbleAnim.setValue(0.92);
    Animated.spring(bubbleAnim, {
      toValue: 1,
      speed: 24,
      bounciness: 11,
      useNativeDriver: true,
    }).start();
  }

  const imageTransform = scrollY
    ? [
        {
          translateY: scrollY.interpolate({
            inputRange: [-100, 0, 200],
            outputRange: [-22, 0, 40],
            extrapolate: 'clamp',
          }),
        },
        {
          scale: scrollY.interpolate({
            inputRange: [-100, 0, 200],
            outputRange: [1.13, 1.02, 1.02],
            extrapolate: 'clamp',
          }),
        },
      ]
    : [{ scale: 1.02 }];

  return (
    <View style={[styles.container, { paddingTop: top + 14 }]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.Image
          source={heroSource}
          resizeMode="cover"
          style={[styles.heroImage, { transform: imageTransform }]}
        />
        <View style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="leftScrim" x1="0%" y1="0%" x2="100%" y2="0%">
                <Stop offset="0" stopColor={scrimColor} stopOpacity={dark ? '0.94' : '0.93'} />
                <Stop offset="0.46" stopColor={scrimColor} stopOpacity={dark ? '0.74' : '0.76'} />
                <Stop offset="0.72" stopColor={scrimColor} stopOpacity="0.14" />
                <Stop offset="1" stopColor={scrimColor} stopOpacity="0" />
              </LinearGradient>
              <LinearGradient id="bottomFade" x1="0%" y1="70%" x2="0%" y2="100%">
                <Stop offset="0" stopColor={c.bg} stopOpacity="0" />
                <Stop offset="1" stopColor={c.bg} stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect width="100" height="100" fill="url(#leftScrim)" />
            <Rect width="100" height="100" fill="url(#bottomFade)" />
          </Svg>
        </View>
      </View>

      <View style={styles.leftColumn} pointerEvents="box-none">
        <View style={styles.brandRow} pointerEvents="none">
          <Leaf color={c.accent} size={23} />
          <Text style={[styles.brandTitle, { color: dark ? '#f4f7f4' : c.accent }]}>拾叶阅读</Text>
        </View>

        {stage && (
          <SpringPressable
            accessibilityRole="button"
            accessibilityLabel={`推荐档位 ${stage.name}，点此调整`}
            onPress={() => router.push('/recommendation-settings')}
            style={[
              styles.stagePill,
              {
                backgroundColor: dark ? '#1e2c33d8' : '#ffffffde',
                borderColor: dark ? '#45606a' : '#d2dfd2',
              },
            ]}
          >
            <Text style={[styles.stageText, { color: c.text }]}>
              {stage.name} · {stage.levels.join(' / ')}
            </Text>
            <Settings color={c.accent} size={14} />
          </SpringPressable>
        )}

        <SpringPressable
          accessibilityRole="button"
          accessibilityLabel="点击语录气泡切换双语问候"
          onPress={cycleQuote}
          scaleTo={0.96}
          style={{ alignSelf: 'flex-start' }}
        >
          <Animated.View
            style={[
              styles.quoteChip,
              {
                backgroundColor: dark ? '#19262dd6' : '#ffffffd4',
                borderColor: dark ? '#364d56' : '#dae4da',
                opacity: bubbleAnim,
                transform: [{ scale: bubbleAnim }],
              },
            ]}
          >
            <View style={styles.quoteTop}>
              <Sparkles size={12} color={c.accent} />
              <Text style={[styles.quoteZh, { color: c.text }]} numberOfLines={2}>
                {quote.zh}
              </Text>
            </View>
            <Text style={[styles.quoteEn, { color: c.muted }]} numberOfLines={1}>
              {quote.en}
            </Text>
          </Animated.View>
        </SpringPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 196,
    paddingHorizontal: 16,
    paddingBottom: 18,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  leftColumn: {
    maxWidth: '64%',
    gap: 8,
    paddingTop: 6,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  brandTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 1,
  },
  stagePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 18,
    borderWidth: 1,
  },
  stageText: {
    fontSize: 13,
    fontWeight: '600',
  },
  quoteChip: {
    alignSelf: 'flex-start',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 13,
    borderWidth: 1,
    gap: 2,
  },
  quoteTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quoteZh: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    flexShrink: 1,
  },
  quoteEn: {
    fontSize: 11,
    lineHeight: 14,
    fontFamily: 'serif',
    fontStyle: 'italic',
  },
});
