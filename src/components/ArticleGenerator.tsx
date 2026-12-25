import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react-native';
import { write } from '@/src/api';
import { isModel, serviceUrl } from '@/src/cache';
import { CompanionCard } from '@/src/components/Art';
import {
  categoryOptions,
  Choice,
  Field,
  levelOptions,
  styles as s,
} from '@/src/components/LibraryControls';
import {
  ARTICLE_GENRES,
  DEFAULT_ARTICLE_PROMPTS,
  articlePromptFor,
  buildArticlePrompt,
  parseGeneratedArticle,
  type ArticleGenre,
} from '@/src/data/generate';
import { saveArticle } from '@/src/data/library';
import { saveSettings, useApp } from '@/src/store';
import { chat, credentialReference } from '@/src/translation';
import { Button, Hint, Sheet, confirmAction, report, toast } from '@/src/ui';
import type { Level } from '@/src/utils';

export function ArticleGenerator({
  defaultLevel = 'A1',
  onClose,
  onGenerated,
}: {
  defaultLevel?: Level;
  onClose: () => void;
  onGenerated: (articleId: number) => void;
}) {
  const { settings, colors, categories } = useApp();
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState<Level>(defaultLevel);
  const [categoryId, setCategoryId] = useState(0);
  const [genre, setGenre] = useState<ArticleGenre>('story');
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptText, setPromptText] = useState(() =>
    articlePromptFor(defaultLevel, settings.articlePrompts),
  );
  const [ready, setReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const working = useRef(false);

  useEffect(() => {
    setPromptText(articlePromptFor(level, settings.articlePrompts));
  }, [level, settings.articlePrompts]);

  useEffect(() => {
    alive.current = true;
    credentialReference()
      .then((ref) => {
        if (!alive.current) return;
        let validUrl = false;
        try {
          serviceUrl(settings.baseUrl);
          validUrl = true;
        } catch {
          validUrl = false;
        }
        setReady(!!ref && validUrl && isModel(settings.aiModel));
      })
      .catch(() => {
        if (alive.current) setReady(false);
      });
    return () => {
      alive.current = false;
    };
  }, [settings.aiModel, settings.baseUrl]);

  async function close() {
    if (working.current) {
      const ok = await confirmAction('取消生成？', 'AI 正在创作中，退出后本次结果将被放弃。', '放弃');
      if (!ok) return;
      alive.current = false;
    }
    onClose();
  }

  async function persistPrompt(reset = false) {
    if (working.current) return;
    const nextPrompts = { ...settings.articlePrompts };
    if (reset) {
      delete nextPrompts[level];
    } else {
      const value = promptText.trim();
      if (!value || value === DEFAULT_ARTICLE_PROMPTS[level]) delete nextPrompts[level];
      else nextPrompts[level] = value;
    }
    try {
      await saveSettings({ articlePrompts: nextPrompts });
      if (reset) setPromptText(DEFAULT_ARTICLE_PROMPTS[level]);
      toast(reset ? `已恢复 ${level} 默认提示词` : `已保存 ${level} 生成提示词`);
    } catch (e) {
      report(e);
    }
  }

  async function generate() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const baseUrl = serviceUrl(settings.baseUrl);
      if (!isModel(settings.aiModel)) {
        throw new Error('暂未配置模型，请先前往「翻译设置」填写模型与密钥。');
      }
      const categoryName = categories.find((c) => c.id === categoryId)?.name ?? null;
      const prompt = buildArticlePrompt({
        topic,
        level,
        categoryName,
        genre,
        customPrompt: promptText,
      });
      const raw = await chat(
        {
          baseUrl,
          model: settings.aiModel,
          system: prompt.system,
          message: prompt.message,
          temperature: 0.75,
        },
        undefined,
        () => alive.current,
      );
      if (!alive.current) return;
      const generated = parseGeneratedArticle(raw);
      const saved = await write((cx) =>
        saveArticle(cx, {
          title: generated.title,
          summary: generated.summary,
          content: generated.content,
          categoryId: categoryId || null,
          cefrLevel: level,
          status: 1,
        }),
      );
      if (!alive.current) return;
      toast(`已生成《${generated.title}》（${generated.words} 词）`);
      onGenerated(saved.id);
    } catch (e) {
      if (alive.current) {
        const msg = e instanceof Error && e.message ? e.message : '生成未完成，请重试。';
        setError(msg);
        toast(msg);
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const genreLabel = ARTICLE_GENRES.find((item) => item.key === genre)?.label ?? '故事';
  const savedForLevel = articlePromptFor(level, settings.articlePrompts);
  const isCustomSaved = !!settings.articlePrompts?.[level]?.trim();
  const isDirty = promptText.trim() !== savedForLevel;

  return (
    <Sheet
      title="AI 生成短篇"
      onClose={() => void close()}
      footer={
        ready === false ? (
          <Button
            label="前往翻译设置配置 AI"
            onPress={() => {
              onClose();
              router.push('/translation-settings');
            }}
          />
        ) : (
          <Button
            label={busy ? '正在创作中…' : '生成并开始阅读'}
            disabled={busy || ready === null}
            onPress={() => void generate()}
          />
        )
      }
    >
      {ready === false ? (
        <View style={s.stack}>
          <CompanionCard
            pose="study"
            title="需要先连接你的 AI 服务"
            lines={[
              {
                zh: 'AI 生成短篇会复用「翻译设置」里的服务地址、模型与密钥。配好后就能按等级定制 200 词内英文短文啦！',
                en: 'Set up your OpenAI-compatible model in Translation Settings first.',
              },
            ]}
          />
          <Hint>应用不内置公用密钥，配置仅保存在你的设备密钥库中。</Hint>
        </View>
      ) : (
        <View style={s.stack} pointerEvents={busy ? 'none' : 'auto'}>
          {busy ? (
            <View style={[styles.loadingBox, { backgroundColor: colors.tint, borderColor: colors.border }]}>
              <CompanionCard
                pose="study"
                compact
                size={52}
                title={`正在创作 ${level} 短篇${genreLabel}（200 词内）`}
                lines={[
                  {
                    zh: topic.trim()
                      ? `围绕「${topic.trim()}」按 ${level} 提示词创作中，请稍候…`
                      : `按 ${level} 分级提示词构思场景中，一般需要 10–25 秒…`,
                    en: 'Drafting a concise graded story under 200 words...',
                  },
                ]}
              />
              <ActivityIndicator color={colors.accent} style={{ marginTop: 4 }} />
            </View>
          ) : (
            <View style={styles.modelPill}>
              <Sparkles size={13} color={colors.accent} />
              <Text style={{ fontSize: 12, color: colors.muted }} numberOfLines={1}>
                短篇 ≤ 200 词 · 模型 {settings.aiModel || '未配置'} · 按等级匹配专属提示词
              </Text>
            </View>
          )}

          <Field
            label="主题或灵感（选填）"
            placeholder="例如：雨夜书店、海边旧信、咖啡与睡眠，留空自由发挥"
            maxLength={120}
            value={topic}
            onChangeText={setTopic}
          />

          <View style={s.row}>
            <Choice label="CEFR 等级" value={level} options={levelOptions} onSelect={setLevel} />
            <Choice
              label="归属分类"
              value={categoryId}
              options={categoryOptions(categories)}
              onSelect={setCategoryId}
            />
          </View>

          <View style={{ gap: 7 }}>
            <Text style={[s.label, { color: colors.muted }]}>体裁</Text>
            <View style={styles.chips}>
              {ARTICLE_GENRES.map((item) => {
                const active = item.key === genre;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    onPress={() => setGenre(item.key)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? colors.accent : colors.card,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '600',
                        color: active ? colors.onAccent : colors.text,
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[styles.promptCard, { backgroundColor: colors.bg, borderColor: colors.border }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: promptOpen }}
              onPress={() => setPromptOpen((v) => !v)}
              style={styles.promptHead}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text, flex: 1 }}>
                {level} 生成提示词{isCustomSaved ? '（已自定义）' : '（内置默认）'}
              </Text>
              {promptOpen ? (
                <ChevronUp size={17} color={colors.muted} />
              ) : (
                <ChevronDown size={17} color={colors.muted} />
              )}
            </Pressable>
            {promptOpen && (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                  切换上方等级会自动切换对应提示词。系统会自动附加「200 词内」与 JSON 格式约束。
                </Text>
                <Field
                  accessibilityLabel={`${level} 生成提示词`}
                  rows={4}
                  maxLength={4000}
                  value={promptText}
                  onChangeText={setPromptText}
                  style={{ fontSize: 13.5, lineHeight: 20 }}
                />
                <View style={s.row}>
                  <View style={s.grow}>
                    <Button
                      label={`保存为 ${level} 默认`}
                      variant="secondary"
                      disabled={!isDirty || busy}
                      onPress={() => void persistPrompt(false)}
                    />
                  </View>
                  {(isCustomSaved || promptText.trim() !== DEFAULT_ARTICLE_PROMPTS[level]) && (
                    <Button
                      label="恢复默认"
                      variant="quiet"
                      disabled={busy}
                      onPress={() => void persistPrompt(true)}
                    />
                  )}
                </View>
              </View>
            )}
          </View>

          {!!error && (
            <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 13, lineHeight: 20 }}>
              {error}
            </Text>
          )}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  modelPill: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  loadingBox: { borderRadius: 15, borderWidth: 1, padding: 10, gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flex: 1,
    minWidth: 68,
    minHeight: 38,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptCard: {
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  promptHead: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
  },
});
