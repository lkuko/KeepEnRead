import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Search, Trash2, Volume2 } from 'lucide-react-native';
import { read, write } from '@/src/api';
import { EmptyIllustration } from '@/src/components/Art';
import { SwipeGroup, SwipeRow, useSwipeController } from '@/src/components/SwipeRow';
import { useApp } from '@/src/store';
import { Page, Button, Card, confirmAction, toast } from '@/src/ui';
import type { WordEntry } from '@/src/cache';
import { formatDate } from '@/src/utils';
import { speakWord, stopSpeaking } from '@/src/speech';

const pageSize = 24;

export default function Wordbook() {
  const { colors, generation } = useApp();
  const [keyword, setKeyword] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ total: number; entries: WordEntry[] }>();
  const [failure, setFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const swipe = useSwipeController();

  useFocusEffect(
    useCallback(() => {
      swipe.closeAll();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') stopSpeaking();
      });
      return () => {
        subscription.remove();
        stopSpeaking();
      };
    }, [swipe]),
  );

  useEffect(() => {
    let active = true;
    const term = keyword.trim();
    const filter = term ? " WHERE instr(lower(word || ' ' || sentence || ' ' || reply),lower(?))>0" : '';
    const params = term ? [term] : [];
    const timer = setTimeout(
      () => {
        void read(async (cx) => {
          const count = await cx.get<{ n: number }>('SELECT COUNT(*) AS n FROM word_entries' + filter, ...params);
          const entries = await cx.all<WordEntry>(
            'SELECT * FROM word_entries' + filter + ' ORDER BY updated_at DESC,id DESC LIMIT ?',
            ...params,
            limit,
          );
          return { total: count?.n ?? 0, entries };
        })
          .then((data) => {
            if (active) {
              setResult(data);
              setFailure(false);
            }
          })
          .catch(() => {
            if (active) setFailure(true);
          });
      },
      term ? 150 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [keyword, limit, revision, generation]);

  async function remove(row?: WordEntry) {
    if (busy) return;
    setBusy(true);
    try {
      if (
        !(await confirmAction(
          row ? '移除词义' : '清空单词本',
          row
            ? `移除「${row.word}」在此句中的释义？`
            : '所有词义和原句都会被删除，包括搜索结果以外的词条。此操作无法撤销。',
          row ? '移除' : '清空',
        ))
      )
        return;
      stopSpeaking();
      await write((cx) =>
        row ? cx.run('DELETE FROM word_entries WHERE id=?', row.id) : cx.run('DELETE FROM word_entries'),
      );
      if (!row) {
        setKeyword('');
        setLimit(pageSize);
      }
      refresh((x) => x + 1);
    } catch {
      toast('删除未完成，请重试。');
    } finally {
      setBusy(false);
    }
  }

  const showSearch = !!result?.total || !!keyword;
  return (
    <SwipeGroup controller={swipe}>
      <Page
        title="单词本"
        onScrollBeginDrag={() => swipe.closeAll()}
        right={
          showSearch && (
            <Pressable accessibilityRole="button" hitSlop={10} disabled={busy} onPress={() => void remove()}>
              <Text style={{ color: colors.danger, fontSize: 14.5 }}>清空</Text>
            </Pressable>
          )
        }
      >
        {showSearch && (
          <View style={[styles.search, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <Search size={18} color={colors.muted} />
            <TextInput
              accessibilityLabel="搜索单词本"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              value={keyword}
              placeholder="搜索单词、原句或释义"
              placeholderTextColor={colors.muted}
              style={{ flex: 1, color: colors.text, fontSize: 15, paddingVertical: 9 }}
              onChangeText={(value) => {
                setKeyword(value);
                setLimit(pageSize);
              }}
            />
          </View>
        )}
        {failure ? (
          <Card>
            <Text style={{ color: colors.danger }}>暂时无法读取单词本。</Text>
            <Button label="重新读取" variant="quiet" onPress={() => refresh((x) => x + 1)} />
          </Card>
        ) : !result ? (
          <Text style={{ color: colors.muted }}>正在打开单词本…</Text>
        ) : result.total === 0 ? (
          <EmptyIllustration
            pose="study"
            title={keyword ? '没有找到相关词义' : '单词本还是空的'}
            description={
              keyword
                ? '换个关键词，或清空搜索框查看所有词义。'
                : '阅读时点词，查到的释义和原句会保存在这里。'
            }
            lines={[
              { zh: '同一个词在不同句子里，我会帮你分别记住它的意思哦。', en: 'Each word keeps its own sentence context.' },
              { zh: '遇到不熟的词别客气，轻轻点一下就行！', en: 'Tap unfamiliar words while reading to collect them here.' },
            ]}
          />
        ) : (
          <>
            <Text style={{ color: colors.muted, fontSize: 13 }}>共 {result.total} 条词义（左滑可快捷操作）</Text>
            {result.entries.map((row) => (
              <SwipeRow
                key={row.id}
                id={`word-${row.id}`}
                disabled={busy}
                actions={[
                  {
                    key: 'speak',
                    label: '朗读',
                    color: colors.accent,
                    textColor: colors.onAccent,
                    icon: <Volume2 size={16} color={colors.onAccent} />,
                    onPress: () => void speakWord(row.word),
                  },
                  {
                    key: 'remove',
                    label: '移除',
                    color: colors.danger,
                    icon: <Trash2 size={16} color="#ffffff" />,
                    onPress: () => void remove(row),
                  },
                ]}
              >
                <Card style={styles.card}>
                  <View style={styles.row}>
                    <Text selectable style={[styles.word, { color: colors.text }]}>
                      {row.word}
                    </Text>
                    <Pressable
                      style={styles.icon}
                      accessibilityRole="button"
                      accessibilityLabel={`朗读 ${row.word}`}
                      onPress={() => void speakWord(row.word)}
                    >
                      <Volume2 size={19} color={colors.accent} />
                    </Pressable>
                    <Text style={{ marginLeft: 'auto', fontSize: 11.5, color: colors.muted }}>
                      {formatDate(row.updated_at)}
                    </Text>
                  </View>
                  <Text selectable style={[styles.meaning, { color: colors.text }]}>
                    {row.reply}
                  </Text>
                  <Text selectable style={[styles.sentence, { color: colors.muted }]}>
                    {row.sentence}
                  </Text>
                </Card>
              </SwipeRow>
            ))}
            {result.total > result.entries.length && (
              <Button
                label="加载更多词义"
                variant="secondary"
                onPress={() => setLimit((n) => n + pageSize)}
              />
            )}
          </>
        )}
      </Page>
    </SwipeGroup>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    minHeight: 44,
    borderRadius: 13,
    paddingHorizontal: 12,
  },
  card: { gap: 6, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  icon: { height: 34, width: 34, alignItems: 'center', justifyContent: 'center' },
  word: { fontSize: 20, fontWeight: '700', fontFamily: 'serif', flexShrink: 1 },
  meaning: { fontSize: 14.5, lineHeight: 21 },
  sentence: { fontFamily: 'serif', fontStyle: 'italic', fontSize: 14.5, lineHeight: 21 },
});
