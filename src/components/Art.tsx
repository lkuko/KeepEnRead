import { useRef, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { Sparkles } from 'lucide-react-native';
import { useApp } from '@/src/store';
import { BounceAvatar, FadeSlideIn } from './Motion';

export type QuoteLine = { zh: string; en: string };
export type MascotPose = 'greet' | 'cheer' | 'study';

export const ART = {
  heroDay: require('@/assets/art/hero-day.jpg') as ImageSourcePropType,
  heroNight: require('@/assets/art/hero-night.jpg') as ImageSourcePropType,
  covers: {
    lighthouse: require('@/assets/art/cover-lighthouse.jpg') as ImageSourcePropType,
    daily: require('@/assets/art/cover-daily.jpg') as ImageSourcePropType,
    science: require('@/assets/art/cover-science.jpg') as ImageSourcePropType,
    culture: require('@/assets/art/cover-culture.jpg') as ImageSourcePropType,
  },
  mascot: {
    greet: require('@/assets/art/mascot-greet.jpg') as ImageSourcePropType,
    cheer: require('@/assets/art/mascot-cheer.jpg') as ImageSourcePropType,
    study: require('@/assets/art/mascot-study.jpg') as ImageSourcePropType,
  },
};

const coverList: ImageSourcePropType[] = [
  ART.covers.lighthouse,
  ART.covers.daily,
  ART.covers.science,
  ART.covers.culture,
];

export function collectionCover(
  title: string,
  id: number,
  customCover?: string | null,
): ImageSourcePropType {
  if (customCover?.trim()) return { uri: customCover.trim() };
  if (/灯塔|lighthouse/i.test(title)) return ART.covers.lighthouse;
  if (/日常|生活|daily/i.test(title)) return ART.covers.daily;
  if (/科学|技术|科技|science/i.test(title)) return ART.covers.science;
  if (/文化|世界|漫步|culture/i.test(title)) return ART.covers.culture;
  return coverList[Math.abs(id - 1) % coverList.length];
}

export function heroQuotes(dark: boolean, hasResume: boolean): QuoteLine[] {
  const hour = new Date().getHours();
  const lines: QuoteLine[] = [];
  if (hasResume) {
    lines.push({
      zh: '上次还没读完的那一篇，我帮你夹好书签啦。',
      en: 'Your bookmark is waiting right where you left off.',
    });
  }
  if (dark || hour >= 20 || hour < 6) {
    lines.push(
      { zh: '夜深了，台灯下读几段安静的英文吧。', en: 'A quiet page under warm lamp light.' },
      { zh: '睡前翻两页，让语感慢慢沉淀下来。', en: 'Let one gentle story end the day.' },
      { zh: '今晚的星光很安静，不赶进度也没关系。', en: 'Read slowly; there is no rush tonight.' },
    );
  } else if (hour < 12) {
    lines.push(
      { zh: '早安！趁窗边光线正好，来拾一片新叶吧。', en: 'Morning light and a fresh page await.' },
      { zh: '哪怕只读五分钟，也是今天很棒的开始。', en: 'Five quiet minutes can brighten the morning.' },
      { zh: '遇到生词轻轻点一下，我们一起弄懂它。', en: 'Tap any new word—we will figure it out together.' },
    );
  } else {
    lines.push(
      { zh: '午后的图书馆很舒服，挑一篇感兴趣的故事吧。', en: 'Pick a story that catches your curiosity.' },
      { zh: '不必一口气记住所有词，多见几次就熟了。', en: 'Words become friends each time you meet them.' },
      { zh: '慢慢读，把节奏交给句子本身就好。', en: 'Let the rhythm of each sentence carry you.' },
    );
  }
  return lines;
}

export function CompanionCard({
  pose = 'greet',
  title,
  lines,
  size = 56,
  compact = false,
}: {
  pose?: MascotPose;
  title?: string;
  lines: readonly QuoteLine[];
  size?: number;
  compact?: boolean;
}) {
  const { colors } = useApp();
  const [index, setIndex] = useState(0);
  const pop = useRef(new Animated.Value(1)).current;
  const line = lines[index % lines.length];

  function nextLine() {
    if (lines.length > 1) {
      setIndex((n) => (n + 1) % lines.length);
    }
    pop.setValue(0.92);
    Animated.spring(pop, {
      toValue: 1,
      speed: 22,
      bounciness: 10,
      useNativeDriver: true,
    }).start();
  }

  return (
    <View
      style={[
        styles.companion,
        {
          backgroundColor: colors.tint,
          borderColor: colors.border,
          padding: compact ? 10 : 12,
        },
      ]}
    >
      <BounceAvatar
        source={ART.mascot[pose]}
        size={size}
        borderColor={colors.card}
        label="点击伴读少女切换鼓励语录"
        onPress={nextLine}
      />
      <Animated.View style={[styles.bubble, { opacity: pop, transform: [{ scale: pop }] }]}>
        {!!title && (
          <View style={styles.titleRow}>
            <Sparkles size={13} color={colors.accent} />
            <Text style={[styles.companionTitle, { color: colors.accent }]}>{title}</Text>
          </View>
        )}
        <Text style={[styles.zh, { color: colors.text }]}>{line.zh}</Text>
        <Text style={[styles.en, { color: colors.muted }]}>{line.en}</Text>
      </Animated.View>
    </View>
  );
}

export function EmptyIllustration({
  pose = 'study',
  title,
  description,
  lines,
  children,
}: {
  pose?: MascotPose;
  title: string;
  description?: string;
  lines?: readonly QuoteLine[];
  children?: ReactNode;
}) {
  const { colors } = useApp();
  const [index, setIndex] = useState(0);
  const pop = useRef(new Animated.Value(1)).current;
  const quotes = lines?.length
    ? lines
    : [
        { zh: '点点我，随时陪你翻开新的一页～', en: 'Tap me anytime—ready for a new chapter!' },
        { zh: '每一片拾起的叶子，都会变成你的语感。', en: 'Every small page adds up quietly.' },
      ];
  const active = quotes[index % quotes.length];

  function interact() {
    setIndex((n) => (n + 1) % quotes.length);
    pop.setValue(0.9);
    Animated.spring(pop, {
      toValue: 1,
      speed: 22,
      bounciness: 10,
      useNativeDriver: true,
    }).start();
  }

  return (
    <FadeSlideIn style={styles.emptyWrap}>
      <View style={[styles.halo, { backgroundColor: colors.tint, borderColor: colors.border }]}>
        <BounceAvatar
          source={ART.mascot[pose]}
          size={112}
          borderColor={colors.card}
          label="与伴读少女互动"
          onPress={interact}
        />
      </View>
      <Text style={[styles.emptyTitle, { color: colors.text }]}>{title}</Text>
      {!!description && (
        <Text style={[styles.emptyDesc, { color: colors.muted }]}>{description}</Text>
      )}
      <Animated.View
        style={[
          styles.emptyQuote,
          { backgroundColor: colors.tint, transform: [{ scale: pop }] },
        ]}
      >
        <Text style={[styles.emptyZh, { color: colors.accent }]}>{active.zh}</Text>
        <Text style={[styles.emptyEn, { color: colors.muted }]}>{active.en}</Text>
      </Animated.View>
      {!!children && <View style={styles.emptyActions}>{children}</View>}
    </FadeSlideIn>
  );
}

const styles = StyleSheet.create({
  companion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 15,
    borderWidth: 1,
  },
  bubble: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 1 },
  companionTitle: { fontSize: 11.5, fontWeight: '700' },
  zh: { fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  en: { fontSize: 11.5, lineHeight: 16, fontFamily: 'serif', fontStyle: 'italic' },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 14,
    gap: 10,
  },
  halo: {
    padding: 6,
    borderRadius: 38,
    borderWidth: 1,
  },
  emptyTitle: { fontSize: 19, fontWeight: '700', textAlign: 'center' },
  emptyDesc: { fontSize: 14, lineHeight: 22, textAlign: 'center', maxWidth: 320 },
  emptyQuote: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
    alignItems: 'center',
    gap: 2,
    maxWidth: 340,
  },
  emptyZh: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  emptyEn: { fontSize: 12, fontFamily: 'serif', fontStyle: 'italic', textAlign: 'center' },
  emptyActions: { width: '100%', maxWidth: 260, gap: 10, marginTop: 4 },
});
