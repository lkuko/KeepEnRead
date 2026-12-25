import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { write } from '@/src/api';
import { LoadError, useEditorJob, useLibraryRequest } from '@/src/components/LibraryControls';
import { changePreference, currentStats, stages } from '@/src/data/reading';
import { useApp } from '@/src/store';
import { Button, Card, Heading, Hint, Page, goBack, toast } from '@/src/ui';

export default function RecommendationSettings() {
  const { colors, categories } = useApp();
  const { busy, run } = useEditorJob();
  const { result, error, reload } = useLibraryRequest(
    useCallback(
      () =>
        write(async (cx) => ({
          profile: await currentStats(cx),
          prefs: (await cx.all<{ category_id: number }>('SELECT category_id FROM preferences')).map(
            (p) => p.category_id,
          ),
        })),
      [],
    ),
  );

  const [draftStage, setDraftStage] = useState<number>();
  const [draftCategories, setDraftCategories] = useState<number[]>();
  const chosen = draftStage ?? result?.profile.targetOffset ?? 0;
  const selected = draftCategories ?? result?.prefs ?? [];

  function toggleCategory(id: number) {
    const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
    setDraftCategories(next);
  }

  const save = () =>
    run(async () => {
      const validIds = new Set(categories.map((c) => c.id));
      const cleanIds = selected.filter((id) => validIds.has(id));
      await write((cx) => changePreference(cx, chosen, cleanIds));
      toast('推荐已更新');
      goBack();
    });

  return (
    <Page title="推荐设置">
      {error ? (
        <LoadError error={error} reload={reload} />
      ) : !result ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: 24 }} />
      ) : (
        <>
          <Card>
            <Heading>阅读难度</Heading>
            <Hint>
              当前{result.profile.isTested ? '参考等级为 ' + result.profile.level : '未定级'}
              。测评和阅读反馈会更新能力分，推荐档位由你选择。
            </Hint>
            <View>
              {stages.map((item, idx) => {
                const active = item.value === chosen;
                return (
                  <Pressable
                    key={item.value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    disabled={busy}
                    onPress={() => setDraftStage(item.value)}
                    style={({ pressed }) => [
                      styles.choiceRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                      pressed && { backgroundColor: colors.tint },
                    ]}
                  >
                    <View
                      style={[
                        styles.radio,
                        { borderColor: active ? colors.accent : colors.muted },
                        active && { backgroundColor: colors.accent },
                      ]}
                    >
                      {active && <Check size={13} color={colors.onAccent} strokeWidth={3} />}
                    </View>
                    <Text style={[styles.stageName, { color: active ? colors.accent : colors.text }]}>
                      {item.name}
                    </Text>
                    <Text style={{ fontSize: 14, color: colors.muted }}>{item.levels.join(' / ')}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          <Card>
            <Heading>感兴趣的分类</Heading>
            <Hint>优先推荐喜欢的内容。留空可浏览全部分类。</Hint>
            <View style={styles.chips}>
              {!categories.length && <Hint>暂无分类。</Hint>}
              {categories.map((c) => {
                const active = selected.includes(c.id);
                return (
                  <Pressable
                    key={c.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: active }}
                    disabled={busy}
                    onPress={() => toggleCategory(c.id)}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        borderColor: active ? colors.accent : colors.border,
                        backgroundColor: active ? colors.tint : colors.bg,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: active ? '600' : '400',
                        color: active ? colors.accent : colors.text,
                      }}
                    >
                      {c.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          <Button label="保存推荐设置" disabled={busy} onPress={save} />
        </>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 4,
    paddingVertical: 10,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageName: { flex: 1, fontSize: 16, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center',
  },
});
