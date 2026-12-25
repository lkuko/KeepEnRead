import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronLeft, ChevronRight, Trash2, Volume2, X } from 'lucide-react-native';
import { read, write } from '@/src/api';
import { cached, remember, translationRequest } from '@/src/cache';
import { CompanionCard } from '@/src/components/Art';
import { ReaderPaper, feedbackLabels, wordKey, type Selection } from '@/src/components/ReaderPaper';
import { removeArticle } from '@/src/data/library';
import {
  complete, openArticle, resolvePosition, saveProgress, type OpenedArticle, type Progress,
} from '@/src/data/reading';
import { speakWord, stopSpeaking } from '@/src/speech';
import { FONT_SIZES, READER_BACKGROUNDS, saveSettings, useApp, type Colors } from '@/src/store';
import { chat } from '@/src/translation';
import { Button, Hint, Sheet, confirmAction, goBack, report, toast } from '@/src/ui';
import { parseArticleBlocks, type Block } from '@/src/utils';

type Panel = 'font' | 'feedback' | 'done' | null;
type Session = {
  progress: Progress;
  elapsed: number;
  started: number | null;
  saved: string;
};
type PageData = OpenedArticle & { blocks: Block[] };
type Definition = Selection & { loading?: boolean; local?: boolean; reply?: string; error?: string };
type Params = { id: number; source: number; collection: number | null; reload: () => void };

function pause(session: Session) {
  if (session.started === null) return;
  session.elapsed += Math.max(0, performance.now() - session.started);
  session.started = null;
}

export default function ArticleScreen() {
  const params = useLocalSearchParams<{ id: string; source?: string; collection?: string }>();
  const { generation } = useApp();
  const [revision, reload] = useState(0);
  const id = Number(params.id);
  const source = params.source === '0' ? 0 : Number(params.source) || 2;
  const collection = Number(params.collection) || null;
  return <Reader key={[generation, revision, id, source, collection].join('-')}
    id={id} source={source} collection={collection} reload={() => reload(n => n + 1)} />;
}

function Reader({ id, source, collection, reload }: Params) {
  const { settings, colors } = useApp();
  const { width, fontScale } = useWindowDimensions();
  const safe = useSafeAreaInsets();
  const session = useRef<Session | null>(null);
  const focused = useRef(false);
  const activity = useRef(AppState.currentState);
  const request = useRef(0);
  const pending = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [page, setPage] = useState<PageData>();
  const [known, setKnown] = useState(new Set<string>());
  const [position, setPosition] = useState(0);
  const [error, setError] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [lookup, setLookup] = useState<Definition>();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const paperColors = useMemo<Colors>(() => {
    const bg = READER_BACKGROUNDS.find(b => b.key === settings.readerBg);
    if (!bg?.text || !bg.color) return colors;
    const slate = bg.key === 'slate';
    return {
      ...colors, bg: bg.color, text: bg.text,
      muted: slate ? '#b9c8d6' : '#516055', accent: slate ? '#b9dac2' : '#215b41',
      tint: slate ? '#435565' : '#ffffff90',
    };
  }, [colors, settings.readerBg]);

  const closeLookup = useCallback(() => {
    request.current++;
    stopSpeaking();
    setLookup(undefined);
  }, []);

  // Each write carries cumulative session counters. Repeating a write after
  // a failed acknowledgement cannot double-count time or taps in SQLite.
  const flush = useCallback(async () => {
    const owner = session.current;
    if (!owner) return true;
    const duration = owner.elapsed + (owner.started === null ? 0 : Math.max(0, performance.now() - owner.started));
    const data = { ...owner.progress, seconds: Math.floor(duration / 1000) };
    const stamp = [data.seconds, data.clicks, data.position].join('/');
    if (owner.saved === stamp) return true;
    try {
      await write(cx => saveProgress(cx, data));
      if (owner === session.current) {
        owner.saved = stamp;
        setSaveFailed(false);
      }
      return true;
    } catch {
      if (owner === session.current) {
        owner.saved = '';
        setSaveFailed(true);
      }
      return false;
    }
  }, []);

  const syncClock = useCallback(() => {
    const owner = session.current;
    if (!owner) return;
    if (focused.current && activity.current === 'active') {
      if (owner.started === null) owner.started = performance.now();
    } else {
      pause(owner);
      void flush();
      stopSpeaking();
    }
  }, [flush]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    activity.current = AppState.currentState;
    syncClock();
    return () => {
      focused.current = false;
      request.current++;
      syncClock();
    };
  }, [syncClock]));

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const token = randomUUID();
        const opened = await write(cx => openArticle(cx, id, source, token, collection));
        if (!active) return;
        const rows = await read(cx => cx.all<{ word: string; sentence: string }>(
          'SELECT word,sentence FROM word_entries'
        ));
        if (!active) return;
        const { record, article } = opened;
        const blocks = parseArticleBlocks(article.content);
        const saved = resolvePosition(blocks, record, article.revision);
        session.current = {
          progress: {
            id, token, revision: article.revision, seconds: 0, clicks: 0,
            position: saved.index, anchor: blocks[saved.index]?.text ?? '',
          },
          elapsed: 0, started: null, saved: '',
        };
        setPosition(saved.index);
        setKnown(new Set(rows.map(row => wordKey(row.word, row.sentence))));
        setPage({ ...opened, blocks });
        if (saved.missing) toast('原段落已更改，已回到文章开头。');
        syncClock();
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : '暂时无法打开文章。');
      }
    }
    void load();
    const subscription = AppState.addEventListener('change', state => {
      activity.current = state;
      syncClock();
    });
    const interval = setInterval(() => {
      if (session.current?.started != null) void flush();
    }, 4000);
    return () => {
      active = false;
      subscription.remove();
      clearInterval(interval);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (session.current) {
        pause(session.current);
        void flush();
      }
      session.current = null;
      request.current++;
      stopSpeaking();
    };
  }, [collection, flush, id, source, syncClock]);

  function move(index: number) {
    const state = session.current?.progress;
    if (!page || !state || state.position === index || !page.blocks[index]) return;
    state.position = index;
    state.anchor = page.blocks[index].text;
    setPosition(index);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void flush(); }, 320);
  }

  const translate = useCallback(async (target: Selection) => {
    const owner = session.current;
    if (!owner || pending.current) return;
    const version = ++request.current;
    const { word, sentence } = target;
    const current = () => owner === session.current && version === request.current;
    setLookup({ ...target, loading: true, error: undefined });
    try {
      let reply = await read(cx => cached(cx, target));
      if (!current()) return;
      const local = !!reply;
      if (!reply) {
        reply = await chat(translationRequest(settings, target), undefined, current);
        // A delayed response may cache its own context, never replace a later
        // selection or write into a different article/backup session.
        if (owner !== session.current || !focused.current) return;
        const value = reply;
        await write(cx => remember(cx, target, value));
        if (owner !== session.current) return;
        if (word) setKnown(words => new Set(words).add(wordKey(word, sentence)));
      }
      if (current()) setLookup({ ...target, loading: false, error: undefined, reply, local });
    } catch (e) {
      if (current()) setLookup({
        ...target, loading: false, error: e instanceof Error ? e.message : '暂时无法翻译，请重试。',
      });
    }
  }, [settings]);

  const pick = useCallback((target: Selection) => {
    const owner = session.current;
    if (!owner || pending.current) return;
    if (target.word) {
      owner.progress.clicks++;
      void flush();
    }
    if (target.word && settings.autoPronounce) void speakWord(target.word);
    else stopSpeaking();
    void translate(target);
  }, [flush, settings.autoPronounce, translate]);

  async function saveBeforeAction() {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    closeLookup();
    if (session.current) pause(session.current);
    if (await flush()) return true;
    toast('进度尚未保存，请重试。');
    unlock();
    return false;
  }

  function unlock() {
    pending.current = false;
    setBusy(false);
    syncClock();
  }

  const disablePrevention = usePreventRemove(!leaving, ({ repeat }) => {
    if (lookup) closeLookup();
    else if (!panel) void leave(repeat);
  });

  async function leave(navigate: () => void) {
    if (!await saveBeforeAction()) return;
    session.current = null;
    setLeaving(true);
    disablePrevention();
    navigate();
  }

  function changeArticle(target?: number) {
    if (!target || !page) return;
    const { rec_source, collection_id } = page.record;
    void leave(() => router.replace({
      pathname: '/article/[id]',
      params: { id: target, source: rec_source, ...(collection_id ? { collection: collection_id } : {}) },
    }));
  }

  async function remove() {
    if (!page || pending.current) return;
    const ok = await confirmAction(
      '删除这篇文章？',
      '文章将从可读书库移出（已有阅读记录会转为草稿保留记录）。',
      '删除',
    );
    if (!ok || !await saveBeforeAction()) return;
    try {
      toast(await write(cx => removeArticle(cx, id)));
      session.current = null;
      setLeaving(true);
      disablePrevention();
      goBack();
    } catch (e) {
      report(e);
      unlock();
    }
  }

  async function finish(feedback: number | null = null) {
    if (!page || !session.current || !await saveBeforeAction()) return;
    try {
      await write(cx => complete(cx, id, feedback));
      const record = {
        ...page.record,
        completed_at: page.record.completed_at || new Date().toISOString(),
        difficulty_feedback: feedback ?? page.record.difficulty_feedback,
      };
      setPage({ ...page, record });
      setPanel(feedback ? 'done' : 'feedback');
    } catch {
      toast('保存未完成，请重试。');
    } finally {
      unlock();
    }
  }

  function settingsPage(route: '/reading-settings' | '/translation-settings') {
    closeLookup();
    setPanel(null);
    router.push(route);
  }

  const index = page?.sequence.indexOf(id) ?? -1;
  const previous = index > 0 ? page?.sequence[index - 1] : undefined;
  const next = index >= 0 ? page?.sequence[index + 1] : undefined;
  const progress = page?.blocks.length ? (position + 1) / page.blocks.length : 0;
  const back = () => leave(goBack);
  const closePanel = () => { if (!pending.current) setPanel(null); };
  return (
    <View style={[styles.screen, {
      paddingTop: safe.top, paddingBottom: safe.bottom, paddingLeft: safe.left, paddingRight: safe.right,
      backgroundColor: colors.bg,
    }]}>
      <View style={[styles.bar, { borderBottomColor: colors.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="返回" style={styles.icon} disabled={busy}
          onPress={lookup ? closeLookup : back}>
          <ArrowLeft color={colors.accent} size={23} />
        </Pressable>
        <Text numberOfLines={1} style={[styles.header, { color: colors.muted }]}>{page?.article.title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="调整字号" disabled={!page || busy} style={styles.icon}
          onPress={() => { closeLookup(); setPanel('font'); }}>
          <Text style={{ color: colors.accent, fontSize: 17, fontWeight: '600' }}>Aa</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="删除文章" disabled={!page || busy}
          style={styles.icon} onPress={() => void remove()}>
          <Trash2 size={19} color={colors.danger} />
        </Pressable>
        <View style={[styles.progress, { backgroundColor: colors.accent, width: `${progress * 100}%` }]} />
      </View>
      {page ? <>
        <View style={[styles.grow, { backgroundColor: paperColors.bg }]}>
          <ReaderPaper key={[width, fontScale, settings.fontSize].join('/')}
            data={page} blocks={page.blocks} colors={paperColors} fontSize={settings.fontSize}
            position={position} selection={lookup} words={known}
            onPosition={move} onPick={pick} onClear={closeLookup} />
          {lookup && <LookupBox key={`${lookup.block}-${lookup.offset}`}
            lookup={lookup} colors={colors} onClose={closeLookup} onRetry={() => translate(lookup)}
            onSettings={() => settingsPage('/translation-settings')} />}
        </View>
        {saveFailed && (
          <View style={[styles.warning, { borderTopColor: colors.border }]} accessibilityLiveRegion="polite">
            <Text style={{ flex: 1, color: colors.danger }}>进度尚未保存</Text>
            <Button variant="quiet" label="重试保存" disabled={busy} onPress={() => flush()} />
          </View>
        )}
        <View style={[styles.actions, { borderTopColor: colors.border }]}>
          {index >= 0 ? (
            <Pressable style={styles.step} accessibilityRole="button" disabled={!previous || busy}
              onPress={() => changeArticle(previous)}>
              <ChevronLeft color={previous ? colors.accent : colors.muted} size={17} />
              <Text style={{ color: previous ? colors.accent : colors.muted }}>上一篇</Text>
            </Pressable>
          ) : <Button variant="quiet" label="返回列表" disabled={busy} onPress={back} />}
          <View style={styles.grow}>
            <Button disabled={busy} label={page.record.completed_at ? '已读完' : '读完'}
              onPress={() => {
                if (page.record.completed_at) { closeLookup(); setPanel('done'); }
                else void finish();
              }} />
          </View>
          {index >= 0 && (
            <Pressable style={styles.step} accessibilityRole="button" disabled={!next || busy}
              onPress={() => changeArticle(next)}>
              <Text style={{ color: next ? colors.accent : colors.muted }}>下一篇</Text>
              <ChevronRight color={next ? colors.accent : colors.muted} size={17} />
            </Pressable>
          )}
        </View>
        {panel === 'font' && (
          <Sheet title="正文字号" onClose={closePanel}>
            <View style={styles.row}>
              {FONT_SIZES.map(size => (
                <Pressable key={size} accessibilityRole="button" accessibilityLabel={`字号 ${size}`}
                  accessibilityState={{ selected: settings.fontSize === size }}
                  style={[styles.size, { backgroundColor: size === settings.fontSize ? colors.accent : colors.tint }]}
                  onPress={() => saveSettings({ fontSize: size }).catch(report)}>
                  <Text style={{ color: size === settings.fontSize ? colors.onAccent : colors.accent, fontSize: size }}>{size}</Text>
                </Pressable>
              ))}
            </View>
            <Button label="更多阅读设置" variant="quiet" onPress={() => settingsPage('/reading-settings')} />
          </Sheet>
        )}
        {panel === 'feedback' && (
          <Sheet title="这篇文章读起来怎么样？" onClose={closePanel}>
            <CompanionCard
              pose="cheer"
              title="读完一篇啦"
              size={64}
              compact
              lines={[
                { zh: `顺利读完《${page.article.title}》！读起来顺手吗？`, en: 'Another story finished—how did it feel?' },
                { zh: '选个手感评价，能帮你更准确地记录阅读能力哦。', en: 'Your feedback fine-tunes your reading score.' },
              ]}
            />
            <Hint>已记为读完。评价可以帮助你了解当前阅读水平。</Hint>
            <View style={styles.row}>
              {[1, 2, 3].map(value => (
                <Pressable key={value} accessibilityRole="button" disabled={busy} onPress={() => finish(value)}
                  style={[styles.size, { backgroundColor: colors.tint }]}>
                  <Text style={[styles.rating, { color: colors.accent }]}>{feedbackLabels[value]}</Text>
                </Pressable>
              ))}
            </View>
            <Button variant="quiet" disabled={busy} label="跳过评价" onPress={() => setPanel('done')} />
          </Sheet>
        )}
        {panel === 'done' && (
          <Sheet title="已读完" onClose={closePanel}>
            <CompanionCard
              pose="cheer"
              title="阅读打卡完成"
              size={64}
              compact
              lines={[
                { zh: `本次读完 ${page.article.word_count} 词，休息一下或继续下一篇吧！`, en: `${page.article.word_count} words added to your journey.` },
                { zh: '每一段坚持都会慢慢长成你的语感。', en: 'Small steps every day go a long way.' },
              ]}
            />
            <Hint>{page.article.title} · {page.article.word_count} 词</Hint>
            {!!next && <Button label="阅读下一篇" disabled={busy} onPress={() => changeArticle(next)} />}
            <Button variant="secondary" label="返回列表" disabled={busy} onPress={back} />
          </Sheet>
        )}
      </> : (
        <View style={styles.center}>
          {error ? <>
            <Text style={{ color: colors.danger }}>{error}</Text>
            <Button variant="secondary" label="重试" onPress={reload} />
            <Button variant="quiet" label="返回列表" onPress={back} />
          </> : <ActivityIndicator color={colors.accent} />}
        </View>
      )}
    </View>
  );
}

function LookupBox({ lookup, colors, onClose, onRetry, onSettings }: {
  lookup: Definition; colors: Colors; onClose: () => void; onRetry: () => void; onSettings: () => void;
}) {
  return (
    <View style={[styles.lookup, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <View style={styles.row}>
        <Text numberOfLines={1} style={[styles.word, { color: colors.text }]}>{lookup.word || '段落翻译'}</Text>
        {!!lookup.word && <Pressable style={styles.icon} accessibilityRole="button" accessibilityLabel="发音"
          onPress={() => speakWord(lookup.word!)}>
          <Volume2 color={colors.accent} size={21} />
        </Pressable>}
        <Pressable accessibilityRole="button" accessibilityLabel="关闭译文" style={[styles.icon, { marginLeft: 'auto' }]}
          onPress={onClose}>
          <X color={colors.muted} size={22} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.details}>
        <Text selectable style={[styles.sentence, { color: colors.muted }]}>{lookup.sentence}</Text>
        <View accessibilityLiveRegion="polite" style={{ gap: 9 }}>
          {lookup.loading ? <Hint>正在查找…</Hint> : lookup.error ? <>
            <Hint>{lookup.error}</Hint>
            <View style={styles.row}>
              <Button label="重试" variant="quiet" onPress={onRetry} />
              <Button label="翻译设置" variant="quiet" onPress={onSettings} />
            </View>
          </> : <>
            <Text selectable style={[styles.reply, { color: colors.text }]}>{lookup.reply}</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              {lookup.local ? '本机已存' : lookup.word ? '已保存到单词本' : '已暂存译文'}
            </Text>
          </>}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  grow: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 20 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 6, gap: 4, borderBottomWidth: 1 },
  header: { flex: 1, fontSize: 16, fontFamily: 'serif' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  progress: { position: 'absolute', height: 2, left: 0, bottom: -1 },
  warning: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, borderTopWidth: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 12, borderTopWidth: 1 },
  step: { minHeight: 46, minWidth: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  size: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 14, minHeight: 50 },
  rating: { fontWeight: '600', fontSize: 15 },
  lookup: { position: 'absolute', bottom: 0, left: 0, right: 0, maxHeight: '60%', borderTopLeftRadius: 22,
    borderTopRightRadius: 22, paddingTop: 8, paddingHorizontal: 20, borderWidth: 1, elevation: 8 },
  details: { gap: 12, paddingBottom: 20 },
  word: { fontSize: 23, fontWeight: '700', flexShrink: 1, fontFamily: 'serif' },
  sentence: { fontSize: 17, fontFamily: 'serif', fontStyle: 'italic', lineHeight: 25 },
  reply: { fontSize: 16, lineHeight: 25 },
});
