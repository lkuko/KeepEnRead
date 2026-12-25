import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, type ScrollViewInstance, Text, View } from 'react-native';
import { Pencil, Power, Trash2 } from 'lucide-react-native';
import { read, write } from '@/src/api';
import type { Answer, Question, QuestionRow, QuestionType } from '@/src/data/content';
import { saveQuestion } from '@/src/data/library';
import { useApp } from '@/src/store';
import { Button, Sheet, confirmAction, toast } from '@/src/ui';
import { Choice, Field, levelOptions, LoadError, Pager, styles as s, useEditorJob, useLibraryRequest } from './LibraryControls';
import { ImportRows } from './LibraryEditors';
import { SwipeGroup, SwipeRow, useSwipeController } from './SwipeRow';

type Row = Pick<QuestionRow, 'id' | 'type' | 'level' | 'status' | 'prompt'>;
type Form = Omit<Question, 'id'> & { id?: number };
const emptyForm: Form = {
  type: 'vocab', level: 'A1', prompt: '', context: '', options: ['', '', '', ''],
  answer: 'A', explanation: '', status: 1,
};
const types = [{ value: 'vocab', label: '词汇' }, { value: 'sentence', label: '句子' }] as const;
const statuses = [{ value: 1, label: '启用' }, { value: 0, label: '停用' }] as const;
const answers = (['A', 'B', 'C', 'D'] as Answer[]).map(value => ({ value, label: value }));
const size = 12;

function questions(keyword: string, type: QuestionType | '', status: number, requested: number) {
  return read(async cx => {
    const clauses = ['instr(lower(prompt || char(32) || context), lower(?)) > 0'];
    const values: (string | number)[] = [keyword.trim()];
    if (type) {
      clauses.push('type=?');
      values.push(type);
    }
    if (status !== -1) {
      clauses.push('status=?');
      values.push(status);
    }
    const where = ' FROM questions WHERE ' + clauses.join(' AND ');
    const total = (await cx.get<{ n: number }>('SELECT COUNT(*) AS n' + where, ...values))?.n ?? 0;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(requested, pages);
    const items = await cx.all<Row>(
      'SELECT id,type,level,status,substr(prompt,1,180) AS prompt' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?',
      ...values, size, (page - 1) * size,
    );
    return { items, page, pages, total };
  });
}

export function QuestionBank({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { colors } = useApp();
  const { busy, run } = useEditorJob();
  const scroll = useRef<ScrollViewInstance>(null);
  const swipe = useSwipeController();
  const [importing, setImporting] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [type, setType] = useState<QuestionType | ''>('');
  const [status, setStatus] = useState(-1);
  const [page, setPage] = useState(1);
  const { result, error, reload } = useLibraryRequest(
    useCallback(() => questions(keyword, type, status, page), [keyword, type, status, page]),
    keyword ? 150 : 0,
  );
  const [form, setForm] = useState<Form>();
  const initial = useRef<Form | undefined>(undefined);

  const top = (next = 1) => {
    setPage(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const edit = (id?: number) => run(async () => {
    if (id) {
      const row = await read(cx => cx.get<QuestionRow>('SELECT * FROM questions WHERE id=?', id));
      if (!row) throw new Error('未找到题目');
      initial.current = { ...row, options: JSON.parse(row.options) };
    } else initial.current = emptyForm;
    setForm(initial.current);
  });
  const close = () => run(async () => {
    if (!form) return onClose();
    if (JSON.stringify(form) === JSON.stringify(initial.current)
      || await confirmAction('放弃题目修改？', '未保存的内容将丢失。', '放弃')) setForm(undefined);
  });
  const update = (firstPage = false) => {
    setForm(undefined);
    if (firstPage) top();
    reload();
    onSaved();
  };
  const save = (remove = false) => run(async () => {
    if (!form) return;
    const id = form.id;
    if (id && remove) {
      if (!await confirmAction('删除题目？', '已开始的测评和历史回顾会保留原题。', '删除')) return;
      await write(cx => cx.run('DELETE FROM questions WHERE id=?', id));
    } else {
      await write(cx => saveQuestion(cx, form));
    }
    toast(remove ? '题目已删除' : '题目已保存');
    update(!id);
  });

  const toggleRow = (row: Row) => run(async () => {
    const next = row.status ? 0 : 1;
    await write(cx => cx.run('UPDATE questions SET status=? WHERE id=?', next, row.id));
    toast(next ? '已启用题目' : '已停用题目');
    reload();
    onSaved();
  });
  const deleteRow = (row: Row) => run(async () => {
    if (!await confirmAction('删除题目？', '已开始的测评和历史回顾会保留原题。', '删除')) return;
    await write(cx => cx.run('DELETE FROM questions WHERE id=?', row.id));
    toast('题目已删除');
    reload();
    onSaved();
  });

  if (importing) return (
    <ImportRows kind="questions" onClose={() => setImporting(false)} onSaved={() => update(true)} />
  );
  if (form) return (
    <Sheet key="edit" title={form.id ? '编辑题目' : '添加题目'} onClose={close}
      footer={
        <View style={s.row}>
          {!!form.id && <Button label="删除题目" variant="danger" onPress={() => save(true)} disabled={busy} />}
          <View style={s.grow}><Button label="保存题目" onPress={() => save()} disabled={busy} /></View>
        </View>
      }
    >
      <View style={s.stack} pointerEvents={busy ? 'none' : 'auto'}>
        <View style={s.row}>
          <Choice label="题型" options={types} value={form.type} onSelect={type => setForm({ ...form, type })} />
          <Choice label="等级" options={levelOptions} value={form.level} onSelect={level => setForm({ ...form, level })} />
        </View>
        <Field label={form.type === 'vocab' ? '单词' : '英文句子'} maxLength={4000}
          rows={form.type === 'sentence' ? 3 : undefined} value={form.prompt}
          onChangeText={prompt => setForm({ ...form, prompt })} />
        <Field label={form.type === 'vocab' ? '语境句（包含该单词）' : '语境（选填）'}
          maxLength={8000} rows={2} value={form.context} onChangeText={context => setForm({ ...form, context })} />
        {form.options.map((option, i) => (
          <Field key={i} label={'选项 ' + answers[i].label} value={option} maxLength={2000}
            onChangeText={value => setForm({ ...form, options: form.options.map((v, j) => i === j ? value : v) })} />
        ))}
        <View style={s.row}>
          <Choice label="正确答案" value={form.answer} options={answers} onSelect={answer => setForm({ ...form, answer })} />
          <Choice label="状态" value={form.status} options={statuses} onSelect={status => setForm({ ...form, status })} />
        </View>
        <Field label="解析" value={form.explanation} maxLength={8000} rows={3}
          onChangeText={explanation => setForm({ ...form, explanation })} />
      </View>
    </Sheet>
  );

  return (
    <Sheet key="list" title="本机题库" onClose={close} scrollRef={scroll}
      footer={
        <View style={s.row}>
          <View style={s.grow}><Button label="批量导入题目" variant="secondary" onPress={() => setImporting(true)} disabled={busy} /></View>
          <View style={s.grow}><Button label="添加题目" onPress={() => edit()} disabled={busy} /></View>
        </View>
      }
    >
      <View style={s.stack}>
        <Field search placeholder="查找题目或语境" value={keyword}
          onChangeText={text => { setKeyword(text); setPage(1); }} />
        <View style={s.row}>
          <Choice<QuestionType | ''> compact label="筛选题型" options={[{ value: '', label: '全部题型' }, ...types]}
            value={type} onSelect={value => { setType(value); top(); }} />
          <Choice compact label="题目状态" options={[{ value: -1, label: '全部状态' }, ...statuses]}
            value={status} onSelect={value => { setStatus(value); top(); }} />
          {!!result && <Text style={{ color: colors.muted }}>{result.total} 题</Text>}
        </View>
        {error ? <LoadError error={error} reload={reload} /> : !result ? <ActivityIndicator color={colors.accent} /> : (
          <SwipeGroup controller={swipe}>
            <View style={{ gap: 8 }}>
              {!result.total && <Text style={{ color: colors.muted, paddingVertical: 16 }}>
                {keyword || type || status !== -1 ? '没有符合条件的题目' : '暂无题目，可添加或批量导入'}
              </Text>}
              {result.items.map(row => (
                <SwipeRow
                  key={row.id}
                  id={`q-${row.id}`}
                  disabled={busy}
                  radius={12}
                  actions={[
                    {
                      key: 'toggle',
                      label: row.status ? '停用' : '启用',
                      color: row.status ? colors.muted : colors.accent,
                      textColor: row.status ? '#ffffff' : colors.onAccent,
                      icon: <Power size={15} color={row.status ? '#ffffff' : colors.onAccent} />,
                      onPress: () => toggleRow(row),
                    },
                    {
                      key: 'delete',
                      label: '删除',
                      color: colors.danger,
                      icon: <Trash2 size={15} color="#ffffff" />,
                      onPress: () => deleteRow(row),
                    },
                  ]}
                >
                  <Pressable onPress={() => edit(row.id)} disabled={busy}
                    accessibilityRole="button" accessibilityLabel={'编辑题目 ' + row.prompt}
                    style={({ pressed }) => [s.row, {
                      borderWidth: 1, borderColor: colors.border, borderRadius: 12,
                      paddingVertical: 10, paddingHorizontal: 12,
                      backgroundColor: pressed ? colors.tint : colors.card,
                    }]}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={{ color: row.status ? colors.muted : colors.danger, fontSize: 12 }}>
                        {row.level} · {row.type === 'vocab' ? '词汇' : '句子'} · {row.status ? '启用' : '已停用'}
                      </Text>
                      <Text style={{ color: colors.text, fontSize: 15, lineHeight: 21 }} numberOfLines={2}>{row.prompt}</Text>
                    </View>
                    <Pencil size={16} color={colors.accent} />
                  </Pressable>
                </SwipeRow>
              ))}
              <Pager page={result.page} pages={result.pages} onPage={p => { swipe.closeAll(); top(p); }} />
            </View>
          </SwipeGroup>
        )}
      </View>
    </Sheet>
  );
}
