import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { read, write } from '@/src/api';
import { activeAssessment } from '@/src/data/assessment';
import { exportBackup, parseBackup, replaceDatabase, type Backup } from '@/src/data/backup';
import { migrate } from '@/src/data/database';
import { openDatabase } from '@/src/data/native';
import { pickJson, saveJson } from '@/src/platform';
import { reloadSettings, useApp } from '@/src/store';
import { clearSpeechCache } from '@/src/speech';
import { credentialReference, forgetCredential, speechCredentialReference } from '@/src/translation';
import { Button, Hint, Sheet, confirmAction, toast } from '@/src/ui';
import { formatBytes, formatDate } from '@/src/utils';

function utf8Length(text: string) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) total += 1;
    else if (code < 0x800) total += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        total += 4;
        i += 1;
      } else {
        total += 3;
      }
    } else {
      total += 3;
    }
  }
  return total;
}

export function BackupSheet({ onClose, onRestored }: { onClose: () => void; onRestored?: () => void }) {
  const { colors } = useApp();
  const working = useRef(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [bytes, setBytes] = useState(0);
  const [preview, setPreview] = useState<Backup | null>(null);

  async function run(action: () => Promise<void>, label: string) {
    if (working.current) return;
    working.current = true;
    setBusy(label);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : '操作失败，请重试');
    } finally {
      working.current = false;
      setBusy('');
    }
  }

  async function backup() {
    const content = await read(exportBackup);
    const saved = await saveJson('拾叶阅读-' + formatDate(new Date()) + '.json', content);
    if (saved) {
      toast('备份已导出');
      onClose();
    }
  }

  async function choose() {
    const content = await pickJson();
    if (content === null) return;
    setBusy('正在验证备份…');
    const data = await parseBackup(content);
    const size = utf8Length(content);
    const temp = await openDatabase('leafpick_preview');
    try {
      await migrate(temp, null);
      await temp.write((cx) => replaceDatabase(cx, data));
    } catch {
      throw new Error('备份资料存在重复、失效关联或无法写入。原库已保留。');
    } finally {
      await temp.close();
    }
    setBytes(size);
    setPreview(data);
  }

  async function restore() {
    if (!preview) return;
    const confirmed = await confirmAction(
      '确认恢复备份？',
      '确认用此备份替换本机全部资料和进度？此操作会清除本机的翻译密钥。',
      '确认恢复',
    );
    if (!confirmed) return;
    const oldCredential = await credentialReference().catch(() => null);
    const oldSpeechCredential = await speechCredentialReference().catch(() => null);
    try {
      await write(async (cx) => {
        await replaceDatabase(cx, preview);
        await activeAssessment(cx);
      });
    } catch {
      throw new Error('恢复未完成，原来的资料已保留。请检查存储空间和备份。');
    }
    if (oldCredential) {
      await forgetCredential(oldCredential).catch(() => {});
    }
    if (oldSpeechCredential) {
      await forgetCredential(oldSpeechCredential).catch(() => {});
    }
    clearSpeechCache();
    try {
      await reloadSettings();
      toast('备份已恢复，使用在线翻译或语音前请重新配置密钥');
    } catch {
      toast('已恢复，请重启应用以更新界面');
    }
    onRestored?.();
    onClose();
  }

  function close() {
    if (working.current) return;
    if (preview) {
      setPreview(null);
      setError('');
    } else {
      onClose();
    }
  }

  return (
    <Sheet title={preview ? '核对备份' : '备份与恢复'} onClose={close}>
      <View style={styles.stack}>
        {!preview ? (
          <>
            <Hint>卸载会删除本机资料。请提前把 JSON 备份存到应用以外，妥善保管其中的个人数据。</Hint>
            <Button label="导出备份" disabled={!!busy} onPress={() => run(backup, '正在导出…')} />
            <Button
              label="从文件恢复"
              variant="secondary"
              disabled={!!busy}
              onPress={() => run(choose, '请选择备份…')}
            />
            <Hint>包括文章、题库、合集、测评、阅读记录、单词本和设置。排除翻译密钥和临时段落译文。</Hint>
          </>
        ) : (
          <>
            <Text style={[styles.summaryTitle, { color: colors.text }]}>
              {formatDate(preview.createdAt, { time: true })} 的备份 · {formatBytes(bytes)}
            </Text>
            <Text style={[styles.line, { color: colors.text }]}>
              文章 {preview.counts.articles} 篇 · 分类 {preview.counts.categories} 个 · 合集{' '}
              {preview.counts.collections} 个
            </Text>
            <Text style={[styles.line, { color: colors.text }]}>
              题目 {preview.counts.questions} 道 · 测评 {preview.counts.assessments} 次
            </Text>
            <Text style={[styles.line, { color: colors.text }]}>
              阅读记录 {preview.counts.reading_records} 篇 · 单词 {preview.counts.word_entries} 条
            </Text>
            <Text style={[styles.warning, { color: colors.danger }]}>
              恢复会覆盖本机现有资料，清除临时段落译文和已存密钥。建议先导出当前资料。
            </Text>
            <Button label="确认恢复" disabled={!!busy} onPress={() => run(restore, '正在恢复…')} />
            <Button label="取消" variant="quiet" disabled={!!busy} onPress={close} />
          </>
        )}
        {!!busy && (
          <Text accessibilityLiveRegion="polite" style={[styles.status, { color: colors.muted }]}>
            {busy}
          </Text>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={[styles.warning, { color: colors.danger }]}>
            {error}
          </Text>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  summaryTitle: { fontSize: 16, fontWeight: '700', lineHeight: 24 },
  line: { fontSize: 15, lineHeight: 23 },
  status: { fontSize: 14, lineHeight: 21 },
  warning: { fontSize: 14, lineHeight: 22 },
});
