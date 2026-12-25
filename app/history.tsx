import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import { RotateCcw, Trash2 } from 'lucide-react-native';
import { read, write } from '@/src/api';
import { EmptyIllustration } from '@/src/components/Art';
import { LoadError, Pager, useLibraryRequest } from '@/src/components/LibraryControls';
import { SwipeGroup, SwipeRow, useSwipeController } from '@/src/components/SwipeRow';
import { purgeArticle } from '@/src/data/library';
import { articleSelect, resetBatch, type ArticleSummary } from '@/src/data/reading';
import { useApp } from '@/src/store';
import { ArticleCard, Page, confirmAction, report, toast } from '@/src/ui';
import { formatDate, formatDuration } from '@/src/utils';

const modes = ['全部', '在读', '读完'] as const;
type Mode = (typeof modes)[number];
const pageSize = 20;

export default function History() {
  const { colors } = useApp();
  const [mode, setMode] = useState<Mode>('全部');
  const [page, setPage] = useState(1);
  const scroll = useRef<ScrollViewInstance>(null);
  const swipe = useSwipeController();

  const { result: all, error, reload } = useLibraryRequest(
    useCallback(
      () =>
        read((cx) =>
          cx.all<ArticleSummary>(articleSelect + ' WHERE r.article_id IS NOT NULL ORDER BY r.updated_at DESC'),
        ),
      [],
    ),
  );

  const filtered = (all ?? []).filter(
    (a) => mode === '全部' || (mode === '读完' ? !!a.completedAt : !a.completedAt),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const visible = filtered.slice(start, start + pageSize);

  function switchMode(next: Mode) {
    swipe.closeAll();
    setMode(next);
    setPage(1);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  function changePage(next: number) {
    swipe.closeAll();
    setPage(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function removeRecord(article: ArticleSummary) {
    const ok = await confirmAction(
      '删除阅读记录？',
      `移除《${article.title}》的阅读进度与时长记录？文章本身会保留。`,
      '删记录',
    );
    if (!ok) return;
    try {
      await write(async (cx) => {
        await cx.run('DELETE FROM reading_records WHERE article_id=?', article.id);
        await resetBatch(cx);
      });
      toast('已删除阅读记录');
      reload();
    } catch (e) {
      report(e);
    }
  }

  async function deleteArticlePermanently(article: ArticleSummary) {
    const ok = await confirmAction(
      '彻底删除文章？',
      `将同时删除《${article.title}》和它的阅读记录，此操作无法恢复。`,
      '彻底删除',
    );
    if (!ok) return;
    try {
      await write((cx) => purgeArticle(cx, article.id));
      toast('已删除文章及阅读记录');
      reload();
    } catch (e) {
      report(e);
    }
  }

  return (
    <SwipeGroup controller={swipe}>
      <Page title="阅读记录" scrollRef={scroll} onScrollBeginDrag={() => swipe.closeAll()}>
        <View accessibilityRole="tablist" style={[styles.tabs, { borderColor: colors.border }]}>
          {modes.map((tab) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === mode }}
              onPress={() => switchMode(tab)}
              style={[styles.tab, { borderColor: tab === mode ? colors.accent : 'transparent' }]}
            >
              <Text
                style={{
                  color: tab === mode ? colors.accent : colors.muted,
                  fontSize: 15.5,
                  fontWeight: tab === mode ? '700' : '400',
                }}
              >
                {tab}
              </Text>
            </Pressable>
          ))}
        </View>

        {error ? (
          <LoadError error={error} reload={reload} />
        ) : !all ? (
          <ActivityIndicator color={colors.accent} style={{ marginTop: 24 }} />
        ) : !visible.length ? (
          <EmptyIllustration
            pose="study"
            title={`暂无${mode === '全部' ? '' : mode}阅读记录`}
            description="打开任意一篇文章开始阅读，进度和时长都会自动记录在这里。"
            lines={[
              { zh: '读到一半关掉也没关系，下次打开会精准回到同一段。', en: 'Your exact paragraph is always saved locally.' },
              { zh: '去推荐或合集里挑一篇感兴趣的故事吧！', en: 'Pick a story from Recommend or Explore to begin.' },
            ]}
          />
        ) : (
          <>
            {visible.map((article) => (
              <SwipeRow
                key={article.id}
                id={`hist-${article.id}`}
                actions={[
                  {
                    key: 'record',
                    label: '删记录',
                    color: colors.muted,
                    icon: <RotateCcw size={15} color="#ffffff" />,
                    onPress: () => void removeRecord(article),
                  },
                  {
                    key: 'article',
                    label: '删文章',
                    color: colors.danger,
                    icon: <Trash2 size={16} color="#ffffff" />,
                    onPress: () => void deleteArticlePermanently(article),
                  },
                ]}
              >
                <ArticleCard
                  article={article}
                  source={0}
                  extra={`${formatDate(article.lastRead, { time: true })} · ${formatDuration(article.duration)} · 点词 ${article.clicks ?? 0} 次`}
                />
              </SwipeRow>
            ))}
            <Pager page={current} pages={pages} onPage={changePage} />
          </>
        )}
      </Page>
    </SwipeGroup>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 18, borderBottomWidth: 1 },
  tab: { justifyContent: 'center', alignItems: 'center', minWidth: 46, minHeight: 42, borderBottomWidth: 3 },
});
