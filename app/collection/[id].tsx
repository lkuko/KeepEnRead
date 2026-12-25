import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Maximize2, Trash2, X } from 'lucide-react-native';
import { read, write } from '@/src/api';
import { collectionCover, EmptyIllustration } from '@/src/components/Art';
import { LoadError, Pager, useLibraryRequest } from '@/src/components/LibraryControls';
import { CollectionEditor } from '@/src/components/LibraryEditors';
import { LightboxModal, SpringPressable } from '@/src/components/Motion';
import { SwipeGroup, SwipeRow, useSwipeController } from '@/src/components/SwipeRow';
import { collectionDetail, removeArticle } from '@/src/data/library';
import type { ArticleSummary } from '@/src/data/reading';
import { useApp } from '@/src/store';
import { ArticleCard, Button, Card, Page, confirmAction, report, toast } from '@/src/ui';

const size = 12;

export default function Collection() {
  const { colors } = useApp();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [position, setPosition] = useState(1);
  const scroll = useRef<ScrollViewInstance>(null);
  const swipe = useSwipeController();
  const { result, error, reload } = useLibraryRequest(
    useCallback(() => read((cx) => collectionDetail(cx, Number(id))), [id]),
  );
  const published = result?.articles.filter((a) => a.status) ?? [];
  const finished = published.filter((a) => a.completedAt).length;
  const ratio = published.length > 0 ? finished / published.length : 0;
  const pages = Math.max(1, Math.ceil(published.length / size));
  const page = Math.min(position, pages);
  const start = (page - 1) * size;
  const cover = result ? collectionCover(result.title, result.id, result.cover) : null;

  const go = (next: number) => {
    swipe.closeAll();
    setPosition(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  function saved(savedId: number | null) {
    setEditing(false);
    if (savedId) {
      go(1);
      reload();
    } else if (router.canGoBack()) router.back();
    else router.replace({ pathname: '/explore', params: { tab: 'collections' } });
  }

  async function removeFromCollection(article: ArticleSummary) {
    if (!result) return;
    const ok = await confirmAction('移出合集？', `将《${article.title}》移出本合集？文章本身会保留。`, '移出');
    if (!ok) return;
    try {
      await write((cx) =>
        cx.run('DELETE FROM collection_items WHERE collection_id=? AND article_id=?', result.id, article.id),
      );
      toast('已移出合集');
      reload();
    } catch (e) {
      report(e);
    }
  }

  async function deleteArticleRow(article: ArticleSummary) {
    const ok = await confirmAction(
      article.lastRead ? '移出书库？' : '删除文章？',
      article.lastRead
        ? `《${article.title}》将转为草稿以保留阅读记录。`
        : `彻底删除《${article.title}》？`,
      article.lastRead ? '移出' : '删除',
    );
    if (!ok) return;
    try {
      toast(await write((cx) => removeArticle(cx, article.id)));
      reload();
    } catch (e) {
      report(e);
    }
  }

  return (
    <SwipeGroup controller={swipe}>
      <Page
        title="合集"
        scrollRef={scroll}
        onScrollBeginDrag={() => swipe.closeAll()}
        right={
          <Button
            label="编辑"
            variant="quiet"
            disabled={!result || !!error}
            onPress={() => setEditing(true)}
          />
        }
      >
        {error ? (
          <LoadError error={error} reload={reload} />
        ) : !result ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <>
            <Card style={[styles.heroCard, { backgroundColor: colors.tint, borderColor: colors.border }]}>
              {cover && (
                <SpringPressable
                  accessibilityRole="button"
                  accessibilityLabel="查看大图封面"
                  onPress={() => setPreview(true)}
                  scaleTo={0.95}
                  style={[styles.coverWrap, { borderColor: colors.card }]}
                >
                  <Image source={cover} style={styles.coverImage} resizeMode="cover" />
                  <View style={styles.spine} />
                  <View style={styles.zoomHint}>
                    <Maximize2 size={11} color="#ffffff" />
                  </View>
                </SpringPressable>
              )}
              <View style={styles.heroMeta}>
                <Text style={[styles.progressText, { color: colors.accent }]}>
                  已读 {finished} / {published.length} 篇
                </Text>
                <Text style={[styles.heroTitle, { color: colors.text }]}>{result.title}</Text>
                {!!result.description && (
                  <Text style={[styles.heroDesc, { color: colors.muted }]}>{result.description}</Text>
                )}
                <View style={[styles.track, { backgroundColor: colors.card }]}>
                  <View style={[styles.fill, { backgroundColor: colors.accent, width: `${ratio * 100}%` }]} />
                </View>
              </View>
            </Card>

            {!published.length ? (
              <EmptyIllustration
                pose="study"
                title="目前没有可读的篇目"
                description="可以点下方按钮为这个合集挑几篇喜欢的文章。"
              >
                <Button label="添加篇目" variant="secondary" onPress={() => setEditing(true)} />
              </EmptyIllustration>
            ) : (
              published.slice(start, start + size).map((article, i) => (
                <SwipeRow
                  key={article.id}
                  id={`col-art-${article.id}`}
                  actions={[
                    {
                      key: 'detach',
                      label: '移出',
                      color: colors.muted,
                      icon: <X size={16} color="#ffffff" />,
                      onPress: () => void removeFromCollection(article),
                    },
                    {
                      key: 'delete',
                      label: '删除',
                      color: colors.danger,
                      icon: <Trash2 size={16} color="#ffffff" />,
                      onPress: () => void deleteArticleRow(article),
                    },
                  ]}
                >
                  <ArticleCard
                    article={article}
                    source={3}
                    collection={result.id}
                    extra={
                      '第 ' +
                      (start + i + 1) +
                      ' 篇 · ' +
                      article.wordCount +
                      ' 词 · 约 ' +
                      article.estimatedReadMin +
                      ' 分钟'
                    }
                  />
                </SwipeRow>
              ))
            )}
            <Pager page={page} pages={pages} onPage={go} />
            {editing && (
              <CollectionEditor collection={result} onClose={() => setEditing(false)} onSaved={saved} />
            )}
            <LightboxModal
              visible={preview}
              source={cover}
              aspectRatio={3 / 4}
              title={result.title}
              subtitle={result.description || `共 ${published.length} 篇`}
              onClose={() => setPreview(false)}
            />
          </>
        )}
      </Page>
    </SwipeGroup>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 13,
  },
  coverWrap: {
    width: 78,
    height: 104,
    borderTopLeftRadius: 5,
    borderBottomLeftRadius: 5,
    borderTopRightRadius: 12,
    borderBottomRightRadius: 12,
    overflow: 'hidden',
    borderWidth: 2,
  },
  coverImage: { width: '100%', height: '100%' },
  spine: { position: 'absolute', top: 0, bottom: 0, left: 6, width: 2, backgroundColor: '#ffffff55' },
  zoomHint: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#00000066',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroMeta: { flex: 1, gap: 5 },
  progressText: { fontSize: 12, fontWeight: '700' },
  heroTitle: { fontSize: 19, lineHeight: 25, fontWeight: '700' },
  heroDesc: { fontSize: 13, lineHeight: 19 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 3 },
  fill: { height: '100%', borderRadius: 2 },
});
