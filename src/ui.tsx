import { router } from 'expo-router';
import { ArrowLeft, ChevronRight, X } from 'lucide-react-native';
import { type ReactNode, type Ref } from 'react';
import {
  Alert, Modal, Pressable, ScrollView, StyleSheet, Text, ToastAndroid,
  View, type ScrollViewInstance, type StyleProp, type ViewStyle, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SpringPressable } from './components/Motion';
import { useApp } from './store';
import { levelLabel, type Level } from './utils';
import type { ArticleSummary } from './data/reading';

export const toast = (message: string) => ToastAndroid.show(message, ToastAndroid.LONG);
export function report(error: unknown) {
  toast(error instanceof Error && error.message ? error.message : '操作失败，请重试');
}
export function confirmAction(title: string, message: string, action = '确认') {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: '取消', style: 'cancel', onPress: () => resolve(false) },
        { text: action, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

export function levelColors(level: Level, dark: boolean) {
  if (level === 'A1' || level === 'A2') {
    return dark ? { bg: '#2b4032', fg: '#b5d9a8' } : { bg: '#e6f2e5', fg: '#235f48' };
  }
  if (level === 'B1' || level === 'B2') {
    return dark ? { bg: '#273c46', fg: '#9fd0e6' } : { bg: '#e5f0f5', fg: '#255b72' };
  }
  return dark ? { bg: '#3e3545', fg: '#d6bce8' } : { bg: '#f2ebf6', fg: '#623d7a' };
}

type Frame = { title: string; children: ReactNode; scrollRef?: Ref<ScrollViewInstance> };
export function Page({
  title,
  children,
  right,
  back = true,
  scrollRef,
  onScrollBeginDrag,
}: Frame & { right?: ReactNode; back?: boolean; onScrollBeginDrag?: () => void }) {
  const { colors: c } = useApp();
  const i = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: i.top, paddingLeft: i.left, paddingRight: i.right }}>
      <View style={[styles.bar, { paddingHorizontal: back ? 8 : 16, minHeight: back ? 52 : 64 }]}>
        {back && (
          <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={goBack} style={styles.icon}>
            <ArrowLeft color={c.accent} size={22} />
          </Pressable>
        )}
        <Text numberOfLines={1} style={{ flex: 1, color: c.text, fontWeight: '700', fontSize: back ? 19 : 25 }}>
          {title}
        </Text>
        {right}
      </View>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        onScrollBeginDrag={onScrollBeginDrag}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.body, { paddingBottom: 24 + (back ? i.bottom : 0) }]}
      >
        {children}
      </ScrollView>
    </View>
  );
}
export function Sheet({
  title,
  onClose,
  children,
  footer,
  scrollRef,
}: Frame & { onClose: () => void; footer?: ReactNode }) {
  const { colors: c } = useApp();
  const i = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal transparent visible statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#06160f70' }}>
        <Pressable accessibilityLabel="取消" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View
          style={{
            alignSelf: 'center',
            maxWidth: 700,
            width: '100%',
            maxHeight: Math.max(200, height - i.top - 12),
            backgroundColor: c.card,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            paddingLeft: Math.max(i.left, 16),
            paddingRight: Math.max(i.right, 16),
            paddingBottom: Math.max(12, i.bottom + 8),
          }}
        >
          <View style={[styles.bar, { minHeight: 56 }]}>
            <Text style={{ color: c.text, fontSize: 19, fontWeight: '700', flex: 1 }}>{title}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭" style={styles.icon} onPress={onClose}>
              <X color={c.muted} size={21} />
            </Pressable>
          </View>
          <ScrollView
            ref={scrollRef}
            style={{ flexShrink: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12, paddingBottom: 10 }}
          >
            {children}
          </ScrollView>
          {footer && <View style={{ paddingTop: 8 }}>{footer}</View>}
        </View>
      </View>
    </Modal>
  );
}
export function Button({
  label,
  onPress,
  disabled = false,
  variant = 'primary',
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
}) {
  const { colors: c } = useApp();
  const primary = variant === 'primary';
  return (
    <SpringPressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      scaleTo={0.968}
      onPress={onPress}
      style={[
        styles.button,
        {
          opacity: disabled ? 0.45 : 1,
          backgroundColor: primary ? c.accent : variant === 'secondary' ? c.card : 'transparent',
          borderColor: variant === 'secondary' ? c.border : 'transparent',
        },
      ]}
    >
      <Text
        style={{
          color: primary ? c.onAccent : variant === 'danger' ? c.danger : c.accent,
          fontWeight: '600',
          textAlign: 'center',
          fontSize: 14.5,
        }}
      >
        {label}
      </Text>
    </SpringPressable>
  );
}
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors: c } = useApp();
  return <View style={[styles.card, { backgroundColor: c.card, borderColor: c.border }, style]}>{children}</View>;
}
export function ArticleCard({
  article: a,
  source,
  collection,
  onPress,
  extra,
}: {
  article: ArticleSummary;
  source: number;
  collection?: number;
  onPress?: () => void;
  extra?: string;
}) {
  const { colors: c, dark } = useApp();
  const status = !a.status ? '草稿' : a.completedAt ? '已读完' : a.lastRead ? '阅读中' : '';
  const badge = levelColors(a.cefrLevel, dark);
  function open() {
    if (onPress) return onPress();
    if (!a.status) {
      toast('左滑可重新发布或删除这篇草稿');
      return;
    }
    router.push({ pathname: '/article/[id]', params: { id: a.id, source, ...(collection ? { collection } : {}) } });
  }
  return (
    <SpringPressable
      accessibilityRole="button"
      onPress={open}
      scaleTo={0.985}
      style={[styles.articleCard, { backgroundColor: c.card, borderColor: c.border }]}
    >
      <View style={styles.articleTop}>
        <Text
          style={{
            color: badge.fg,
            backgroundColor: badge.bg,
            fontSize: 11,
            fontWeight: '700',
            paddingHorizontal: 7,
            paddingVertical: 2.5,
            borderRadius: 7,
            overflow: 'hidden',
          }}
        >
          {a.cefrLevel} · {levelLabel(a.cefrLevel)}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12, flex: 1 }} numberOfLines={1}>
          {a.categoryName}
        </Text>
        {!!status && <Text style={{ fontSize: 12, fontWeight: '600', color: c.accent }}>{status}</Text>}
      </View>
      <Text
        numberOfLines={2}
        style={{ fontFamily: 'serif', fontWeight: 'bold', color: c.text, fontSize: 17, lineHeight: 23 }}
      >
        {a.title}
      </Text>
      {!!a.summary && (
        <Text numberOfLines={2} style={{ color: c.muted, fontSize: 13.5, lineHeight: 19 }}>
          {a.summary}
        </Text>
      )}
      <Text style={{ fontSize: 12, color: c.muted }}>
        {extra ?? a.wordCount + ' 词 · 约 ' + a.estimatedReadMin + ' 分钟'}
      </Text>
    </SpringPressable>
  );
}
export function Row({
  label,
  detail,
  onPress,
  icon,
}: {
  label: string;
  detail?: string;
  onPress: () => void;
  icon?: ReactNode;
}) {
  const { colors: c } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.bar, { gap: 10, minHeight: 48, opacity: pressed ? 0.55 : 1 }]}
    >
      {icon}
      <Text style={{ fontSize: 15, flex: 1, color: c.text }}>{label}</Text>
      {!!detail && <Text style={{ fontSize: 13.5, color: c.muted }}>{detail}</Text>}
      <ChevronRight color={c.muted} size={16} />
    </Pressable>
  );
}
export function Hint({ children }: { children: ReactNode }) {
  const { colors } = useApp();
  return <Text style={{ color: colors.muted, fontSize: 13.5, lineHeight: 20 }}>{children}</Text>;
}
export function Heading({ children }: { children: ReactNode }) {
  const { colors } = useApp();
  return <Text style={{ color: colors.text, fontSize: 17.5, lineHeight: 24, fontWeight: '700' }}>{children}</Text>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center' },
  body: { width: '100%', alignSelf: 'center', maxWidth: 780, paddingHorizontal: 15, paddingTop: 6, gap: 10 },
  icon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 15, borderWidth: 1, padding: 14, gap: 10 },
  articleCard: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 11, gap: 5 },
  articleTop: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  button: {
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
