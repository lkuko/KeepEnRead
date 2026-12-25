import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { Award, BookOpen, ChevronRight, Clock, Compass, Folder, Languages, Leaf, Volume2 } from 'lucide-react-native';
import { write } from '@/src/api';
import { CompanionCard, type QuoteLine } from '@/src/components/Art';
import { BackupSheet } from '@/src/components/BackupSheet';
import { LoadError } from '@/src/components/LibraryControls';
import { currentStats, stages } from '@/src/data/reading';
import { speechSummary } from '@/src/data/speechConfig';
import { useApp } from '@/src/store';
import { Card, Page, Row, levelColors } from '@/src/ui';
import { formatDuration } from '@/src/utils';

type Profile = Awaited<ReturnType<typeof currentStats>>;

export default function Me() {
  const { settings, colors, dark, generation } = useApp();
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState('');
  const [backups, setBackups] = useState(false);
  const [tick, setTick] = useState(0);

  const companionLines = useMemo<QuoteLine[]>(() => {
    if (!profile) return [{ zh: '欢迎来到拾叶书屋！', en: 'Welcome to Leafpick.' }];
    const list: QuoteLine[] = [];
    if (profile.readCount > 0) {
      list.push({
        zh: `已经读完 ${profile.readCount} 篇、累计 ${profile.totalWordsRead.toLocaleString()} 词啦，继续保持！`,
        en: `${profile.readCount} stories and ${profile.totalWordsRead.toLocaleString()} words read so far!`,
      });
    } else {
      list.push({
        zh: '从今天第一篇短文开始吧，我在这里帮你记下每一步足迹。',
        en: 'Every long journey begins with one short story.',
      });
    }
    if (!profile.isTested) {
      list.push({
        zh: '还没测过参考等级呢，有空来「参考定级」试试看？',
        en: 'Try the placement check whenever you feel ready.',
      });
    } else {
      list.push({
        zh: `当前参考等级 ${profile.level}（${profile.currentScore.toFixed(2)} 分），稳步前进中！`,
        en: `Level ${profile.level} (${profile.currentScore.toFixed(2)})—steady progress!`,
      });
    }
    if (profile.wordCount > 0) {
      list.push({
        zh: `单词本已经收集了 ${profile.wordCount} 条语境释义，偶尔翻看很有用哦。`,
        en: `${profile.wordCount} saved notes in your wordbook.`,
      });
    }
    return list;
  }, [profile]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      async function refresh() {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        try {
          const data = await write((cx) => currentStats(cx));
          if (!active) return;
          setProfile(data);
          setError('');
          if (data.dueAt) {
            timer = setTimeout(() => {
              if (active) void refresh();
            }, Math.max(0, data.dueAt - Date.now()) + 50);
          }
        } catch (e) {
          if (active) setError(e instanceof Error ? e.message : '暂时无法读取学习统计。');
        }
      }
      void refresh();
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      return () => {
        active = false;
        if (timer) clearTimeout(timer);
        sub.remove();
      };
    }, [generation, tick]),
  );

  const stageName = stages.find((s) => s.value === profile?.targetOffset)?.name ?? '';
  const version = Constants.expoConfig?.version ?? '3.0.0';
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border };
  const badgeStyle = profile?.isTested
    ? levelColors(profile.level, dark)
    : { bg: colors.tint, fg: colors.accent };

  return (
    <Page title="我的" back={false}>
      {error && !profile ? (
        <LoadError error={error} reload={() => setTick((n) => n + 1)} />
      ) : !profile ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: 24 }} />
      ) : (
        <>
          <CompanionCard
            pose={profile.readCount > 0 ? 'cheer' : 'greet'}
            title="拾叶伴读"
            lines={companionLines}
            size={66}
          />
          <Card style={styles.statsCard}>
            <View style={styles.statsHead}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>阅读足迹</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/assessment')}
                style={({ pressed }) => [
                  styles.levelPill,
                  { backgroundColor: badgeStyle.bg, opacity: pressed ? 0.72 : 1 },
                ]}
              >
                <Text style={[styles.levelText, { color: badgeStyle.fg }]}>
                  {profile.isTested ? profile.level : '未定级'} · 能力分 {profile.currentScore.toFixed(2)}
                </Text>
                <ChevronRight color={badgeStyle.fg} size={15} />
              </Pressable>
            </View>
            <View style={styles.grid}>
              <View style={styles.metric}>
                <Text style={[styles.metricValue, { color: colors.text }]}>{profile.readCount}</Text>
                <Text style={[styles.metricLabel, { color: colors.muted }]}>读完篇数</Text>
              </View>
              <View style={styles.metric}>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {profile.totalWordsRead.toLocaleString()}
                </Text>
                <Text style={[styles.metricLabel, { color: colors.muted }]}>累计词数</Text>
              </View>
              <View style={styles.metric}>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {formatDuration(profile.duration)}
                </Text>
                <Text style={[styles.metricLabel, { color: colors.muted }]}>阅读时长</Text>
              </View>
              <View style={styles.metric}>
                <Text style={[styles.metricValue, { color: colors.text }]}>{profile.clicks}</Text>
                <Text style={[styles.metricLabel, { color: colors.muted }]}>点词次数</Text>
              </View>
            </View>
          </Card>

          <Card style={styles.menuCard}>
            <Row
              label="阅读记录"
              icon={<Clock color={colors.accent} size={20} />}
              onPress={() => router.push('/history')}
            />
            <View style={divider}>
              <Row
                label="单词本"
                detail={`${profile.wordCount} 条`}
                icon={<BookOpen color={colors.accent} size={20} />}
                onPress={() => router.push('/wordbook')}
              />
            </View>
            <View style={divider}>
              <Row
                label="参考定级"
                icon={<Award color={colors.accent} size={20} />}
                onPress={() => router.push('/assessment')}
              />
            </View>
          </Card>

          <Card style={styles.menuCard}>
            <Row
              label="推荐设置"
              detail={stageName}
              icon={<Compass color={colors.accent} size={20} />}
              onPress={() => router.push('/recommendation-settings')}
            />
            <View style={divider}>
              <Row
                label="阅读设置"
                icon={<Leaf color={colors.accent} size={20} />}
                onPress={() => router.push('/reading-settings')}
              />
            </View>
            <View style={divider}>
              <Row
                label="语音设置"
                detail={speechSummary(settings.speechEngine, settings.speechVoice)}
                icon={<Volume2 color={colors.accent} size={20} />}
                onPress={() => router.push('/speech-settings')}
              />
            </View>
            <View style={divider}>
              <Row
                label="翻译设置"
                icon={<Languages color={colors.accent} size={20} />}
                onPress={() => router.push('/translation-settings')}
              />
            </View>
            <View style={divider}>
              <Row
                label="备份与恢复"
                icon={<Folder color={colors.accent} size={20} />}
                onPress={() => setBackups(true)}
              />
            </View>
          </Card>

          <Text style={[styles.version, { color: colors.muted }]}>拾叶阅读 · {version}</Text>
        </>
      )}
      {backups && <BackupSheet onClose={() => setBackups(false)} />}
    </Page>
  );
}

const styles = StyleSheet.create({
  statsCard: { gap: 16 },
  statsHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  levelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
  },
  levelText: { fontSize: 13, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  metric: { width: '50%', gap: 3 },
  metricValue: { fontSize: 21, fontWeight: '700' },
  metricLabel: { fontSize: 13 },
  menuCard: { paddingVertical: 4, gap: 0 },
  version: { textAlign: 'center', fontSize: 13, paddingVertical: 8 },
});
