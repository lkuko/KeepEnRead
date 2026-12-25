import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, Pressable, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  BookPlus,
  Check,
  ChevronRight,
  Files,
  ListOrdered,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { read, write } from '@/src/api';
import { collectionCover, EmptyIllustration } from '@/src/components/Art';
import { ArticleGenerator } from '@/src/components/ArticleGenerator';
import { categoryOptions, Choice, Field, levelOptions, LoadError, Pager, styles as s, useLibraryRequest } from '@/src/components/LibraryControls';
import { Categories, CollectionEditor, ImportRows } from '@/src/components/LibraryEditors';
import { SpringPressable } from '@/src/components/Motion';
import { SwipeGroup, SwipeRow, useSwipeController } from '@/src/components/SwipeRow';
import {
  collectionDetail,
  listArticles,
  listCollections,
  publishArticle,
  purgeArticle,
  removeArticle,
  type CollectionDetail,
  type CollectionSummary,
} from '@/src/data/library';
import type { ArticleSummary } from '@/src/data/reading';
import { useApp } from '@/src/store';
import { ArticleCard, Button, Page, Row, Sheet, confirmAction, report, toast } from '@/src/ui';
import type { Level } from '@/src/utils';

const tabNames = { articles: '文章', collections: '合集', drafts: '草稿' };
type Tab = keyof typeof tabNames;
type Filter = { tab: Tab; keyword: string; categoryId: number; level: string; page: number };
type Panel = 'menu' | 'generate' | 'import' | 'collection' | 'categories' | { editCollection: CollectionDetail };
const filterFor = (tab: Tab): Filter => ({ tab, keyword: '', categoryId: 0, level: '', page: 1 });
const size = 12;

function query(filter: Filter) {
  return read(async (cx) => {
    if (filter.tab === 'collections') {
      const all = await listCollections(cx, filter.keyword, filter.categoryId);
      const pages = Math.max(1, Math.ceil(all.length / size));
      const page = Math.min(filter.page, pages);
      return {
        kind: 'collections' as const,
        page,
        pages,
        total: all.length,
        items: all.slice((page - 1) * size, page * size),
      };
    }
    const data = await listArticles(cx, { ...filter, drafts: filter.tab === 'drafts', size });
    return { kind: 'articles' as const, ...data };
  });
}

function openCollection(id: number) {
  router.push({ pathname: '/collection/[id]', params: { id } });
}

function CollectionCard({ item }: { item: CollectionSummary }) {
  const { colors } = useApp();
  const ratio = item.total > 0 ? Math.min(1, item.finished / item.total) : 0;
  return (
    <SpringPressable
      accessibilityRole="button"
      onPress={() => openCollection(item.id)}
      scaleTo={0.985}
      style={[styles.collectionCard, { backgroundColor: colors.card, borderColor: colors.border }]}
    >
      <View style={[styles.cover, { borderColor: colors.border }]}>
        <Image source={collectionCover(item.title, item.id, item.cover)} style={styles.coverImage} resizeMode="cover" />
        <View style={styles.spine} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[styles.collectionTitle, { color: colors.text }]} numberOfLines={1}>
          {item.title}
        </Text>
        {!!item.description && (
          <Text style={[styles.collectionDesc, { color: colors.muted }]} numberOfLines={2}>
            {item.description}
          </Text>
        )}
        <View style={{ gap: 4, marginTop: 2 }}>
          <Text style={{ fontSize: 11.5, lineHeight: 16, color: colors.muted }}>
            {item.categoryName ?? '未分类'} · 已读 {item.finished} / {item.total} 篇
          </Text>
          <View style={[styles.track, { backgroundColor: colors.tint }]}>
            <View style={[styles.fill, { backgroundColor: colors.accent, width: `${ratio * 100}%` }]} />
          </View>
        </View>
      </View>
      <ChevronRight size={15} color={colors.muted} />
    </SpringPressable>
  );
}

export default function Explore() {
  const { colors, categories } = useApp();
  const params = useLocalSearchParams<{ tab?: string }>();
  const initial = params.tab === 'collections' || params.tab === 'drafts' ? params.tab : 'articles';
  const [filter, setFilter] = useState<Filter>(() => filterFor(initial));
  const [panel, setPanel] = useState<Panel>();
  const scroll = useRef<ScrollViewInstance>(null);
  const swipe = useSwipeController();
  const { result, reload, error } = useLibraryRequest(
    useCallback(() => query(filter), [filter]),
    filter.keyword ? 150 : 0,
  );
  const { tab, keyword, categoryId, level } = filter;
  const filtered = !!(keyword || categoryId || level);
  const collections = tab === 'collections';

  useEffect(() => {
    setFilter(filterFor(initial));
  }, [initial]);
  useEffect(() => {
    if (categoryId && !categories.some((c) => c.id === categoryId)) {
      setFilter((prev) => ({ ...prev, page: 1, categoryId: 0 }));
    }
  }, [categories, categoryId]);

  const top = () => scroll.current?.scrollTo({ y: 0, animated: false });
  const reset = (to: Tab) => {
    Keyboard.dismiss();
    swipe.closeAll();
    setFilter(filterFor(to));
    top();
  };
  const close = () => setPanel(undefined);

  async function deleteArticle(article: ArticleSummary, isDraft: boolean) {
    if (isDraft) {
      const ok = await confirmAction(
        '彻底删除草稿？',
        article.lastRead
          ? `删除《${article.title}》将同时清除其阅读记录且无法恢复。`
          : `彻底删除《${article.title}》且无法恢复？`,
        '彻底删除',
      );
      if (!ok) return;
      try {
        await write((cx) => purgeArticle(cx, article.id));
        toast('已彻底删除文章');
        reload();
      } catch (e) {
        report(e);
      }
      return;
    }
    const ok = await confirmAction(
      article.lastRead ? '移出书库？' : '删除文章？',
      article.lastRead
        ? `《${article.title}》将转为草稿以保留阅读记录。`
        : `删除《${article.title}》并移除合集关联？`,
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

  async function restoreDraft(article: ArticleSummary) {
    try {
      await write((cx) => publishArticle(cx, article.id));
      toast(`已发布《${article.title}》`);
      reload();
    } catch (e) {
      report(e);
    }
  }

  async function editCollectionRow(item: CollectionSummary) {
    try {
      const detail = await read((cx) => collectionDetail(cx, item.id));
      setPanel({ editCollection: detail });
    } catch (e) {
      report(e);
    }
  }

  async function deleteCollectionRow(item: CollectionSummary) {
    const ok = await confirmAction('删除合集？', `删除「${item.title}」？其中的文章和阅读记录都会保留。`, '删除');
    if (!ok) return;
    try {
      await write((cx) => cx.run('DELETE FROM collections WHERE id=?', item.id));
      toast('已删除合集');
      reload();
    } catch (e) {
      report(e);
    }
  }

  return (
    <SwipeGroup controller={swipe}>
      <Page
        title="逛一逛"
        back={false}
        scrollRef={scroll}
        onScrollBeginDrag={() => swipe.closeAll()}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="添加与整理"
            onPress={() => {
              Keyboard.dismiss();
              swipe.closeAll();
              setPanel('menu');
            }}
            style={({ pressed }) => [
              styles.addBtn,
              { backgroundColor: colors.accent, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Plus color={colors.onAccent} size={22} />
          </Pressable>
        }
      >
        <View accessibilityRole="tablist" style={[styles.tabs, { borderColor: colors.border }]}>
          {(Object.keys(tabNames) as Tab[]).map((item) => (
            <Pressable
              key={item}
              accessibilityRole="tab"
              accessibilityState={{ selected: item === tab }}
              onPress={() => reset(item)}
              style={[styles.tab, { borderColor: item === tab ? colors.accent : 'transparent' }]}
            >
              <Text
                style={{
                  color: item === tab ? colors.accent : colors.muted,
                  fontSize: 15.5,
                  fontWeight: item === tab ? '700' : '400',
                }}
              >
                {tabNames[item]}
              </Text>
            </Pressable>
          ))}
        </View>
        <Field
          search
          placeholder={collections ? '搜索合集标题或简介' : '搜索标题或摘要'}
          value={keyword}
          onChangeText={(text) => setFilter({ ...filter, keyword: text, page: 1 })}
        />
        <View style={s.row}>
          <Choice
            compact
            label="筛选分类"
            options={categoryOptions(categories, '全部分类')}
            value={categoryId}
            onSelect={(next) => setFilter({ ...filter, categoryId: next, page: 1 })}
          />
          {!collections && (
            <Choice
              compact
              label="筛选等级"
              options={[{ value: '', label: '全部等级' }, ...levelOptions]}
              value={level}
              onSelect={(next) => setFilter({ ...filter, level: next, page: 1 })}
            />
          )}
          {!!result && (
            <Text style={{ fontSize: 13, color: colors.muted }}>
              {result.total} {collections ? '个' : '篇'}
            </Text>
          )}
        </View>
        {error ? (
          <LoadError error={error} reload={reload} />
        ) : !result ? (
          <ActivityIndicator color={colors.accent} style={{ marginTop: 24 }} />
        ) : !result.total ? (
          <EmptyIllustration
            pose="study"
            title={`没有${filtered ? '符合筛选条件的' : ''}${tabNames[tab]}`}
            description={filtered ? '换个关键词或放宽条件试试吧。' : '可以用 AI 生成新文章，或点右上角「＋」整理内容。'}
          >
            <Button
              variant="secondary"
              label={filtered ? '清除筛选' : tab === 'articles' ? 'AI 生成文章' : '添加与整理'}
              onPress={() => (filtered ? reset(tab) : setPanel(tab === 'articles' ? 'generate' : 'menu'))}
            />
          </EmptyIllustration>
        ) : (
          <>
            {result.kind === 'collections'
              ? result.items.map((item) => (
                  <SwipeRow
                    key={item.id}
                    id={`col-${item.id}`}
                    actions={[
                      {
                        key: 'edit',
                        label: '编辑',
                        color: colors.accent,
                        textColor: colors.onAccent,
                        icon: <Pencil size={15} color={colors.onAccent} />,
                        onPress: () => void editCollectionRow(item),
                      },
                      {
                        key: 'delete',
                        label: '删除',
                        color: colors.danger,
                        icon: <Trash2 size={16} color="#ffffff" />,
                        onPress: () => void deleteCollectionRow(item),
                      },
                    ]}
                  >
                    <CollectionCard item={item} />
                  </SwipeRow>
                ))
              : result.items.map((article) => (
                  <SwipeRow
                    key={article.id}
                    id={`art-${tab}-${article.id}`}
                    actions={
                      tab === 'drafts'
                        ? [
                            {
                              key: 'publish',
                              label: '发布',
                              color: colors.accent,
                              textColor: colors.onAccent,
                              icon: <Check size={16} color={colors.onAccent} />,
                              onPress: () => void restoreDraft(article),
                            },
                            {
                              key: 'purge',
                              label: '删除',
                              color: colors.danger,
                              icon: <Trash2 size={16} color="#ffffff" />,
                              onPress: () => void deleteArticle(article, true),
                            },
                          ]
                        : [
                            {
                              key: 'delete',
                              label: article.lastRead ? '移出' : '删除',
                              color: colors.danger,
                              icon: <Trash2 size={16} color="#ffffff" />,
                              onPress: () => void deleteArticle(article, false),
                            },
                          ]
                    }
                  >
                    <ArticleCard article={article} source={2} />
                  </SwipeRow>
                ))}
            <Pager
              page={result.page}
              pages={result.pages}
              onPage={(page) => {
                swipe.closeAll();
                setFilter({ ...filter, page });
                top();
              }}
            />
          </>
        )}

        {panel === 'menu' && (
          <Sheet title="添加与整理" onClose={close}>
            <View>
              <Row
                label="AI 生成文章"
                detail="按主题与等级"
                icon={<Sparkles size={19} color={colors.accent} />}
                onPress={() => setPanel('generate')}
              />
              <Row
                label="批量导入文章"
                icon={<Files size={19} color={colors.accent} />}
                onPress={() => setPanel('import')}
              />
              <Row
                label="新建合集"
                icon={<BookPlus size={19} color={colors.accent} />}
                onPress={() => setPanel('collection')}
              />
              <Row
                label="整理分类"
                icon={<ListOrdered size={19} color={colors.accent} />}
                onPress={() => setPanel('categories')}
              />
            </View>
          </Sheet>
        )}
        {panel === 'generate' && (
          <ArticleGenerator
            defaultLevel={(level || 'A1') as Level}
            onClose={close}
            onGenerated={(id) => {
              close();
              reset('articles');
              router.push({ pathname: '/article/[id]', params: { id, source: 2 } });
            }}
          />
        )}
        {panel === 'categories' && <Categories onClose={close} onSaved={reload} />}
        {panel === 'import' && <ImportRows kind="articles" onClose={close} onSaved={() => reset('articles')} />}
        {panel === 'collection' && (
          <CollectionEditor
            onClose={close}
            onSaved={(id) => {
              close();
              reset('collections');
              if (id) openCollection(id);
            }}
          />
        )}
        {typeof panel === 'object' && panel.editCollection && (
          <CollectionEditor
            collection={panel.editCollection}
            onClose={close}
            onSaved={() => {
              close();
              reload();
            }}
          />
        )}
      </Page>
    </SwipeGroup>
  );
}

const styles = StyleSheet.create({
  addBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabs: { flexDirection: 'row', gap: 18, borderBottomWidth: 1 },
  tab: { justifyContent: 'center', alignItems: 'center', minWidth: 46, minHeight: 42, borderBottomWidth: 3 },
  collectionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  cover: {
    width: 58,
    height: 78,
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    borderTopRightRadius: 10,
    borderBottomRightRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
  },
  coverImage: { width: '100%', height: '100%' },
  spine: { position: 'absolute', top: 0, bottom: 0, left: 5, width: 2, backgroundColor: '#ffffff55' },
  collectionTitle: { fontSize: 16, fontWeight: '700', lineHeight: 22 },
  collectionDesc: { fontSize: 12.5, lineHeight: 18 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', maxWidth: 160 },
  fill: { height: '100%', borderRadius: 2 },
});
