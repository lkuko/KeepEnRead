import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ChevronDown, ChevronRight, ChevronUp, List, Settings, Trash2 } from 'lucide-react-native';
import { read, write } from '@/src/api';
import { ART, CompanionCard } from '@/src/components/Art';
import { Field, LoadError } from '@/src/components/LibraryControls';
import { BounceAvatar } from '@/src/components/Motion';
import { QuestionBank } from '@/src/components/QuestionBank';
import { SwipeGroup, SwipeRow, useSwipeController } from '@/src/components/SwipeRow';
import {
  activeAssessment,
  assessmentById,
  assessmentConfig,
  saveAnswer,
  startAssessment,
  submitAssessment,
  type Assessment,
  type AssessmentResult,
} from '@/src/data/assessment';
import { saveSettings, useApp } from '@/src/store';
import { Button, Card, Heading, Hint, Page, Sheet, confirmAction, levelColors, toast } from '@/src/ui';
import { formatDate } from '@/src/utils';

type PoolStats = { total: number; enabled: number; vocab: number };
type HistoryRow = { id: number; submitted_at: string; result: AssessmentResult };
type Panel = 'config' | 'bank' | null;

const LETTERS = ['A', 'B', 'C', 'D'] as const;

export default function AssessmentScreen() {
  const { test: testParam } = useLocalSearchParams<{ test?: string }>();
  const parsedTestId = testParam ? Number(testParam) : null;
  const testId = parsedTestId && Number.isSafeInteger(parsedTestId) && parsedTestId > 0 ? parsedTestId : null;
  const { settings, colors, dark, generation } = useApp();
  const scroll = useRef<ScrollViewInstance>(null);
  const swipe = useSwipeController();
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [panel, setPanel] = useState<Panel>(null);
  const [questionCount, setQuestionCount] = useState(String(settings.questionCount));
  const [durationMin, setDurationMin] = useState(String(settings.durationMin));
  const [pending, setPending] = useState<Assessment | null>(null);
  const [pool, setPool] = useState<PoolStats>();
  const [recent, setRecent] = useState<HistoryRow[]>([]);
  const [test, setTest] = useState<Assessment | null>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [revision, setRevision] = useState(0);

  const load = useCallback(async () => {
    setError('');
    try {
      if (testId) {
        await write((cx) => activeAssessment(cx));
        const loaded = await read((cx) => assessmentById(cx, testId));
        setTest(loaded);
        setNow(Date.now());
      } else {
        const info = await write(async (cx) => {
          const active = await activeAssessment(cx);
          const list = await cx.all<{ id: number; result: string; submitted_at: string }>(
            'SELECT id,result,submitted_at FROM assessments WHERE submitted_at IS NOT NULL ORDER BY id DESC',
          );
          const stats = await cx.get<PoolStats>(
            `SELECT COUNT(*) AS total,
              COUNT(CASE WHEN status=1 THEN 1 END) AS enabled,
              COUNT(CASE WHEN status=1 AND type='vocab' THEN 1 END) AS vocab
             FROM questions`,
          );
          return { active, list, pool: stats ?? { total: 0, enabled: 0, vocab: 0 } };
        });
        setTest(null);
        setPending(info.active?.submittedAt ? null : info.active);
        setPool(info.pool);
        setRecent(info.list.map((item) => ({ ...item, result: JSON.parse(item.result) as AssessmentResult })));
        setNow(Date.now());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法打开测评。');
    }
  }, [testId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load, generation, revision]),
  );

  const submit = useCallback(
    async (expired = false) => {
      if (!test || test.result || working.current) return;
      const id = test.id;
      const answeredCount = test.answers.filter(Boolean).length;
      if (
        !expired &&
        !(await confirmAction(
          '确认交卷？',
          `已作答 ${answeredCount} / ${test.questions.length} 题，确定交卷？`,
          '交卷',
        ))
      ) {
        return;
      }
      working.current = true;
      setBusy(true);
      try {
        const result = await write((cx) => submitAssessment(cx, id));
        setTest(result);
        if (expired) toast('时间已到，已按保存的答案交卷');
        scroll.current?.scrollTo({ y: 0, animated: false });
      } catch {
        toast('暂时无法交卷，请重试');
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [test],
  );

  useEffect(() => {
    const activeExam = !!test && !test.result;
    const hasPending = !testId && !!pending;
    if (!activeExam && !hasPending) return;
    const tick = () => {
      const currentNow = Date.now();
      setNow(currentNow);
      if (test && !test.result && currentNow >= Date.parse(test.expiresAt)) {
        void submit(true);
      } else if (!testId && pending && currentNow >= Date.parse(pending.expiresAt) && !working.current) {
        void load();
      }
    };
    const timer = setInterval(tick, 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [load, pending, submit, test, testId]);

  async function begin() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      const started = await write((cx) => startAssessment(cx));
      router.push({ pathname: '/assessment', params: { test: String(started.id) } });
    } catch (e) {
      toast(e instanceof Error ? e.message : '暂时无法开始测评');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function select(index: number, choice?: string) {
    if (!test || test.result || working.current) return;
    const id = test.id;
    working.current = true;
    setBusy(true);
    try {
      const update = await write((cx) => saveAnswer(cx, id, index, choice));
      setTest((prev) => {
        if (!prev || prev.id !== id) return prev;
        if ('result' in update && update.result) {
          toast('时间已到，已按保存的答案交卷');
          return update as Assessment;
        }
        return { ...prev, position: update.position, answers: update.answers };
      });
      if (!choice) scroll.current?.scrollTo({ y: 0, animated: false });
    } catch {
      toast('答案尚未保存，请重试');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function saveConfig() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      const parsed = assessmentConfig({
        questionCount: Number(questionCount),
        durationMin: Number(durationMin),
      });
      await saveSettings(parsed);
      setPanel(null);
      toast('已保存，下次测评生效');
    } catch (e) {
      toast(e instanceof Error ? e.message : '设置无效');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function deleteHistory(id: number) {
    const ok = await confirmAction('删除测评记录？', '删除本次历史答卷？不影响当前能力分与题库。', '删除');
    if (!ok) return;
    try {
      await write((cx) => cx.run('DELETE FROM assessments WHERE id=?', id));
      toast('已删除测评记录');
      setRevision((n) => n + 1);
    } catch {
      toast('删除失败，请重试');
    }
  }

  const seconds = test && !test.result ? Math.max(0, Math.ceil((Date.parse(test.expiresAt) - now) / 1000)) : 0;
  const clock = [Math.floor(seconds / 60), seconds % 60].map((x) => String(x).padStart(2, '0')).join(':');
  const currentQuestion = test && !test.result ? test.questions[test.position] : undefined;
  const answeredCount = test ? test.answers.filter(Boolean).length : 0;

  const rightControl =
    test && !test.result ? (
      <Text style={[styles.timer, { color: seconds <= 60 ? colors.danger : colors.accent }]}>{clock}</Text>
    ) : !testId ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="测评设置"
        onPress={() => {
          setQuestionCount(String(settings.questionCount));
          setDurationMin(String(settings.durationMin));
          setPanel('config');
        }}
        style={styles.iconButton}
      >
        <Settings color={colors.accent} size={21} />
      </Pressable>
    ) : undefined;

  return (
    <SwipeGroup controller={swipe}>
      <Page
        title={test?.result ? '测评回顾' : '参考定级'}
        right={rightControl}
        scrollRef={scroll}
        onScrollBeginDrag={() => swipe.closeAll()}
      >
      {error ? (
        <LoadError error={error} reload={() => setRevision((n) => n + 1)} />
      ) : testId && !test ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: 24 }} />
      ) : !testId && !pool ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: 24 }} />
      ) : !testId && pool ? (
        <>
          <Card style={{ backgroundColor: colors.tint, borderColor: colors.border, padding: 18 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <BounceAvatar
                source={pending ? ART.mascot.study : ART.mascot.greet}
                size={72}
                borderColor={colors.card}
                label="伴读少女为你加油"
                onPress={() =>
                  toast(pending ? '上次的试卷还为你留着，加油答完吧！' : '放轻松答题，这只是帮我们了解当前起点～')
                }
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.accent }}>
                  {pending ? '有未完成的测评' : '英语词汇与句子理解'}
                </Text>
                <Text style={{ fontSize: 22, lineHeight: 29, fontWeight: '700', color: colors.text }}>
                  {pending
                    ? `已答 ${pending.answers.filter(Boolean).length} / ${pending.questions.length} 题`
                    : `${Math.min(settings.questionCount, pool.enabled)} 道题 · ${settings.durationMin} 分钟`}
                </Text>
              </View>
            </View>
            <Hint>
              {pending
                ? `截止到 ${formatDate(pending.expiresAt, { time: true })}，离开后计时继续。`
                : '可以中途离开。答案自动保存在本机，到时按已答题目交卷，未作答按错误计。'}
            </Hint>
            <Button
              label={pending ? '继续测评' : '开始测评'}
              disabled={busy || (!pending && pool.enabled < 4)}
              onPress={begin}
            />
            {pool.enabled < 4 && (
              <Text style={{ color: colors.danger, fontSize: 14, lineHeight: 21 }}>
                至少需要 4 道启用的题目，请先在题库添加或启用。
              </Text>
            )}
          </Card>

          <Card style={{ padding: 0 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPanel('bank')}
              style={({ pressed }) => [styles.bankRow, { opacity: pressed ? 0.65 : 1 }]}
            >
              <List color={colors.accent} size={22} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>
                  本机题库 · {pool.total} 题
                </Text>
                <Text style={{ fontSize: 13, color: colors.muted }}>
                  已启用 {pool.vocab} 道词汇题、{pool.enabled - pool.vocab} 道句子题
                </Text>
              </View>
              <ChevronRight color={colors.muted} size={17} />
            </Pressable>
          </Card>

          <Heading>测评记录</Heading>
          {recent.length > 0 ? (
            <View style={{ gap: 8 }}>
              {recent.map((row) => (
                <SwipeRow
                  key={row.id}
                  id={`assess-${row.id}`}
                  actions={[
                    {
                      key: 'delete',
                      label: '删除',
                      color: colors.danger,
                      icon: <Trash2 size={16} color="#ffffff" />,
                      onPress: () => void deleteHistory(row.id),
                    },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push({ pathname: '/assessment', params: { test: String(row.id) } })}
                    style={({ pressed }) => [
                      styles.historyCard,
                      {
                        backgroundColor: pressed ? colors.tint : colors.card,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.badge,
                        {
                          color: levelColors(row.result.level, dark).fg,
                          backgroundColor: levelColors(row.result.level, dark).bg,
                        },
                      ]}
                    >
                      {row.result.level}
                    </Text>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.text }}>
                        {row.result.score.toFixed(2)} 分 · 答对 {row.result.correctCount} / {row.result.total} 题
                      </Text>
                      <Text style={{ fontSize: 12, color: colors.muted }}>
                        {formatDate(row.submitted_at, { time: true })}
                      </Text>
                    </View>
                    <ChevronRight color={colors.muted} size={16} />
                  </Pressable>
                </SwipeRow>
              ))}
            </View>
          ) : (
            <Hint>还没有完成测评。首次交卷后可在这里查看题目和解析。</Hint>
          )}
        </>
      ) : test && !test.result && currentQuestion ? (
        <>
          <View style={styles.indexWrap}>
            {test.questions.map((q, i) => {
              const active = test.position === i;
              const answered = !!test.answers[i];
              return (
                <Pressable
                  key={q.id}
                  accessibilityRole="button"
                  accessibilityLabel={`第 ${i + 1} 题`}
                  accessibilityState={{ selected: active }}
                  disabled={busy}
                  onPress={() => select(i)}
                  style={[
                    styles.indexPill,
                    {
                      backgroundColor: active ? colors.accent : answered ? colors.tint : colors.card,
                      borderColor: active || answered ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: active || answered ? '700' : '500',
                      color: active ? colors.onAccent : answered ? colors.accent : colors.muted,
                    }}
                  >
                    {i + 1}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Card style={{ gap: 14 }}>
            <Text style={{ fontSize: 13, color: colors.muted }}>
              第 {test.position + 1} 题 ·{' '}
              {currentQuestion.type === 'vocab' ? '选择语境中的词义' : '选择正确译文'}
            </Text>
            <Text style={[styles.prompt, { color: colors.text }]}>{currentQuestion.prompt}</Text>
            {!!currentQuestion.context && (
              <Text style={[styles.context, { color: colors.muted }]}>{currentQuestion.context}</Text>
            )}
            <View style={{ gap: 10 }}>
              {currentQuestion.options.map((text, idx) => {
                const letter = LETTERS[idx];
                const chosen = test.answers[test.position] === letter;
                return (
                  <Pressable
                    key={letter}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen }}
                    disabled={busy}
                    onPress={() => select(test.position, letter)}
                    style={({ pressed }) => [
                      styles.option,
                      {
                        backgroundColor: chosen ? colors.tint : colors.bg,
                        borderColor: chosen ? colors.accent : colors.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontWeight: '700',
                        fontSize: 15,
                        color: chosen ? colors.accent : colors.muted,
                        minWidth: 20,
                      }}
                    >
                      {letter}
                    </Text>
                    <Text style={{ flex: 1, fontSize: 16, lineHeight: 23, color: colors.text }}>{text}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          <View style={styles.navRow}>
            <View style={styles.grow}>
              <Button
                label="上一题"
                variant="secondary"
                disabled={busy || test.position === 0}
                onPress={() => select(test.position - 1)}
              />
            </View>
            <View style={styles.grow}>
              {test.position < test.questions.length - 1 ? (
                <Button label="下一题" disabled={busy} onPress={() => select(test.position + 1)} />
              ) : (
                <Button label="交卷" disabled={busy} onPress={() => submit(false)} />
              )}
            </View>
          </View>

          {test.position < test.questions.length - 1 && (
            <Button
              label={`提前交卷 · 已答 ${answeredCount} / ${test.questions.length}`}
              variant="quiet"
              disabled={busy}
              onPress={() => submit(false)}
            />
          )}
        </>
      ) : test?.result ? (
        <>
          <Card style={{ backgroundColor: colors.tint, borderColor: colors.border, padding: 18 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <BounceAvatar
                source={ART.mascot.cheer}
                size={72}
                borderColor={colors.card}
                label="伴读少女庆祝测评完成"
                onPress={() => toast('辛苦啦！点下方题目可以查看逐题解析哦。')}
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 13, color: colors.accent }}>
                  {formatDate(test.submittedAt, { time: true })} · 已答 {test.result.answered} 题
                </Text>
                <Text style={{ fontSize: 25, fontWeight: '700', color: colors.text }}>
                  {test.result.level} · {test.result.score.toFixed(2)} 分
                </Text>
                <Text style={{ fontSize: 13, lineHeight: 20, color: colors.muted }}>
                  词汇 {test.result.vocabScore.toFixed(2)} · 句子 {test.result.syntaxScore.toFixed(2)} · 答对{' '}
                  {test.result.correctCount} / {test.result.total}
                </Text>
              </View>
            </View>
          </Card>
          <CompanionCard
            pose="study"
            compact
            size={54}
            lines={[
              {
                zh: '这份结果会作为你的参考能力分，不会强制替你切档。展开下方每道题就能看解析。',
                en: 'Tap any question below to review the explanation.',
              },
              {
                zh: '选一个读起来略有挑战但能顺畅理解的档位，进步最快哦！',
                en: 'Comprehensible input builds fluency naturally.',
              },
            ]}
          />

          {test.questions.map((q, i) => {
            const answer = test.answers[i];
            const right = answer === q.answer;
            const open = !!expanded[i];
            return (
              <Card key={q.id} style={{ padding: 0, gap: 0 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => setExpanded((prev) => ({ ...prev, [i]: !prev[i] }))}
                  style={styles.reviewHead}
                >
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 13, color: right ? colors.accent : colors.danger }}>
                      {i + 1} · {q.level} · {right ? '正确' : answer ? '答错' : '未作答'}
                    </Text>
                    <Text style={{ fontSize: 16, fontFamily: 'serif', fontWeight: '700', color: colors.text }}>
                      {q.prompt}
                    </Text>
                  </View>
                  {open ? (
                    <ChevronUp color={colors.muted} size={18} />
                  ) : (
                    <ChevronDown color={colors.muted} size={18} />
                  )}
                </Pressable>
                {open && (
                  <View style={[styles.reviewBody, { borderTopColor: colors.border }]}>
                    {!!q.context && (
                      <Text style={[styles.context, { color: colors.muted }]}>{q.context}</Text>
                    )}
                    {q.options.map((opt, j) => {
                      const letter = LETTERS[j];
                      const isCorrect = q.answer === letter;
                      const isMine = answer === letter;
                      return (
                        <Text
                          key={letter}
                          style={{
                            fontSize: 15,
                            lineHeight: 23,
                            fontWeight: isCorrect ? '700' : '400',
                            color: isCorrect ? colors.accent : colors.text,
                          }}
                        >
                          {letter}. {opt}
                          {isMine ? '（你的答案）' : ''}
                        </Text>
                      );
                    })}
                    <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                      正确答案 {q.answer}
                    </Text>
                    {!!q.explanation && <Hint>{q.explanation}</Hint>}
                  </View>
                )}
              </Card>
            );
          })}
        </>
      ) : null}

      {panel === 'config' && (
        <Sheet
          title="测评设置"
          onClose={() => {
            if (!working.current) setPanel(null);
          }}
          footer={<Button label="保存设置" disabled={busy} onPress={saveConfig} />}
        >
          <View style={{ gap: 14 }} pointerEvents={busy ? 'none' : 'auto'}>
            <Hint>新设置从下次测评开始使用。题库不足时按可用题数出题。</Hint>
            <Field
              label="题目数量 · 4 至 60 题"
              keyboardType="number-pad"
              maxLength={2}
              value={questionCount}
              onChangeText={setQuestionCount}
            />
            <Field
              label="限时 · 5 至 120 分钟"
              keyboardType="number-pad"
              maxLength={3}
              value={durationMin}
              onChangeText={setDurationMin}
            />
          </View>
        </Sheet>
      )}

      {panel === 'bank' && (
        <QuestionBank
          onClose={() => setPanel(null)}
          onSaved={() => setRevision((n) => n + 1)}
        />
      )}
      </Page>
    </SwipeGroup>
  );
}

const styles = StyleSheet.create({
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  timer: { fontSize: 17, fontWeight: '700', paddingHorizontal: 10, fontVariant: ['tabular-nums'] },
  bankRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 17, minHeight: 68 },
  historyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 11,
    paddingHorizontal: 13,
    borderRadius: 14,
    borderWidth: 1,
  },
  badge: {
    fontSize: 13,
    fontWeight: '700',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
    overflow: 'hidden',
  },
  indexWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  indexPill: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prompt: { fontFamily: 'serif', fontSize: 22, fontWeight: '700', lineHeight: 30 },
  context: { fontFamily: 'serif', fontStyle: 'italic', fontSize: 16, lineHeight: 24 },
  option: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 50,
  },
  navRow: { flexDirection: 'row', gap: 10 },
  grow: { flex: 1 },
  reviewHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16 },
  reviewBody: { borderTopWidth: StyleSheet.hairlineWidth, padding: 16, gap: 9 },
});
