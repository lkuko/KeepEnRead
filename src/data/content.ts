import { clamp, round2, wordCount, isLevel, parseArticleBlocks, type Level } from '../utils';

export type Category = { id: number; name: string; description: string; sort_order: number };
export type Article = ReturnType<typeof articleFields> & {
  id: number;
  revision: number;
  created_at: string;
  updated_at: string;
};
export type QuestionType = 'vocab' | 'sentence';
export type Answer = 'A' | 'B' | 'C' | 'D';
export type QuestionRow = {
  id: number;
  type: QuestionType;
  level: Level;
  prompt: string;
  context: string;
  options: string;
  answer: Answer;
  explanation: string;
  status: 0 | 1;
};
export type Question = Omit<QuestionRow, 'options'> & { options: string[] };

export function isAnswer(value: unknown): value is Answer {
  return value === 'A' || value === 'B' || value === 'C' || value === 'D';
}

function requireObject(input: unknown): asserts input is Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('此项须为对象');
}

const LEVEL_BASE = { A1: 1.35, A2: 2.35, B1: 3.35, B2: 4.35, C1: 5.35, C2: 5.9 };

function estimateDifficulty(content: string, level: Level) {
  const base = LEVEL_BASE[level] ?? 1.5;
  const text = String(content || '').replace(/^#.*$/gm, '');
  const sentences = text
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const words = wordCount(text);
  const avgSentence = sentences.length ? words / sentences.length : 12;
  const longWords = (text.match(/\b[A-Za-z]{9,}\b/g) || []).length;
  const ratio = words ? longWords / words : 0;
  const delta = clamp((avgSentence - 14) * 0.025 + ratio * 2.2, -0.35, 0.5);
  return round2(clamp(base + delta, 1.05, 5.95));
}

export function clean(value: unknown, label: string, max: number, required = true) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || (required && !value.trim())) throw new Error(`请填写${label}`);
  if (value.length > max) throw new Error(`${label}最多 ${max} 个字符`);
  return value.trim();
}

function active(value: unknown): 0 | 1 {
  if (value == null || value === 1 || value === '1' || value === true) return 1;
  if (value === 0 || value === '0' || value === false) return 0;
  throw new Error('状态应为 1 或 0');
}
function checkLevel(value: unknown): Level {
  const level = String(value ?? 'A1').toUpperCase();
  if (!isLevel(level)) throw new Error('等级须在 A1 到 C2 之间');
  return level;
}

export function articleFields(raw: unknown, categories: Pick<Category, 'name' | 'id'>[]) {
  requireObject(raw);
  const title = clean(raw.title, '标题', 240);
  const content = clean(raw.content, '正文', 250000);
  const summary = clean(raw.summary, '简介', 2000, false);
  const level = checkLevel(raw.cefrLevel ?? raw.level ?? raw.cefr_level);
  const rawCategory = raw.categoryId ?? raw.category_id;
  let categoryId = rawCategory == null || rawCategory === '' ? null : Number(rawCategory);
  if (raw.category) {
    const found = categories.find((c) => c.name === String(raw.category).trim());
    if (!found) throw new Error('分类不存在，请先添加该分类');
    categoryId = found.id;
  }
  if (
    categoryId != null &&
    (!Number.isSafeInteger(categoryId) || !categories.some((c) => c.id === categoryId))
  )
    throw new Error('分类不存在');
  const count = wordCount(content.replace(/^#\s+.*\r?\n?/m, ''));
  if (!count || !parseArticleBlocks(content).length || !/[A-Za-z]/.test(content.replace(/^#\s+.*$/gm, '')))
    throw new Error('正文需要包含英文内容');
  const score = raw.difficultyScore ?? raw.difficulty_score;
  const value = score === '' || score == null ? estimateDifficulty(content, level) : Number(score);
  if (!Number.isFinite(value) || value < 0 || value > 6) throw new Error('难度值应在 0 到 6 之间');
  return {
    title,
    summary,
    content,
    category_id: categoryId,
    cefr_level: level,
    difficulty_score: round2(value),
    word_count: count,
    estimated_read_min: Math.max(1, Math.ceil(count / 30)),
    status: active(raw.status),
  };
}

export function questionFields(raw: unknown): Omit<QuestionRow, 'id'> {
  requireObject(raw);
  if (raw.type !== 'vocab' && raw.type !== 'sentence') throw new Error('题型须为 vocab 或 sentence');
  const level = checkLevel(raw.level);
  if (!Array.isArray(raw.options) || raw.options.length !== 4) throw new Error('须提供 4 个选项');
  const options = raw.options.map((item) => clean(item, '选项', 2000));
  const answer = String(raw.answer || '')
    .trim()
    .toUpperCase();
  if (!isAnswer(answer)) throw new Error('正确答案须为 A、B、C 或 D');
  return {
    type: raw.type,
    level,
    prompt: clean(raw.prompt, '题目', 4000),
    context: clean(raw.context, '语境', 8000, false),
    options: JSON.stringify(options),
    answer,
    explanation: clean(raw.explanation, '解析', 8000, false),
    status: active(raw.status),
  };
}

export const articleColumns = [
  'category_id',
  'title',
  'summary',
  'content',
  'cefr_level',
  'difficulty_score',
  'word_count',
  'estimated_read_min',
  'status',
  'created_at',
  'updated_at',
] as const;
export const questionColumns = [
  'type',
  'level',
  'prompt',
  'context',
  'options',
  'answer',
  'explanation',
  'status',
] as const;
