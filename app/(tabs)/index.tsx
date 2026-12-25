import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  type ScrollViewInstance,
  Text,
  View,
} from 'react-native';
import { ArrowRight, BookOpen, RefreshCw, Sparkles, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '@/src/store';
import { write } from '@/src/api';
import { removeArticle } from '@/src/data/library';
import { recommendations, type ArticleSummary, type Recommendations } from '@/src/data/reading';
import { ArticleCard, Button, Heading, Hint, confirmAction, report, toast } from '@/src/ui';
import { EmptyIllustration } from '@/src/components/Art';
import { ArticleGenerator } from '@/src/components/ArticleGenerator';
import { Landscape } from '@/src/components/Landscape';
import { SpringPressable } from '@/src/components/Motion';
import { SwipeGroup, SwipeRow, useSwipeController } from '@/src/components/SwipeRow';

export default function Recommend() {
  const i = useSafeAreaInsets();
  const { colors: c, generation } = useApp();
  const [batch, setBatch] = useState<Recommendations>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const ref = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const busy = useRef(false);
  const swipe = useSwipeController();

  const load = useCallback(async (direction: 0 | 1 | -1 = 0) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(false);
    try {
      const result = await write((cx) => recommendations(cx, direction));
      setBatch(result);
      if (direction) ref.current?.scrollTo({ y: 0 });
    } catch {
      setError(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      swipe.closeAll();
      void load();
    }, [load, generation, swipe]),
  );

  async function deleteItem(article: ArticleSummary) {
    const ok = await confirmAction(
      article.lastRead ? '移出书库？' : '删除文章？',
      article.lastRead
        ? `《${article.title}》将移出可读书库并保留阅读记录。`
        : `删除《${article.title}》后无法恢复。`,
      article.lastRead ? '移出' : '删除',
    );
    if (!ok) return;
    try {
      toast(await write((cx) => removeArticle(cx, article.id)));
      void load();
    } catch (e) {
      report(e);
    }
  }

  const latest = batch?.latest;

  return (
    <SwipeGroup controller={swipe}>
      <Animated.ScrollView
        ref={ref}
        style={{ flex: 1, backgroundColor: c.bg }}
        contentContainerStyle={{ paddingLeft: i.left, paddingRight: i.right }}
        onScrollBeginDrag={() => swipe.closeAll()}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: true,
        })}
      >
        <Landscape stage={batch?.stage} top={i.top} scrollY={scrollY} hasResume={!!latest} />
        <View
          style={{
            width: '100%',
            maxWidth: 780,
            alignSelf: 'center',
            gap: 10,
            paddingHorizontal: 15,
            paddingTop: 4,
            paddingBottom: 28,
          }}
        >
          {error ? (
            <>
              <Hint>暂时无法读取推荐。</Hint>
              <Button label="重试" onPress={() => load()} />
            </>
          ) : !batch ? (
            <ActivityIndicator color={c.accent} style={{ marginTop: 24 }} />
          ) : (
            <>
              {latest && (
                <SpringPressable
                  onPress={() => router.push({ pathname: '/article/[id]', params: { id: latest.id, source: 0 } })}
                  scaleTo={0.98}
                  style={{
                    backgroundColor: c.tint,
                    borderColor: c.border,
                    borderWidth: 1,
                    flexDirection: 'row',
                    padding: 13,
                    alignItems: 'center',
                    borderRadius: 15,
                    gap: 12,
                  }}
                  accessibilityRole="button"
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 11,
                      backgroundColor: c.card,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <BookOpen size={18} color={c.accent} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: c.accent }}>继续阅读</Text>
                    <Text
                      numberOfLines={1}
                      style={{ fontSize: 16, fontFamily: 'serif', fontWeight: 'bold', color: c.text }}
                    >
                      {latest.title}
                    </Text>
                  </View>
                  <ArrowRight size={18} color={c.accent} />
                </SpringPressable>
              )}

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 }}>
                <Heading>为你推荐</Heading>
                {batch.total > 0 && (
                  <Text style={{ fontSize: 12.5, flex: 1, color: c.muted }}>还可读 {batch.total} 篇</Text>
                )}
                {batch.total === 0 && <View style={{ flex: 1 }} />}
                <SpringPressable
                  accessibilityRole="button"
                  accessibilityLabel="AI 生成文章"
                  onPress={() => {
                    swipe.closeAll();
                    setGenerating(true);
                  }}
                  scaleTo={0.95}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 14,
                    backgroundColor: c.tint,
                    borderWidth: 1,
                    borderColor: c.border,
                  }}
                >
                  <Sparkles size={13} color={c.accent} />
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.accent }}>AI 生成</Text>
                </SpringPressable>
                {batch.pages > 1 && batch.total > 0 && (
                  <Pressable
                    disabled={loading}
                    accessibilityRole="button"
                    onPress={() => {
                      swipe.closeAll();
                      void load(1);
                    }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      gap: 4,
                      alignItems: 'center',
                      paddingVertical: 6,
                      paddingHorizontal: 6,
                      opacity: pressed ? 0.6 : 1,
                    })}
                  >
                    <RefreshCw size={14} color={c.accent} />
                    <Text style={{ color: c.accent, fontWeight: '600', fontSize: 13 }}>换一批</Text>
                  </Pressable>
                )}
              </View>

              {batch.items.length > 0 ? (
                batch.items.map((article) => (
                  <SwipeRow
                    key={article.id}
                    id={`rec-${article.id}`}
                    actions={[
                      {
                        key: 'delete',
                        label: article.lastRead ? '移出' : '删除',
                        color: c.danger,
                        icon: <Trash2 size={16} color="#ffffff" />,
                        onPress: () => void deleteItem(article),
                      },
                    ]}
                  >
                    <ArticleCard article={article} source={1} />
                  </SwipeRow>
                ))
              ) : (
                <EmptyIllustration
                  pose={batch.all ? 'cheer' : 'study'}
                  title={batch.all ? '这一档已全部读完' : '这一档还没有文章'}
                  description={
                    batch.all
                      ? '太棒了！可以让 AI 现写一篇同档新文章，或者切换更高难度。'
                      : '可以让 AI 生成一篇适合这一档的英文短文，或切换其他档位。'
                  }
                  lines={
                    batch.all
                      ? [
                          { zh: '整整一档都读完啦！要不要让 AI 为你写一篇新故事？', en: 'Stage cleared! Let AI craft a fresh story for you?' },
                          { zh: '这份坚持真的很了不起，去挑个新目标吧！', en: 'Consistency makes every page feel lighter.' },
                        ]
                      : [
                          { zh: '点下方按钮，几秒钟就能生成一篇专属英文短文哦。', en: 'Generate a custom graded article in seconds.' },
                          { zh: '也可以切换其他档位，随时开始今天的阅读。', en: 'Switch bands anytime to keep reading.' },
                        ]
                  }
                >
                  <Button label="AI 生成一篇" onPress={() => setGenerating(true)} />
                  <Button
                    label="调整推荐档位"
                    variant="secondary"
                    onPress={() => router.push('/recommendation-settings')}
                  />
                </EmptyIllustration>
              )}

              {batch.total > 0 && batch.pages > 1 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Button
                    label="上一批"
                    variant="secondary"
                    disabled={loading}
                    onPress={() => {
                      swipe.closeAll();
                      void load(-1);
                    }}
                  />
                  <Hint>
                    {batch.page} / {batch.pages}
                  </Hint>
                  <Button
                    label="下一批"
                    variant="secondary"
                    disabled={loading}
                    onPress={() => {
                      swipe.closeAll();
                      void load(1);
                    }}
                  />
                </View>
              )}
            </>
          )}
        </View>
      </Animated.ScrollView>
      {generating && (
        <ArticleGenerator
          defaultLevel={batch?.stage.levels[0] ?? 'A1'}
          onClose={() => setGenerating(false)}
          onGenerated={(id) => {
            setGenerating(false);
            router.push({ pathname: '/article/[id]', params: { id, source: 1 } });
          }}
        />
      )}
    </SwipeGroup>
  );
}
