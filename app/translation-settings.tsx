import { useEffect, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { ChevronDown, ChevronUp, Check, X } from 'lucide-react-native';
import { Page, Button, Card, toast, confirmAction } from '@/src/ui';
import { useApp, saveSettings } from '@/src/store';
import { read, write } from '@/src/api';
import {
  clearParagraphs, defaultSentencePrompt, defaultWordPrompt, isModel, serviceUrl,
} from '@/src/cache';
import { DEFAULT_ARTICLE_PROMPTS } from '@/src/data/generate';
import { changeCredential, chat, credentialReference, loadModels } from '@/src/translation';
import { LEVELS, type Level } from '@/src/utils';

type Action = 'save' | 'forget' | 'clear' | 'models' | 'test';

export default function TranslationSettings() {
  const { settings, colors } = useApp();
  const [enabled, setEnabled] = useState(settings.translationEnabled);
  const [address, setAddress] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.aiModel);
  const [word, setWord] = useState(settings.wordPrompt);
  const [sentence, setSentence] = useState(settings.sentencePrompt);
  const [articlePrompts, setArticlePrompts] = useState<Partial<Record<Level, string>>>(
    () => ({ ...settings.articlePrompts }),
  );
  const [promptLevel, setPromptLevel] = useState<Level>('A1');
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [modelPicker, setModelPicker] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [report, setReport] = useState('');
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState<Action | null>(null);
  const working = useRef(false);
  const alive = useRef(false);
  let sameService = false;
  try { sameService = serviceUrl(address) === settings.baseUrl; } catch { /* Editing a partial URL. */ }
  const canUse = !!key.trim() || (hasKey && sameService);
  const muted = { color: colors.muted };
  const input = [styles.input, { borderColor: colors.border, color: colors.text, backgroundColor: colors.bg }];
  const common = {
    editable: !busy, autoCorrect: false, autoCapitalize: 'none' as const, autoComplete: 'off' as const,
    placeholderTextColor: colors.muted, selectionColor: colors.accent,
  };

  useEffect(() => {
    let active = true;
    alive.current = true;
    Promise.all([
      credentialReference(),
      read(cx => cx.get<{ total: number }>('SELECT COUNT(*) AS total FROM paragraph_cache')),
    ]).then(([ref, row]) => {
      if (active) {
        setHasKey(!!ref);
        setCount(row?.total ?? 0);
      }
    }).catch(() => { if (active) setReport('暂时无法读取本机翻译配置。'); });
    return () => { active = false; alive.current = false; };
  }, []);

  async function act(action: Action) {
    if (working.current) return;
    working.current = true;
    setBusy(action);
    setReport('');
    try {
      if (action === 'clear') {
        if (!await confirmAction('清理临时译文', '单词本、原句、文章和进度将保留。', '清理')) return;
        await write(clearParagraphs);
        setCount(0);
        toast('已清除段落译文');
        return;
      }
      if (action === 'forget') {
        if (!await confirmAction('移除密钥', '再次使用在线翻译时需要重新输入密钥。', '移除')) return;
        const removed = await changeCredential(null, ref => saveSettings({}, ref));
        setKey('');
        setHasKey(false);
        toast(removed ? '已移除密钥' : '已停用密钥，但设备未能清除旧凭据。');
        return;
      }
      const baseUrl = serviceUrl(address);
      const aiModel = model.trim();
      const inputKey = key.trim();
      if (action === 'models') {
        const names = await loadModels(baseUrl, inputKey);
        if (!alive.current) return;
        setModels(names);
        setModelPicker(true);
        setReport(`已获取 ${names.length} 个模型，请选择后保存。`);
        return;
      }
      if (aiModel && !isModel(aiModel)) throw new Error('请检查模型名称。');
      if (action === 'test') {
        if (!aiModel) throw new Error('请先选择或填写模型。');
        const text = await chat({
          baseUrl, model: aiModel, system: defaultSentencePrompt,
          message: 'paragraph: Hello, welcome to your reading practice.',
        }, inputKey, () => alive.current);
        setReport('连接成功 · ' + text);
        return;
      }
      if (!sameService && hasKey && !await confirmAction(
        '更换翻译服务', '保存后会清除原服务的密钥。请确认新地址可信。', '更换',
      )) return;
      const cleanedArticlePrompts: Partial<Record<Level, string>> = {};
      for (const lv of LEVELS) {
        const val = articlePrompts[lv]?.trim();
        if (val && val !== DEFAULT_ARTICLE_PROMPTS[lv]) cleanedArticlePrompts[lv] = val;
      }
      const values = {
        baseUrl,
        aiModel,
        translationEnabled: enabled,
        wordPrompt: word.trim(),
        sentencePrompt: sentence.trim(),
        articlePrompts: cleanedArticlePrompts,
      };
      let removed = true;
      if (inputKey || !sameService) {
        const credential = inputKey ? { baseUrl, key: inputKey } : null;
        removed = await changeCredential(credential, ref => saveSettings(values, ref));
        setHasKey(!!credential);
      } else {
        await saveSettings(values);
      }
      setKey('');
      setModel(aiModel);
      setAddress(baseUrl);
      toast(removed ? '已保存翻译设置' : '已保存设置，但设备未能清除旧凭据。');
    } catch (e) {
      const message = e instanceof Error ? e.message : '操作未完成，请重试。';
      if (alive.current) {
        setReport(message);
        toast(message);
      }
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  return (
    <Page title="翻译设置">
      <Card style={styles.stack}>
        <View style={styles.row}>
          <Text style={[styles.title, { color: colors.text }]}>允许按需在线翻译</Text>
          <Switch value={enabled} onValueChange={setEnabled} disabled={!!busy} accessibilityLabel="允许按需在线翻译"
            trackColor={{ true: colors.accent, false: colors.border }} />
        </View>
        <Text style={[styles.hint, muted]}>
          优先使用本机释义。缺少译文时，点词发送该词和原句，点「译」只发送所选段落。服务商可能收费。
        </Text>
      </Card>
      <Card style={styles.stack}>
        <Text style={[styles.label, { color: colors.text }]}>服务地址</Text>
        <TextInput {...common} style={input} accessibilityLabel="服务地址" value={address}
          keyboardType="url" maxLength={500} placeholder="https://api.deepseek.com"
          onChangeText={value => {
            if (key) toast('服务地址已变更，请重新输入密钥');
            setAddress(value); setKey(''); setModels([]); setReport('');
          }} />
        <Text style={[styles.hint, muted]}>
          填写你信任的 OpenAI 兼容 HTTPS 基础地址，按需保留 /v1。请勿在地址里填写密钥。
        </Text>
        <Text style={[styles.label, { color: colors.text }]}>个人密钥</Text>
        <TextInput {...common} style={input} accessibilityLabel="个人密钥" value={key}
          secureTextEntry importantForAutofill="no" maxLength={2048}
          placeholder={sameService && hasKey ? '已保存，留空保持原密钥' : '输入 API Key'}
          onChangeText={value => { setKey(value); setReport(''); }} />
        <Text style={[styles.hint, muted]}>密钥由 Android 密钥库保护，仅用于当前服务，备份时排除。</Text>
        {hasKey && <Button label="移除已存密钥" variant="danger" disabled={!!busy} onPress={() => act('forget')} />}
        <Text style={[styles.label, { color: colors.text }]}>模型名称</Text>
        <TextInput {...common} style={input} accessibilityLabel="模型名称" value={model}
          maxLength={150} placeholder="手动填写，或刷新后选择"
          onChangeText={value => { setModel(value); setReport(''); }} />
        {models.length > 0 && <Button label={`从 ${models.length} 个模型中选择`}
          variant="quiet" disabled={!!busy} onPress={() => setModelPicker(true)} />}
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button label={busy === 'models' ? '刷新中…' : '刷新模型'} variant="secondary"
              disabled={!canUse || !!busy} onPress={() => act('models')} />
          </View>
          <View style={styles.flex}>
            <Button label={busy === 'test' ? '连接中…' : '测试翻译'} variant="secondary"
              disabled={!canUse || !!busy} onPress={() => act('test')} />
          </View>
        </View>
        {report ? <Text accessibilityLiveRegion="polite" style={[styles.hint, muted]}>{report}</Text> : null}
        <Pressable style={styles.row} accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => setExpanded(v => !v)}>
          <Text style={[styles.label, { color: colors.text }]}>自定义提示词</Text>
          {expanded ? <ChevronUp color={colors.muted} size={18} /> : <ChevronDown color={colors.muted} size={18} />}
        </Pressable>
        {expanded && <>
          <Text style={[styles.hint, muted]}>留空使用默认内容。提示词会随请求发送并写入备份，请勿填入密钥。</Text>
          <Text style={[styles.label, { color: colors.text }]}>点词释义</Text>
          <TextInput {...common} multiline maxLength={4000} style={[...input, styles.area]} accessibilityLabel="点词释义"
            value={word} placeholder={defaultWordPrompt} onChangeText={setWord} />
          <Text style={[styles.label, { color: colors.text }]}>段落翻译</Text>
          <TextInput {...common} multiline maxLength={4000} style={[...input, styles.area]} accessibilityLabel="段落翻译"
            value={sentence} placeholder={defaultSentencePrompt} onChangeText={setSentence} />
          <Text style={[styles.label, { color: colors.text, marginTop: 4 }]}>AI 生成短篇（按等级 · 200 词内）</Text>
          <View style={styles.levelRow}>
            {LEVELS.map(lv => {
              const active = lv === promptLevel;
              const customized = !!articlePrompts[lv]?.trim();
              return (
                <Pressable key={lv} accessibilityRole="tab" accessibilityState={{ selected: active }}
                  onPress={() => setPromptLevel(lv)}
                  style={[styles.levelChip, {
                    backgroundColor: active ? colors.accent : colors.bg,
                    borderColor: active ? colors.accent : customized ? colors.accent : colors.border,
                  }]}>
                  <Text style={{
                    fontSize: 12.5,
                    fontWeight: '700',
                    color: active ? colors.onAccent : customized ? colors.accent : colors.text,
                  }}>{lv}{customized ? '·' : ''}</Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput {...common} multiline maxLength={4000} style={[...input, styles.area]}
            accessibilityLabel={`${promptLevel} 文章生成提示词`}
            value={articlePrompts[promptLevel] ?? ''}
            placeholder={DEFAULT_ARTICLE_PROMPTS[promptLevel]}
            onChangeText={value => setArticlePrompts(prev => ({ ...prev, [promptLevel]: value }))} />
        </>}
        <Button label={busy === 'save' ? '保存中…' : '保存翻译设置'} disabled={!!busy} onPress={() => act('save')} />
      </Card>
      <Card style={styles.stack}>
        <Text style={[styles.label, { color: colors.text }]}>临时段落译文 · {count} 条</Text>
        <Text style={[styles.hint, muted]}>清理后保留单词本、文章、进度和设置。</Text>
        <Button variant="quiet" label="清理临时译文" disabled={count === 0 || !!busy} onPress={() => act('clear')} />
      </Card>
      <Modal transparent visible={modelPicker} animationType="fade" onRequestClose={() => setModelPicker(false)}>
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setModelPicker(false)} />
          <View style={[styles.picker, { backgroundColor: colors.card }]}>
            <View style={styles.row}>
              <Text style={[styles.title, { color: colors.text }]}>选择模型</Text>
              <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel="关闭" onPress={() => setModelPicker(false)}>
                <X color={colors.muted} size={22} />
              </Pressable>
            </View>
            <FlatList data={models} keyExtractor={item => item} renderItem={({ item }) => (
              <Pressable accessibilityRole="button" accessibilityState={{ selected: item === model }}
                style={[styles.model, { borderTopColor: colors.border }]}
                onPress={() => { setModel(item); setModelPicker(false); setReport(''); }}>
                <Text style={[styles.title, { color: item === model ? colors.accent : colors.text }]}>{item}</Text>
                {item === model && <Check color={colors.accent} size={20} />}
              </Pressable>
            )} />
          </View>
        </View>
      </Modal>
    </Page>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, minHeight: 42 },
  flex: { flex: 1 },
  title: { flex: 1, fontWeight: '600', fontSize: 16 },
  hint: { fontSize: 14, lineHeight: 22 },
  label: { fontSize: 15, fontWeight: '600' },
  input: { paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderRadius: 12, fontSize: 15 },
  area: { minHeight: 112, textAlignVertical: 'top', lineHeight: 22 },
  levelRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  levelChip: {
    flex: 1,
    minWidth: 44,
    minHeight: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  model: { borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 10,
    minHeight: 52, paddingVertical: 12 },
  overlay: { flex: 1, justifyContent: 'center', backgroundColor: '#0007', padding: 20 },
  picker: { borderRadius: 22, paddingHorizontal: 20, paddingVertical: 12, maxHeight: '80%' },
});
