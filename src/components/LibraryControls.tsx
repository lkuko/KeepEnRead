import { useCallback, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Check, ChevronDown, Search, X } from 'lucide-react-native';
import { useApp } from '@/src/store';
import { Button, Sheet, toast } from '@/src/ui';
import { LEVELS, levelLabel } from '@/src/utils';

export function useLibraryRequest<T>(load: () => Promise<T>, delay = 0) {
  const [cache, setCache] = useState<{ load: typeof load; generation: number; result: T }>();
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const { generation } = useApp();
  useFocusEffect(useCallback(() => {
    let current = true;
    setError('');
    const timer = setTimeout(() => {
      load().then(value => {
        if (current) setCache({ load, generation, result: value });
      }).catch(err => {
        if (current) setError(err instanceof Error ? err.message : '读取失败，请重试');
      });
    }, delay);
    return () => {
      clearTimeout(timer);
      current = false;
    };
  }, [load, delay, revision, generation]));
  const result = cache?.load === load && cache.generation === generation ? cache.result : undefined;
  return { result, error, reload: () => refresh(value => value + 1) };
}

export function Field({ label, rows, search, style, ...props }: TextInputProps & {
  label?: string; rows?: number; search?: boolean;
}) {
  const { colors } = useApp();
  return (
    <View style={{ gap: 7 }}>
      {label && <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>}
      <View style={[styles.choice, {
        paddingVertical: 0, gap: 8, borderColor: colors.border, backgroundColor: colors.card,
      }]}>
        {search && <Search size={19} color={colors.muted} />}
        <TextInput
          accessibilityLabel={label ?? props.placeholder}
          autoCorrect={false}
          autoCapitalize="none"
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          returnKeyType={search ? 'search' : undefined}
          multiline={!!rows}
          style={[{
            color: colors.text, flex: 1, paddingHorizontal: 0, fontSize: 16, paddingVertical: 11,
            minHeight: rows ? rows * 23 + 22 : 44, maxHeight: rows ? 290 : undefined,
            textAlignVertical: rows ? 'top' : 'center',
          }, style]}
          {...props}
        />
        {search && !!props.value && (
          <Pressable accessibilityLabel="清除搜索" accessibilityRole="button" hitSlop={10}
            onPress={() => props.onChangeText?.('')}>
            <X size={18} color={colors.muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

// Lock synchronously, before Android can dispatch a second tap on a save or import button.
export function useEditorJob() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    Keyboard.dismiss();
    try {
      await action();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作未完成，请重试');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

type Option<T> = { value: T; label: string };
export const levelOptions = LEVELS.map(value => ({ value, label: value + ' · ' + levelLabel(value) }));
export const categoryOptions = (items: readonly { id: number; name: string }[], empty = '未分类') => [
  { value: 0, label: empty },
  ...items.map(c => ({ value: c.id, label: c.name })),
];

export function Choice<T extends string | number>({
  label, value, options, onSelect, compact,
}: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onSelect: (value: T) => void;
  compact?: boolean;
}) {
  const { colors } = useApp();
  const [open, setOpen] = useState(false);
  const name = options.find(item => item.value === value)?.label ?? '请选择';
  return (
    <View style={{ gap: 7, flex: 1 }}>
      {!compact && <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + '，' + name}
        onPress={() => { Keyboard.dismiss(); setOpen(true); }}
        style={({ pressed }) => [styles.choice, {
          borderColor: colors.border, backgroundColor: pressed ? colors.tint : colors.card,
        }]}
      >
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, color: colors.text }}>{name}</Text>
        <ChevronDown size={16} color={colors.muted} />
      </Pressable>
      {open && (
        <Sheet title={label} onClose={() => setOpen(false)}>
          {options.map(item => (
            <Pressable key={item.value} accessibilityRole="radio"
              accessibilityState={{ checked: item.value === value }}
              onPress={() => { setOpen(false); onSelect(item.value); }}
              style={({ pressed }) => [styles.row, {
                backgroundColor: pressed ? colors.tint : undefined, paddingHorizontal: 6,
              }]}
            >
              <Text style={{ flex: 1, fontSize: 16, color: item.value === value ? colors.accent : colors.text }}>
                {item.label}
              </Text>
              {item.value === value && <Check color={colors.accent} size={20} />}
            </Pressable>
          ))}
        </Sheet>
      )}
    </View>
  );
}

export function Pager({ page, pages, onPage }: {
  page: number; pages: number; onPage: (page: number) => void;
}) {
  const { colors } = useApp();
  if (pages < 2) return null;
  return (
    <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
      <Button label="上一页" variant="secondary" disabled={page <= 1} onPress={() => onPage(page - 1)} />
      <Text style={{ color: colors.muted }}>{page} / {pages}</Text>
      <Button label="下一页" variant="secondary" disabled={page >= pages} onPress={() => onPage(page + 1)} />
    </View>
  );
}

export function LoadError({ error, reload }: { error: string; reload: () => void }) {
  const { colors } = useApp();
  return (
    <View style={{ gap: 10, paddingVertical: 20 }}>
      <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text>
      <Button label="重新加载" onPress={reload} variant="secondary" />
    </View>
  );
}

export const styles = StyleSheet.create({
  stack: { gap: 14 },
  row: { gap: 10, flexDirection: 'row', alignItems: 'center', minHeight: 46 },
  choice: {
    gap: 4, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 11, minHeight: 46,
  },
  label: { fontSize: 14, lineHeight: 20 },
  body: { flex: 1, fontSize: 16, lineHeight: 23 },
  title: { fontSize: 18, fontWeight: '700', lineHeight: 26 },
  icon: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  grow: { flex: 1 },
});
