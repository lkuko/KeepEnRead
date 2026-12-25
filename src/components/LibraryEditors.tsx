import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { ArrowDown, ArrowUp, FileJson, ImagePlus, Pencil, Plus, X } from 'lucide-react-native';
import { read, write } from '@/src/api';
import { collectionCover } from '@/src/components/Art';
import type { Article, Category } from '@/src/data/content';
import {
  importRows, parseImport, removeCategory, saveCategory,
  saveCollection, type CollectionDetail,
} from '@/src/data/library';
import { pickJson } from '@/src/platform';
import { useApp } from '@/src/store';
import { Button, Sheet, confirmAction, toast } from '@/src/ui';
import {
  categoryOptions, Choice, Field, LoadError, styles as s, useEditorJob, useLibraryRequest,
} from './LibraryControls';

type ModalProps = { onClose: () => void };

type CategoryForm = Pick<Category, 'name' | 'description'> & { id?: number; order: string };

export function Categories({ onClose, onSaved }: ModalProps & { onSaved: () => void }) {
  const { categories, colors, reloadCategories } = useApp();
  const { busy, run } = useEditorJob();
  const [form, setForm] = useState<CategoryForm>();
  const initial = useRef<CategoryForm | undefined>(undefined);
  const edit = (category?: Category) => {
    initial.current = {
      id: category?.id, name: category?.name ?? '', description: category?.description ?? '',
      order: String(category?.sort_order ?? categories.length + 1),
    };
    setForm(initial.current);
  };
  const close = () => run(async () => {
    if (!form) return onClose();
    if (JSON.stringify(form) === JSON.stringify(initial.current)
      || await confirmAction('放弃分类修改？', '未保存的内容将丢失。', '放弃')) setForm(undefined);
  });
  const save = (remove = false) => run(async () => {
    if (!form) return;
    const { id, name, description, order } = form;
    if (remove && id) {
      if (!await confirmAction('删除分类？', '确定删除「' + initial.current?.name + '」？', '删除')) return;
      await write(cx => removeCategory(cx, id));
    } else {
      await write(cx => saveCategory(cx, { id, name, description, sort_order: Number(order || 0) }));
    }
    setForm(undefined);
    onSaved();
    await reloadCategories();
    toast(remove ? '已删除分类' : '已保存分类');
  });
  return (
    <Sheet title={!form ? '文章分类' : form.id ? '编辑分类' : '添加分类'} onClose={close}
      footer={
        <View style={s.row}>
          {!!form?.id && <Button label="删除" variant="danger" disabled={busy} onPress={() => save(true)} />}
          <View style={s.grow}>
            <Button label={form ? '保存分类' : '添加分类'} onPress={() => form ? save() : edit()} disabled={busy} />
          </View>
        </View>
      }
    >
      {form ? (
        <View style={s.stack} pointerEvents={busy ? 'none' : 'auto'}>
          <Field label="分类名称" value={form.name} maxLength={60}
            onChangeText={name => setForm({ ...form, name })} />
          <Field label="说明" value={form.description} maxLength={500} rows={3}
            onChangeText={description => setForm({ ...form, description })} />
          <Field label="排列顺序 · 数字越小越靠前" keyboardType="number-pad" maxLength={4}
            value={form.order} onChangeText={order => setForm({ ...form, order })} />
        </View>
      ) : (
        <View>
          {!categories.length && <Text style={{ color: colors.muted }}>还没有分类</Text>}
          {categories.map(c => (
            <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={'编辑分类 ' + c.name}
              onPress={() => edit(c)} style={({ pressed }) => [s.row, {
                borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 12,
                backgroundColor: pressed ? colors.tint : undefined,
              }]}
            >
              <Text style={{ color: colors.muted, minWidth: 22 }}>{c.sort_order}</Text>
              <Text style={[s.body, { color: colors.text }]}>{c.name}</Text>
              <Pencil size={17} color={colors.accent} />
            </Pressable>
          ))}
        </View>
      )}
    </Sheet>
  );
}

type Entry = Pick<Article, 'id' | 'title' | 'status'>;

export function CollectionEditor({ collection, onClose, onSaved }: ModalProps & {
  collection?: CollectionDetail;
  onSaved: (id: number | null) => void;
}) {
  const { colors, categories } = useApp();
  const { busy, run } = useEditorJob();
  const [title, setTitle] = useState(collection?.title ?? '');
  const [category, setCategory] = useState(collection?.category_id ?? 0);
  const [description, setDescription] = useState(collection?.description ?? '');
  const [cover, setCover] = useState(collection?.cover ?? '');
  const [selected, setSelected] = useState<Entry[]>(collection?.articles ?? []);
  const [keyword, setKeyword] = useState('');
  const [limit, setLimit] = useState(20);
  const { result: all, error, reload } = useLibraryRequest(useCallback(() =>
    read(cx => cx.all<Entry>('SELECT id,title,status FROM articles WHERE status=1 ORDER BY title')), []));
  const selectedIds = new Set(selected.map(a => a.id));
  const filter = keyword.trim().toLowerCase();
  const available = all?.filter(a => !selectedIds.has(a.id) && a.title.toLowerCase().includes(filter)) ?? [];
  const move = (index: number, amount: -1 | 1) => {
    const entries = [...selected];
    const [item] = entries.splice(index, 1);
    entries.splice(index + amount, 0, item);
    setSelected(entries);
  };
  const pickCover = () => run(async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [3, 4],
      quality: 0.9,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const ctx = ImageManipulator.manipulate(picked.assets[0].uri, { maxWidth: 640, maxHeight: 860 });
    let rendered: Awaited<ReturnType<typeof ctx.renderAsync>> | undefined;
    try {
      rendered = await ctx.resize({ width: 480 }).renderAsync();
      const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.78, base64: true });
      if (!saved.base64) throw new Error('无法读取所选图片，请重试');
      const uri = 'data:image/jpeg;base64,' + saved.base64;
      if (uri.length > 800000) throw new Error('图片压缩后仍过大，请换一张再试');
      setCover(uri);
    } finally {
      rendered?.release();
      ctx.release();
    }
  });
  const close = () => run(async () => {
    const dirty = title !== (collection?.title ?? '') || category !== (collection?.category_id ?? 0)
      || description !== (collection?.description ?? '') || cover !== (collection?.cover ?? '')
      || selected.length !== (collection?.articles.length ?? 0)
      || selected.some((a, i) => a.id !== collection?.articles[i].id);
    if (!dirty || await confirmAction('放弃合集修改？', '未保存的内容将丢失。', '放弃')) onClose();
  });
  const save = () => run(async () => {
    const id = await write(cx => saveCollection(
      cx, { id: collection?.id, title, description, category_id: category || null, cover },
      selected.map(a => a.id),
    ));
    toast('已保存合集');
    onSaved(id);
  });
  const remove = () => run(async () => {
    if (!collection || !await confirmAction('删除此合集？', '文章和阅读记录会保留。', '删除')) return;
    await write(cx => cx.run('DELETE FROM collections WHERE id=?', collection.id));
    toast('已删除合集');
    onSaved(null);
  });
  return (
    <Sheet title={collection ? '编辑合集' : '新建合集'} onClose={close}
      footer={
        <View style={s.row}>
          {!!collection && <Button label="删除合集" variant="danger" onPress={remove} disabled={busy} />}
          <View style={s.grow}><Button label="保存合集" onPress={save} disabled={busy} /></View>
        </View>
      }
    >
      <View style={s.stack} pointerEvents={busy ? 'none' : 'auto'}>
        <View style={[coverStyles.box, { backgroundColor: colors.bg, borderColor: colors.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="从相册上传合集封面"
            onPress={pickCover}
            style={[coverStyles.preview, { borderColor: colors.border }]}
          >
            <Image
              source={collectionCover(title || '新合集', collection?.id ?? 1, cover)}
              style={coverStyles.image}
              resizeMode="cover"
            />
            <View style={coverStyles.spine} />
          </Pressable>
          <View style={{ flex: 1, gap: 7 }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>
              合集封面{cover ? '（已自定义）' : '（默认配图）'}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 17, color: colors.muted }}>
              从相册选择图片并按 3:4 书封裁剪，自动压缩存入本地。
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={pickCover}
                style={({ pressed }) => [
                  coverStyles.pickBtn,
                  {
                    backgroundColor: colors.tint,
                    borderColor: colors.accent,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <ImagePlus size={15} color={colors.accent} />
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                  {cover ? '更换封面' : '上传封面'}
                </Text>
              </Pressable>
              {!!cover && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => setCover('')}
                  style={({ pressed }) => [
                    coverStyles.resetBtn,
                    { borderColor: colors.border, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text style={{ fontSize: 13, color: colors.muted }}>恢复默认</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
        <Field label="合集名称" value={title} maxLength={180} onChangeText={setTitle} />
        <View style={s.row}>
          <Choice label="分类" value={category} options={categoryOptions(categories)} onSelect={setCategory} />
        </View>
        <Field label="简介" value={description} rows={2} maxLength={2000} onChangeText={setDescription} />
        <Text style={[s.title, { color: colors.text }]}>阅读顺序 · {selected.length} 篇</Text>
        <View>
          {selected.map((a, index) => (
            <View key={a.id} style={[s.row, { gap: 0, paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.border }]}>
              <Text style={[s.body, { color: colors.text }]}>{index + 1}. {a.title}{!a.status && '（草稿）'}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={'上移 ' + a.title}
                disabled={index === 0} style={s.icon} onPress={() => move(index, -1)}>
                <ArrowUp size={19} color={index === 0 ? colors.border : colors.accent} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={'下移 ' + a.title}
                disabled={index === selected.length - 1} style={s.icon} onPress={() => move(index, 1)}>
                <ArrowDown size={19} color={index === selected.length - 1 ? colors.border : colors.accent} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={'移除 ' + a.title} style={s.icon}
                onPress={() => setSelected(selected.filter(item => item.id !== a.id))}>
                <X size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </View>
        <Field search label="添加篇目" placeholder="按标题查找文章" value={keyword}
          onChangeText={value => { setKeyword(value); setLimit(20); }} />
        {error ? <LoadError error={error} reload={reload} /> : !all ? <ActivityIndicator color={colors.accent} /> : (
          <View>
            {available.slice(0, limit).map(a => (
              <Pressable key={a.id} accessibilityRole="button" accessibilityLabel={'添加 ' + a.title}
                style={({ pressed }) => [s.row, { backgroundColor: pressed ? colors.tint : undefined, paddingVertical: 8 }]}
                onPress={() => { setSelected([...selected, a]); setKeyword(''); }}>
                <Plus color={colors.accent} size={19} />
                <Text style={[s.body, { color: colors.text }]}>{a.title}</Text>
              </Pressable>
            ))}
            {!available.length && <Text style={{ color: colors.muted }}>没有更多匹配的文章</Text>}
            {available.length > limit && <Button variant="quiet" label="显示更多" onPress={() => setLimit(limit + 20)} />}
          </View>
        )}
      </View>
    </Sheet>
  );
}

const coverStyles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    padding: 12,
    borderRadius: 15,
    borderWidth: 1,
  },
  preview: {
    width: 66,
    height: 88,
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    borderTopRightRadius: 11,
    borderBottomRightRadius: 11,
    overflow: 'hidden',
    borderWidth: 1,
  },
  image: { width: '100%', height: '100%' },
  spine: { position: 'absolute', top: 0, bottom: 0, left: 6, width: 2, backgroundColor: '#ffffff55' },
  pickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  resetBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
});

const samples = {
  articles: [{ title: 'My day', category: '日常生活', level: 'A1', summary: '上学路上', content: 'I walk to school.' }],
  questions: [{
    type: 'vocab', level: 'A1', prompt: 'apple', context: 'She eats an apple.',
    options: ['苹果', '香蕉', '橙子', '葡萄'], answer: 'A', explanation: 'apple 意为苹果。',
  }],
};

export function ImportRows({ kind, onClose, onSaved }: ModalProps & {
  kind: 'questions' | 'articles'; onSaved: () => void;
}) {
  const { colors } = useApp();
  const { busy, run } = useEditorJob();
  const [input, setInput] = useState('');
  const [sample, setSample] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof importRows>>>();
  const scroll = useRef<ScrollViewInstance>(null);
  const close = () => run(async () => {
    if (!input.trim() || await confirmAction('退出导入？', '当前输入的未导入内容将丢失。', '退出')) onClose();
  });
  const choose = () => run(async () => {
    if (input.trim() && !await confirmAction('替换输入内容？', '选择文件后，当前未导入的内容将被替换。', '选择文件')) return;
    const file = await pickJson();
    if (file === null) return;
    // Avoid feeding multi-megabyte files through Android's editable text layout.
    setCollapsed(file.length > 250000);
    setInput(file.replace(/^\uFEFF/, ''));
    setResult(undefined);
  });
  const submit = () => run(async () => {
    const incoming = parseImport(input.trim());
    const info = await write(cx => importRows(cx, kind, incoming));
    if (!info.errors.length) {
      toast('成功导入 ' + info.count + ' 条');
      onClose();
    } else {
      setSample(false);
      setCollapsed(false);
      setInput(JSON.stringify(info.errors.map(e => e.row), null, 2));
      setResult(info);
      scroll.current?.scrollTo({ y: 0, animated: true });
    }
    if (info.count) onSaved();
  });
  return (
    <Sheet title={kind === 'articles' ? '批量导入文章' : '批量导入题目'} scrollRef={scroll}
      onClose={close}
      footer={<Button label={result ? '重新导入失败项' : '开始导入'}
        onPress={submit} disabled={busy || !input.trim()} />}
    >
      <View style={s.stack}>
        <Text style={[s.label, { color: colors.muted }]}>
          选择 UTF-8 JSON 文件或粘贴数组。{kind === 'questions' ? '每题需有四个选项，正确答案填 A 至 D。' : '分类按已有名称匹配，留空表示未分类。'}
        </Text>
        <Button label="选择文件" variant="secondary" disabled={busy} onPress={choose} />
        <Pressable accessibilityRole="button" style={s.row} onPress={() => setSample(!sample)}>
          <FileJson color={colors.accent} size={18} />
          <Text style={{ color: colors.accent }}>{sample ? '收起格式示例' : '查看格式示例'}</Text>
        </Pressable>
        {sample && <Text selectable style={{ fontFamily: 'monospace', color: colors.text }}>
          {JSON.stringify(samples[kind], null, 2)}
        </Text>}
        {result && (
          <View accessibilityRole="alert" style={{ gap: 6 }}>
            <Text style={{ fontWeight: '700', color: colors.danger }}>
              已导入 {result.count} 条，剩余 {result.errors.length} 条待修正
            </Text>
            <Text style={{ color: colors.muted }}>下方只保留本次失败的条目。修正后可重新导入。</Text>
            {result.errors.slice(0, 20).map(e => (
              <Text key={e.index} style={{ color: colors.danger }}>原第 {e.index + 1} 条 · {e.message}</Text>
            ))}
          </View>
        )}
        {collapsed ? (
          <View style={s.stack}>
            <Text style={[s.label, { color: colors.muted }]}>已读取大文件，可直接导入。若有错误，下方只显示需修正的条目。</Text>
            <Button label="清除文件" variant="quiet" disabled={busy}
              onPress={() => { setInput(''); setCollapsed(false); }} />
          </View>
        ) : (
          <Field accessibilityLabel="JSON 数据" rows={9} placeholder="在这里粘贴 JSON 数组"
            value={input} editable={!busy} onChangeText={setInput} style={{ fontFamily: 'monospace', fontSize: 14 }} />
        )}
      </View>
    </Sheet>
  );
}
