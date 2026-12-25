import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ScrollView, StyleSheet, Text, View,
  type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance,
} from 'react-native';
import { Leaf } from 'lucide-react-native';
import { type Colors } from '@/src/store';
import type { OpenedArticle } from '@/src/data/reading';
import type { Lookup } from '@/src/cache';
import { type Block, levelLabel, splitTokens } from '@/src/utils';

export type Selection = Lookup & { block: number; offset?: number };
export const wordKey = (word: string, sentence: string) => word.toLowerCase() + ':' + sentence;
export const feedbackLabels = ['', '太简单', '刚刚好', '有点难'];

type LineProps = {
  block: Block;
  fontSize: number;
  colors: Colors;
  words: ReadonlySet<string>;
  active?: number;
  onPick: (target: Selection) => void;
  onClear: () => void;
};

const Paragraph = memo(function Paragraph({ block, fontSize, colors, words, active, onPick, onClear }: LineProps) {
  const tokens = useMemo(() => block.type === 'heading' ? [] : splitTokens(block.text), [block]);
  if (block.type === 'heading') {
    return <Text onPress={onClear} style={[styles.heading, { color: colors.text,
      fontSize: fontSize + 5, lineHeight: Math.round(fontSize * 1.8) }]}>{block.text}</Text>;
  }
  const quote = block.type === 'quote';
  return (
    <Text
      textBreakStrategy="simple" android_hyphenationFrequency="none"
      style={[
        styles.paragraph, { fontSize, lineHeight: Math.round(fontSize * 1.86), color: colors.text },
        quote && styles.quote,
      ]}
      onPress={onClear}
    >
      {tokens.map(token => token.word ? (
        <Text key={token.start} accessibilityRole="button" suppressHighlighting
          style={[
            words.has(wordKey(token.value, token.sentence)) && styles.known,
            active === token.start && { backgroundColor: colors.tint, color: colors.accent },
          ]}
          onPress={event => {
            event.stopPropagation();
            onPick({ word: token.value, sentence: token.sentence, block: block.index, offset: token.start });
          }}
        >{token.value}</Text>
      ) : token.value)}
      {'  '}
      <Text accessibilityRole="button" accessibilityLabel={`翻译第 ${block.index + 1} 段`}
        style={[styles.translate, { color: colors.accent, backgroundColor: colors.tint }]}
        onPress={event => {
          event.stopPropagation();
          onPick({ sentence: block.text, block: block.index });
        }}
      > 译 </Text>
    </Text>
  );
});

type PaperProps = Pick<LineProps, 'fontSize' | 'colors' | 'words' | 'onPick' | 'onClear'> & {
  data: OpenedArticle;
  blocks: Block[];
  position: number;
  selection?: Selection;
  onPosition: (index: number) => void;
};

export function ReaderPaper({
  data: { article, record }, blocks, fontSize, colors, position, words, selection, onPick, onClear, onPosition,
}: PaperProps) {
  const scroll = useRef<ScrollViewInstance>(null);
  const offsets = useRef<number[]>([]);
  const frame = useRef<number | null>(null);
  const initial = useRef(position);
  const dragging = useRef(false);

  // Remeasure the anchor after rotating or changing the text size. The screen
  // keys this component to the font and viewport width, never to a raw offset.
  const align = useCallback(() => {
    if (dragging.current || !initial.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const top = offsets.current[initial.current];
      if (!dragging.current && top !== undefined) {
        scroll.current?.scrollTo({ y: Math.max(0, top - 10), animated: false });
      }
    });
  }, []);
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  function track(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (!dragging.current) return;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (
      blocks.length > 0 &&
      contentSize.height > 0 &&
      contentOffset.y + layoutMeasurement.height >= contentSize.height - 24
    ) {
      onPosition(blocks.length - 1);
      return;
    }
    const y = contentOffset.y + 24;
    let left = 0;
    let right = blocks.length - 1;
    while (left < right) {
      const mid = (left + right + 1) >> 1;
      const top = offsets.current[mid];
      if (top === undefined) return;
      if (top <= y) left = mid;
      else right = mid - 1;
    }
    onPosition(left);
  }

  return (
    <ScrollView ref={scroll} style={styles.paper} contentContainerStyle={styles.content}
      onLayout={align}
      onContentSizeChange={align} scrollEventThrottle={64}
      onScrollBeginDrag={() => { dragging.current = true; }}
      onScroll={track} onScrollEndDrag={track} onMomentumScrollEnd={track}>
      <View style={styles.head}>
        <View style={styles.metadata}>
          <Text style={[styles.badge, { color: colors.accent, backgroundColor: colors.tint }]}>
            {article.cefr_level} · {levelLabel(article.cefr_level)}
          </Text>
          {!!article.categoryName && <Text style={[styles.category, { color: colors.muted }]}>{article.categoryName}</Text>}
          <Text style={{ color: colors.muted, fontSize: 13 }}>{article.word_count} 词</Text>
        </View>
        <Text style={[styles.title, { color: colors.text }]} onPress={onClear}>{article.title}</Text>
        {!!article.summary && <Text style={[styles.summary, { color: colors.muted }]} onPress={onClear}>{article.summary}</Text>}
      </View>
      {blocks.map(block => (
        <View key={block.index} style={[styles.block,
          block.type === 'quote' && { borderLeftColor: colors.accent, borderLeftWidth: 3, paddingLeft: 15 },
        ]} onLayout={event => {
          offsets.current[block.index] = event.nativeEvent.layout.y;
          if (block.index === initial.current) align();
        }}>
          <Paragraph block={block} fontSize={fontSize} colors={colors} words={words}
            active={selection?.block === block.index ? selection.offset : undefined}
            onPick={onPick} onClear={onClear} />
        </View>
      ))}
      <View style={styles.end}>
        <Leaf size={22} color={colors.accent} />
        <Text style={{ color: colors.muted, fontSize: 14 }}>
          {record.completed_at ? '已读完' : '全文完'}
          {record.difficulty_feedback ? ' · ' + feedbackLabels[record.difficulty_feedback] : ''}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  paper: { flex: 1 },
  content: { maxWidth: 780, width: '100%', alignSelf: 'center', paddingHorizontal: 20 },
  head: { gap: 12, paddingTop: 17, paddingBottom: 24 },
  metadata: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  badge: { paddingHorizontal: 9, paddingVertical: 5, fontWeight: '600', borderRadius: 9, fontSize: 13 },
  category: { flexShrink: 1, fontSize: 13 },
  title: { fontFamily: 'serif', fontSize: 30, lineHeight: 37, fontWeight: '700' },
  summary: { fontSize: 15, lineHeight: 24 },
  block: { marginBottom: 19 },
  paragraph: { fontFamily: 'serif' },
  heading: { fontFamily: 'serif', fontWeight: '700', paddingTop: 6 },
  quote: { fontStyle: 'italic' },
  known: { textDecorationLine: 'underline' },
  translate: { fontFamily: 'sans-serif', fontWeight: '600', fontSize: 14 },
  end: { flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', paddingTop: 12, paddingBottom: 28 },
});
