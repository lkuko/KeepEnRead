import { nowIso } from './utils';
import type { Cx } from './data/database';

export type WordEntry = { id: number; word: string; sentence: string; reply: string; updated_at: string };
export type Lookup = { word?: string | null; sentence: string };
export type TranslationSettings = {
  translationEnabled: boolean;
  baseUrl: string;
  aiModel: string;
  wordPrompt?: string;
  sentencePrompt?: string;
};

export async function cached(cx: Cx, { word, sentence }: Lookup) {
  const row = word
    ? await cx.get<{ reply: string }>('SELECT reply FROM word_entries WHERE word=? AND sentence=?', word, sentence)
    : await cx.get<{ reply: string }>('SELECT reply FROM paragraph_cache WHERE text=?', sentence);
  return row?.reply;
}
export async function remember(cx: Cx, { word, sentence }: Lookup, reply: string) {
  if (!reply?.trim()) throw new Error('译文为空，请重试');
  if (word) {
    await cx.run(
      `INSERT INTO word_entries(word,sentence,reply,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(word,sentence) DO UPDATE SET reply=excluded.reply,updated_at=excluded.updated_at`,
      word,
      sentence,
      reply,
      nowIso()
    );
  } else {
    await cx.run(
      'INSERT OR REPLACE INTO paragraph_cache(text,reply,updated_at) VALUES(?,?,?)',
      sentence,
      reply,
      nowIso()
    );
  }
}
export const clearParagraphs = (cx: Cx) => cx.run('DELETE FROM paragraph_cache');
export const defaultWordPrompt =
  '你是一名精于英语教学的词典编辑。我会给出一个单词 word 和它所在的句子 sentence。请结合语境，用最精炼的中文给出该词的释义，格式为“词性. 中文释义”。必要时补充该词在句中的具体含义或常见搭配，不确定时不要臆测，也不要使用“可能、也许”等模糊词。只输出结果本身。';
export const defaultSentencePrompt =
  '你是一名专业英语翻译。请把用户给出的英文段落 paragraph 翻译成自然、准确的简体中文，保持原意与语气，只输出译文，不要解释。';

export function serviceUrl(input: string) {
  const message = '请填写 HTTPS 服务地址，不含账号、密钥、参数或片段';
  const raw = input.trim();
  if (!/^https:\/\/[^/?#\\\s@]+(?:\/|$)/i.test(raw) || /[?#\\\s\u0000-\u001f\u007f]/.test(raw))
    throw new Error(message);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(message);
  }
  if (
    url.protocol !== 'https:' ||
    !url.hostname ||
    url.href.length > 500
  )
    throw new Error(message);
  return url.href.replace(/\/+$/, '');
}
export const isModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,149}$/.test(value);
export function translationRequest(settings: TranslationSettings, { word, sentence }: Lookup) {
  if (!settings.translationEnabled) throw new Error('在线翻译已关闭，已存词义仍可查看。');
  if (!isModel(settings.aiModel)) throw new Error('暂未配置翻译服务，请先设置模型和密钥。');
  return {
    baseUrl: serviceUrl(settings.baseUrl),
    model: settings.aiModel,
    system: word
      ? settings.wordPrompt || defaultWordPrompt
      : settings.sentencePrompt || defaultSentencePrompt,
    message: word ? `word: ${word}\nsentence: ${sentence}` : `paragraph: ${sentence}`,
  };
}
