import { getSetting, setSetting, schema, type Cx } from './database';
import { stages, type Ability, type Batch, type ReadingRecord } from './reading';
import { articleFields, articleColumns, questionColumns, questionFields, isAnswer,
  type Category, type Article, type QuestionRow, type Question } from './content';
import { grade, assessmentConfig, type AssessmentRow } from './assessment';
import { isCoverUri, type Collection } from './library';
import { isSpeechEngine, isVoiceId } from './speechConfig';
import type { Settings } from '../store';
import { isModel, serviceUrl, type WordEntry } from '../cache';
import { LEVELS, nowIso } from '../utils';

type Row = Record<string, unknown>;
type BackupTables = {
  categories: Category[];
  articles: Article[];
  collections: Collection[];
  collection_items: { collection_id: number; article_id: number; sort_order: number }[];
  questions: QuestionRow[];
  reading_records: Omit<ReadingRecord, 'session_id' | 'session_seconds' | 'session_clicks'>[];
  abilities: Ability[];
  preferences: { category_id: number }[];
  assessments: AssessmentRow[];
  word_entries: WordEntry[];
};
type Table = keyof BackupTables;
export type Backup = {
  createdAt: string;
  schemaVersion: number;
  tables: BackupTables;
  counts: Record<Table, number>;
  prefs: Partial<Settings>;
  batch: Batch | null;
};

// Table names, column lists and order are owned by the application. Exclude
// ephemeral sessions, cached paragraph translations and device-bound secrets.
const columns = {
  categories: ['id', 'name', 'description', 'sort_order'],
  articles: ['id', ...articleColumns, 'revision'],
  collections: ['id', 'title', 'description', 'category_id', 'cover', 'created_at', 'updated_at'],
  collection_items: ['collection_id', 'article_id', 'sort_order'],
  questions: ['id', ...questionColumns],
  reading_records: [
    'article_id',
    'rec_source',
    'first_read_at',
    'updated_at',
    'read_duration_sec',
    'unknown_word_clicks',
    'completed_at',
    'completed_words',
    'difficulty_feedback',
    'position',
    'anchor',
    'revision',
    'collection_id',
  ],
  abilities: [
    'id',
    'initial_score',
    'current_score',
    'vocab_score',
    'syntax_score',
    'target_offset',
    'last_tested_at',
  ],
  preferences: ['category_id'],
  assessments: [
    'id',
    'snapshot',
    'answers',
    'position',
    'started_at',
    'expires_at',
    'submitted_at',
    'result',
  ],
  word_entries: ['id', 'word', 'sentence', 'reply', 'updated_at'],
} as const satisfies { [K in Table]: readonly (keyof BackupTables[K][number])[] };
const names = Object.keys(columns) as Table[];
const settings = [
  'themeMode',
  'fontSize',
  'readerBg',
  'autoPronounce',
  'translationEnabled',
  'aiModel',
  'baseUrl',
  'wordPrompt',
  'sentencePrompt',
  'articlePrompts',
  'speechEngine',
  'speechBaseUrl',
  'speechVoice',
  'speechModel',
  'speechUseTranslationKey',
  'questionCount',
  'durationMin',
] as const satisfies readonly (keyof Settings)[];

function requireValid(ok: unknown, why = '数据格式有误'): asserts ok {
  if (!ok) throw new Error('无法恢复备份，' + why + '。');
}
function keysOnly(input: unknown, list: readonly string[]): input is Row {
  return !!input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every((key) => list.includes(key));
}
function exact(input: unknown, list: readonly string[]): input is Row {
  return keysOnly(input, list) && Object.keys(input).length === list.length;
}
function text(value: unknown, max: number, empty = false): value is string {
  return typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0);
}
function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function id(value: unknown): value is number {
  return natural(value) && value > 0;
}
function date(value: unknown): value is string {
  return text(value, 30) && Number.isFinite(Date.parse(value));
}
function checkSettings(prefs: unknown) {
  requireValid(keysOnly(prefs, settings), '设置项无效');
  const choices: Record<string, readonly unknown[]> = {
    themeMode: ['light', 'dark', 'auto'],
    fontSize: [15, 16, 18, 20],
    readerBg: ['default', 'bean', 'cream', 'slate', 'mist'],
    autoPronounce: [true, false],
    translationEnabled: [true, false],
  };
  for (const [k, list] of Object.entries(choices))
    if (k in prefs) requireValid(list.includes(prefs[k]), '阅读偏好无效');
  for (const k of ['wordPrompt', 'sentencePrompt'])
    if (k in prefs) requireValid(text(prefs[k], 4000, true), '提示词无效');
  if ('articlePrompts' in prefs) {
    requireValid(keysOnly(prefs.articlePrompts, LEVELS), '文章生成提示词无效');
    for (const value of Object.values(prefs.articlePrompts)) {
      requireValid(text(value, 4000, true), '文章生成提示词无效');
    }
  }
  if ('aiModel' in prefs) requireValid(prefs.aiModel === '' || isModel(prefs.aiModel), '模型名称无效');
  if ('baseUrl' in prefs)
    requireValid(text(prefs.baseUrl, 500) && serviceUrl(prefs.baseUrl) === prefs.baseUrl, '服务地址无效');
  if ('speechEngine' in prefs) requireValid(isSpeechEngine(prefs.speechEngine), '语音引擎无效');
  if ('speechBaseUrl' in prefs)
    requireValid(
      text(prefs.speechBaseUrl, 500) && serviceUrl(prefs.speechBaseUrl) === prefs.speechBaseUrl,
      '语音服务地址无效',
    );
  if ('speechVoice' in prefs) requireValid(prefs.speechVoice === '' || isVoiceId(prefs.speechVoice), '音色名称无效');
  if ('speechModel' in prefs) requireValid(prefs.speechModel === '' || isModel(prefs.speechModel), '语音模型无效');
  if ('speechUseTranslationKey' in prefs)
    requireValid(typeof prefs.speechUseTranslationKey === 'boolean', '语音密钥设置无效');
  assessmentConfig(prefs);
}

// Restore exactly the questions shown at the time, independent of later bank edits.
function checkAssessment(row: Row) {
  requireValid(typeof row.snapshot === 'string' && typeof row.answers === 'string', '试卷缺失');
  const questions: unknown = JSON.parse(row.snapshot);
  const answers: unknown = JSON.parse(row.answers);
  requireValid(
    Array.isArray(questions) &&
      Array.isArray(answers) &&
      questions.length === answers.length &&
      questions.length >= 4 &&
      questions.length <= 60 &&
      natural(row.position) &&
      row.position < questions.length &&
      date(row.started_at) &&
      date(row.expires_at) &&
      Date.parse(row.expires_at) > Date.parse(row.started_at),
    '测评题号或时间无效'
  );
  const seen = new Set<number>();
  for (const q of questions) {
    requireValid(exact(q, columns.questions) && id(q.id) && !seen.has(q.id), '测评题目无效');
    seen.add(q.id);
    const normalized = questionFields(q);
    requireValid(
      normalized.answer === q.answer && normalized.level === q.level && normalized.status === q.status &&
      typeof q.explanation === 'string' && typeof q.context === 'string',
      '测评题目有误'
    );
  }
  requireValid(answers.every((a) => a === null || isAnswer(a)), '测评答案无效');
  if (row.submitted_at === null) {
    requireValid(row.result === null, '未交卷的成绩异常');
  } else {
    requireValid(date(row.submitted_at) && typeof row.result === 'string', '测评成绩或交卷时间有误');
    const result: unknown = JSON.parse(row.result);
    const expected = grade(questions as Question[], answers);
    requireValid(
      exact(result, Object.keys(expected)) &&
        Object.entries(expected).every(([k, value]) => result[k] === value),
      '测评结果与答卷不符'
    );
  }
}
function checkRow(table: Table, r: Row, categories: Pick<Category, 'id' | 'name'>[]) {
  if ('id' in r) requireValid(id(r.id), '资料编号无效');
  if ('status' in r) requireValid(r.status === 0 || r.status === 1, '启用状态无效');
  if ('category_id' in r)
    requireValid(id(r.category_id) || (r.category_id === null && table !== 'preferences'), '分类编号无效');
  if ('updated_at' in r) requireValid(date(r.updated_at), '更新时间无效');
  if ('created_at' in r) requireValid(date(r.created_at), '创建时间无效');
  switch (table) {
    case 'categories':
      requireValid(
        id(r.id) && text(r.name, 60) && text(r.description, 500, true) &&
        natural(r.sort_order) && r.sort_order <= 9999,
        '分类有误'
      );
      categories.push({ id: r.id, name: r.name });
      break;
    case 'articles': {
      const data = articleFields(r, categories);
      requireValid(
        id(r.revision) &&
          text(r.summary, 2000, true) &&
          data.word_count === r.word_count &&
          data.estimated_read_min === r.estimated_read_min &&
          data.cefr_level === r.cefr_level &&
          data.difficulty_score === r.difficulty_score,
        '文章元数据有误'
      );
      break;
    }
    case 'collections':
      requireValid(
        text(r.title, 180) && text(r.description, 2000, true) && isCoverUri(r.cover),
        '合集内容有误'
      );
      break;
    case 'collection_items':
      requireValid(id(r.collection_id) && id(r.article_id) && id(r.sort_order), '合集顺序有误');
      break;
    case 'questions': {
      requireValid(typeof r.options === 'string', '题目选项有误');
      const data = questionFields({ ...r, options: JSON.parse(r.options) });
      requireValid(
        data.answer === r.answer && data.level === r.level &&
        typeof r.context === 'string' && typeof r.explanation === 'string',
        '题目等级或答案有误'
      );
      break;
    }
    case 'reading_records':
      requireValid(
        id(r.article_id) &&
          natural(r.rec_source) && [1, 2, 3].includes(r.rec_source) &&
          date(r.first_read_at) &&
          natural(r.position) &&
          id(r.revision) &&
          (r.collection_id === null || id(r.collection_id)) &&
          text(r.anchor, 250000, true) &&
          natural(r.read_duration_sec) &&
          natural(r.unknown_word_clicks) &&
          (r.difficulty_feedback === null || (natural(r.difficulty_feedback) && [1, 2, 3].includes(r.difficulty_feedback))) &&
          (r.completed_at === null
            ? r.completed_words === null && r.difficulty_feedback === null
            : date(r.completed_at) && id(r.completed_words)),
        '阅读记录有误'
      );
      break;
    case 'abilities':
      requireValid(
        r.id === 1 &&
          stages.some((x) => x.value === r.target_offset) &&
          (r.last_tested_at === null || date(r.last_tested_at)) &&
          [r.current_score, r.initial_score, r.vocab_score, r.syntax_score].every(
            (n) => typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 6
          ),
        '能力记录无效'
      );
      break;
    case 'assessments':
      checkAssessment(r);
      break;
    case 'word_entries':
      requireValid(text(r.word, 250000) && text(r.sentence, 250000) && text(r.reply, 100000), '词条有误');
      break;
  }
}
function checkTables(tables: unknown, counts: unknown): asserts tables is BackupTables {
  requireValid(exact(tables, names) && exact(counts, names), '资料表不全');
  const categories: Pick<Category, 'id' | 'name'>[] = [];
  for (const name of names) {
    const rows = tables[name];
    requireValid(Array.isArray(rows) && rows.length === counts[name], name + ' 条数不符');
    for (const row of rows) {
      requireValid(exact(row, columns[name]), name + ' 字段有误');
      checkRow(name, row, categories);
    }
  }
}
function checkBackup(data: unknown): asserts data is Backup {
  requireValid(
    exact(data, ['createdAt', 'tables', 'prefs', 'batch', 'counts', 'schemaVersion']) &&
      date(data.createdAt),
    '文件结构无效'
  );
  requireValid(data.schemaVersion === schema.length, '数据版本不匹配');
  const { tables, prefs, batch, counts } = data;
  checkSettings(prefs);
  checkTables(tables, counts);
  requireValid(
    tables.abilities.length === 1 && tables.assessments.filter((a) => a.submitted_at === null).length <= 1,
    '学习记录无效'
  );
  if (batch !== null) {
    const ids = new Set(tables.articles.map((a) => a.id));
    requireValid(
      exact(batch, ['stage', 'page', 'ids']) &&
        batch.stage === tables.abilities[0].target_offset &&
        natural(batch.page) &&
        Array.isArray(batch.ids) &&
        batch.page < Math.max(1, Math.ceil(batch.ids.length / 5)) &&
        new Set(batch.ids).size === batch.ids.length &&
        batch.ids.every((a) => ids.has(a)),
      '推荐批次无效'
    );
  }
}
export function validateBackup(data: unknown): Backup {
  checkBackup(data);
  return data;
}

async function checksum(payload: unknown) {
  const text = JSON.stringify(payload);
  // Legacy files hash the UTF-8 JSON in serialized key order. On desktop the
  // SQLite tooling can use Web Crypto without loading a React Native module.
  if (typeof process !== 'undefined' && process.versions?.node && globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  }
  const { digestStringAsync, CryptoDigestAlgorithm } = await import('expo-crypto');
  return (await digestStringAsync(CryptoDigestAlgorithm.SHA256, text)).toLowerCase();
}

export async function exportBackup(cx: Cx): Promise<string> {
  const prefs = await getSetting<Row>(cx, 'user', {});
  const tables: Record<string, Row[]> = {};
  const counts: Record<string, number> = {};
  for (const table of names) {
    const list = columns[table];
    const rows = await cx.all('SELECT ' + list.join(',') + ' FROM ' + table + ' ORDER BY rowid');
    tables[table] = rows.map(row => Object.fromEntries(list.map(k => [k, row[k] ?? null])));
    counts[table] = rows.length;
  }
  const payload = validateBackup({
    createdAt: nowIso(),
    schemaVersion: schema.length,
    tables,
    counts,
    prefs: Object.fromEntries(settings.filter(k => Object.prototype.hasOwnProperty.call(prefs, k)).map(k => [k, prefs[k]])),
    batch: await getSetting<Batch | null>(cx, 'batch', null),
  });
  return JSON.stringify({ format: 'leafpick', version: 1, checksum: await checksum(payload), payload });
}

export async function parseBackup(raw: string): Promise<Backup> {
  let file: unknown;
  try {
    file = JSON.parse(raw);
  } catch {
    throw new Error('无法读取备份，请选择完整的拾叶阅读 JSON 文件。');
  }
  requireValid(keysOnly(file, ['format', 'version', 'checksum', 'payload']) && file.format === 'leafpick', '不是拾叶阅读备份');
  requireValid(file.version === 1, '不支持此备份版本，请检查应用版本');
  requireValid(file.payload && file.checksum === await checksum(file.payload), '文件损坏或已被修改');
  try {
    return validateBackup(file.payload);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError)
      throw new Error('备份中的记录格式有误，无法恢复。');
    throw error;
  }
}

// Both the disposable preview and the real restore must run inside db.write.
// A failed constraint, full storage or process death rolls back the old rows.
export async function replaceDatabase(cx: Cx, data: Backup): Promise<void> {
  validateBackup(data);
  for (const table of names.slice().reverse()) await cx.run('DELETE FROM ' + table);
  await cx.run('DELETE FROM paragraph_cache');
  await cx.run("DELETE FROM settings WHERE key NOT IN ('schema','initialized')");
  for (const table of names) await cx.insert(table, columns[table], data.tables[table]);
  await setSetting(cx, 'user', data.prefs);
  if (data.batch) await setSetting(cx, 'batch', data.batch);
  await setSetting(cx, 'initialized', true);
  requireValid(!(await cx.all('PRAGMA foreign_key_check')).length, '存在失效关联');
  for (const table of names) {
    const row = await cx.get<{ total: number }>('SELECT COUNT(*) AS total FROM ' + table);
    requireValid(row?.total === data.counts[table], table + ' 恢复条数不符');
  }
}
