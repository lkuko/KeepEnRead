import { clamp, levelFromScore, levelValue, round2 } from '../utils';
import { getSetting, type Cx } from './database';
import { isAnswer, type Answer, type Question, type QuestionRow } from './content';
import type { Level } from '../utils';

export type { Question, Answer } from './content';
export type AssessmentConfig = { questionCount: number; durationMin: number };
export type AssessmentResult = ReturnType<typeof grade>;
export type Assessment = {
  id: number;
  startedAt: string;
  expiresAt: string;
  submittedAt: string | null;
  position: number;
  questions: Question[];
  answers: (Answer | null)[];
  result: AssessmentResult | null;
};
export type AnswerUpdate = Pick<Assessment, 'position' | 'answers'> & Partial<Assessment>;
export type AssessmentRow = {
  id: number;
  snapshot: string;
  answers: string;
  position: number;
  started_at: string;
  expires_at: string;
  submitted_at: string | null;
  result: string | null;
};
type GradeQuestion = Pick<Question, 'type' | 'level' | 'answer'>;

function shuffle<T>(list: readonly T[]) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const LEVEL_WEIGHTS = { A1: 0.25, A2: 0.25, B1: 0.25, B2: 0.15, C1: 0.1, C2: 0.05 };

function pickQuestions(count: number, pool: QuestionRow[]): QuestionRow[] {
  if (!pool.length) return [];
  const groups = new Map<Level, QuestionRow[]>();
  for (const question of pool) {
    const existing = groups.get(question.level);
    if (existing) existing.push(question);
    else groups.set(question.level, [question]);
  }
  const levels = [...groups.entries()].sort(([a], [b]) => levelValue(a) - levelValue(b));
  const totalWeight = levels.reduce((sum, [level]) => sum + (LEVEL_WEIGHTS[level] ?? 0.1), 0);
  const allocation = levels.map(([level, questions]) => {
    const exact = (count * (LEVEL_WEIGHTS[level] ?? 0.1)) / totalWeight;
    return {
      questions,
      take: Math.min(Math.floor(exact), questions.length),
      remainder: exact - Math.floor(exact),
    };
  });
  let allocated = allocation.reduce((sum, item) => sum + item.take, 0);
  const byRemainder = [...allocation].sort((a, b) => b.remainder - a.remainder);
  let guard = 0;
  while (allocated < count && guard < 200) {
    const item = byRemainder[guard % byRemainder.length];
    if (item.take < item.questions.length) {
      item.take += 1;
      allocated += 1;
    }
    guard += 1;
    if (byRemainder.every((entry) => entry.take >= entry.questions.length)) break;
  }
  const chosen: QuestionRow[] = [];
  for (const item of allocation) {
    chosen.push(...shuffle(item.questions).slice(0, item.take));
  }
  if (chosen.length < count) {
    const chosenIds = new Set(chosen.map((question) => question.id));
    const rest = shuffle(pool.filter((question) => !chosenIds.has(question.id)));
    chosen.push(...rest.slice(0, count - chosen.length));
  }
  return chosen.sort((a, b) => levelValue(a.level) - levelValue(b.level) || Number(a.id) - Number(b.id));
}

function scoreOf(entries: { question: GradeQuestion; correct: boolean }[]) {
  if (!entries.length) return 1;
  const levelOf = (entry: { question: GradeQuestion }) => levelValue(entry.question.level);
  const weightedTotal = entries.reduce((sum, entry) => sum + levelOf(entry), 0);
  const weightedCorrect = entries.reduce((sum, entry) => sum + (entry.correct ? levelOf(entry) : 0), 0);
  const chance = weightedTotal * 0.25;
  const adjusted = weightedTotal > chance ? (weightedCorrect - chance) / (weightedTotal - chance) : 0;
  return round2(clamp(1.1 + 4.9 * clamp(adjusted, 0, 1), 1, 6));
}

export function assessmentConfig({ questionCount = 24, durationMin = 30 }: Partial<AssessmentConfig> = {}): AssessmentConfig {
  if (!Number.isInteger(questionCount) || questionCount < 4 || questionCount > 60)
    throw new Error('题量须为 4 至 60 的整数');
  if (!Number.isInteger(durationMin) || durationMin < 5 || durationMin > 120)
    throw new Error('限时须为 5 至 120 分钟的整数');
  return { questionCount, durationMin };
}
function unpack(row: AssessmentRow | null): Assessment | null {
  if (!row) return null;
  return {
    id: row.id,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    submittedAt: row.submitted_at,
    position: row.position,
    questions: JSON.parse(row.snapshot),
    answers: JSON.parse(row.answers),
    result: row.result ? JSON.parse(row.result) : null,
  };
}
export function grade(questions: readonly GradeQuestion[], answers: readonly (string | null)[]) {
  const entries = questions.map((question, i) => ({ question, correct: question.answer === answers[i] }));
  const vocabEntries = entries.filter((entry) => entry.question.type === 'vocab');
  const sentenceEntries = entries.filter((entry) => entry.question.type === 'sentence');
  const vocabScore = scoreOf(vocabEntries);
  const syntaxScore = scoreOf(sentenceEntries);
  let total;
  if (vocabEntries.length && sentenceEntries.length) {
    total = round2(clamp(vocabScore * 0.45 + syntaxScore * 0.55, 1, 6));
  } else {
    total = round2(clamp(vocabEntries.length ? vocabScore : syntaxScore, 1, 6));
  }
  return {
    total: entries.length,
    answered: answers.filter(Boolean).length,
    correctCount: entries.filter((e) => e.correct).length,
    level: levelFromScore(total),
    score: total,
    vocabScore,
    syntaxScore,
  };
}

export async function assessmentById(cx: Cx, id: number) {
  const test = unpack(await cx.get<AssessmentRow>('SELECT * FROM assessments WHERE id=?', id));
  if (!test) throw new Error('未找到这次测评');
  return test;
}
export async function submitAssessment(cx: Cx, id: number, now = Date.now()): Promise<Assessment> {
  const test = await assessmentById(cx, id);
  if (test.submittedAt) return test;
  const submittedAt = new Date(Math.min(Date.parse(test.expiresAt), now)).toISOString();
  const result = grade(test.questions, test.answers);
  await cx.run(
    'UPDATE assessments SET result=?,submitted_at=? WHERE id=? AND submitted_at IS NULL',
    JSON.stringify(result),
    submittedAt,
    id
  );
  await cx.run(
    `UPDATE abilities SET initial_score=CASE WHEN last_tested_at IS NULL THEN ? ELSE initial_score END,
    current_score=?,vocab_score=?,syntax_score=?,last_tested_at=? WHERE id=1`,
    result.score,
    result.score,
    result.vocabScore,
    result.syntaxScore,
    submittedAt
  );
  return { ...test, submittedAt, result };
}

export async function activeAssessment(cx: Cx, now = Date.now()): Promise<Assessment | null> {
  const test = unpack(
    await cx.get<AssessmentRow>('SELECT * FROM assessments WHERE submitted_at IS NULL ORDER BY id DESC LIMIT 1')
  );
  if (test && now >= Date.parse(test.expiresAt)) return submitAssessment(cx, test.id, now);
  return test;
}
export async function startAssessment(cx: Cx, now = Date.now()): Promise<Assessment> {
  const test = await activeAssessment(cx, now);
  if (test) return test;
  const { questionCount: count, durationMin } = assessmentConfig(await getSetting(cx, 'user', {}));
  const allQuestions = await cx.all<QuestionRow>('SELECT * FROM questions WHERE status=1 ORDER BY id');
  if (allQuestions.length < 4) throw new Error('至少需要 4 道启用的题目，请先添加或启用题目。');
  const vocab = allQuestions.filter((q) => q.type === 'vocab');
  const sentence = allQuestions.filter((q) => q.type === 'sentence');

  let vocabCount = Math.ceil(count / 2);
  let sentenceCount = count - vocabCount;
  if (!vocab.length) {
    vocabCount = 0;
    sentenceCount = Math.min(count, sentence.length);
  }
  if (!sentence.length) {
    sentenceCount = 0;
    vocabCount = Math.min(count, vocab.length);
  }
  vocabCount = Math.min(vocabCount, vocab.length);
  sentenceCount = Math.min(sentenceCount, sentence.length);
  while (vocabCount + sentenceCount < count) {
    if (vocabCount < vocab.length) vocabCount += 1;
    else if (sentenceCount < sentence.length) sentenceCount += 1;
    else break;
  }

  const picked = [...pickQuestions(vocabCount, vocab), ...pickQuestions(sentenceCount, sentence)];
  const snapshot: Question[] = picked.map((q) => ({ ...q, options: JSON.parse(q.options) }));
  const answers = snapshot.map(() => null);
  const result = await cx.run(
    `INSERT INTO assessments(snapshot,answers,position,started_at,expires_at)
    VALUES(?,?,0,?,?)`,
    JSON.stringify(snapshot),
    JSON.stringify(answers),
    new Date(now).toISOString(),
    new Date(now + durationMin * 60000).toISOString()
  );
  return assessmentById(cx, result.lastId);
}
export async function saveAnswer(cx: Cx, id: number, position: number, choice?: string, now = Date.now()): Promise<AnswerUpdate> {
  const row = await cx.get<Pick<AssessmentRow, 'expires_at' | 'submitted_at' | 'answers'>>(
    'SELECT expires_at,submitted_at,answers FROM assessments WHERE id=?', id
  );
  if (!row) throw new Error('测评不存在');
  if (row.submitted_at || now >= Date.parse(row.expires_at)) return submitAssessment(cx, id, now);
  const answers: (Answer | null)[] = JSON.parse(row.answers);
  if (!Number.isInteger(position) || position < 0 || position >= answers.length)
    throw new Error('无效的题号');
  if (choice !== undefined) {
    if (!isAnswer(choice)) throw new Error('请选择一个有效答案');
    answers[position] = choice;
  }
  await cx.run(
    'UPDATE assessments SET position=?,answers=? WHERE id=? AND submitted_at IS NULL',
    position,
    JSON.stringify(answers),
    id
  );
  return { position, answers };
}
