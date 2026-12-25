import { clamp, nowIso, round2, levelFromScore } from '../utils';
import { activeAssessment } from './assessment';
import { getSetting, setSetting, type Cx } from './database';
import type { Article } from './content';
import type { Block, Level } from '../utils';

export type Stage = { value: number; name: string; levels: Level[] };
export type Batch = { stage: number; ids: number[]; page: number };
export type ArticleSummary = {
  id: number;
  title: string;
  summary: string;
  cefrLevel: Level;
  categoryId: number | null;
  categoryName: string | null;
  difficultyScore: number;
  wordCount: number;
  estimatedReadMin: number;
  status: 0 | 1;
  completedAt: string | null;
  lastRead: string | null;
  duration: number | null;
  clicks: number | null;
  feedback: number | null;
};
export type Progress = {
  id: number;
  token: string;
  seconds: number;
  clicks: number;
  position: number;
  anchor: string;
  revision: number;
};
export type ReadingRecord = {
  article_id: number;
  rec_source: number;
  collection_id: number | null;
  first_read_at: string;
  updated_at: string;
  read_duration_sec: number;
  unknown_word_clicks: number;
  completed_at: string | null;
  completed_words: number | null;
  difficulty_feedback: number | null;
  position: number;
  anchor: string;
  revision: number;
  session_id: string;
  session_seconds: number;
  session_clicks: number;
};
export type OpenedArticle = {
  article: Article & { categoryName: string | null };
  record: ReadingRecord;
  sequence: number[];
};
export type Ability = {
  id: number;
  initial_score: number;
  current_score: number;
  vocab_score: number;
  syntax_score: number;
  target_offset: number;
  last_tested_at: string | null;
};
type Totals = { readCount: number; totalWordsRead: number; duration: number; clicks: number };
export type Stats = Awaited<ReturnType<typeof stats>>;
export type Recommendations = Awaited<ReturnType<typeof recommendations>>;

export const stages: Stage[] = [
  { value: 0, name: '小学', levels: ['A1'] },
  { value: 0.5, name: '初中', levels: ['A2'] },
  { value: 1, name: '高中', levels: ['B1'] },
  { value: 1.5, name: '大学', levels: ['B2'] },
  { value: 2, name: '专业', levels: ['C1', 'C2'] },
];

export const articleSelect = `SELECT a.id,a.title,a.summary,a.cefr_level AS cefrLevel,
 a.category_id AS categoryId,c.name AS categoryName,a.difficulty_score AS difficultyScore,
 a.word_count AS wordCount,a.estimated_read_min AS estimatedReadMin,a.status,r.completed_at AS completedAt,
 r.updated_at AS lastRead,r.read_duration_sec AS duration,r.unknown_word_clicks AS clicks,
 r.difficulty_feedback AS feedback
 FROM articles a LEFT JOIN categories c ON a.category_id=c.id
 LEFT JOIN reading_records r ON a.id=r.article_id`;

export async function stats(cx: Cx) {
  const row = await cx.get<Ability>('SELECT * FROM abilities WHERE id=1');
  const totals =
    await cx.get<Totals>(`SELECT COUNT(completed_at) AS readCount,COALESCE(SUM(completed_words),0) AS totalWordsRead,
    COALESCE(SUM(read_duration_sec),0) AS duration, COALESCE(SUM(unknown_word_clicks),0) AS clicks FROM reading_records`);
  const words = await cx.get<{ count: number }>('SELECT COUNT(*) AS count FROM word_entries');
  if (!row || !totals || !words) throw new Error('无法读取学习统计。');
  return {
    ...totals,
    wordCount: words.count,
    currentScore: row.current_score,
    level: levelFromScore(row.current_score),
    targetOffset: row.target_offset,
    isTested: !!row.last_tested_at,
    lastTestedAt: row.last_tested_at,
    vocabScore: row.vocab_score,
    syntaxScore: row.syntax_score,
    initialScore: row.initial_score,
  };
}

// Profile views may outlive the assessment page. Settle a past deadline and
// read the resulting score in one write transaction.
export async function currentStats(cx: Cx, now = Date.now()) {
  const test = await activeAssessment(cx, now);
  const dueAt = test && !test.submittedAt ? Date.parse(test.expiresAt) : null;
  return { ...(await stats(cx)), dueAt };
}

export async function changePreference(cx: Cx, stage: number, ids: readonly number[]) {
  if (!stages.some((x) => x.value === stage)) throw new Error('请选择推荐档位');
  await cx.run('UPDATE abilities SET target_offset=? WHERE id=1', stage);
  await cx.run('DELETE FROM preferences');
  await cx.insert(
    'preferences',
    ['category_id'],
    [...new Set(ids)].map((category_id) => ({ category_id }))
  );
  await resetBatch(cx);
}
export const resetBatch = (cx: Cx) => cx.run("DELETE FROM settings WHERE key='batch'");

// A round freezes IDs, not the articles. Page numbers on a shrinking unread list
// would skip the sixth item after the first one is completed.
export async function recommendations(cx: Cx, direction = 0) {
  const ability = await stats(cx);
  const stage = stages.find((s) => s.value === ability.targetOffset) || stages[0];
  const selected = (await cx.all<{ category_id: number | null }>('SELECT category_id FROM preferences')).map((p) => p.category_id);
  const items = await cx.all<ArticleSummary>(articleSelect + ' WHERE a.status=1 ORDER BY r.updated_at DESC,a.id');
  const latest = items.find((a) => a.lastRead && !a.completedAt);
  const read = items.filter((a) => a.lastRead);
  const affinity = new Map<number | null, number>();
  for (const a of read) affinity.set(a.categoryId, (affinity.get(a.categoryId) || 0) + 1);
  const weight = (a: ArticleSummary) =>
    Math.min(
      0.9,
      (selected.includes(a.categoryId) ? 0.6 : 0) +
        Math.min(0.35, ((affinity.get(a.categoryId) || 0) / (read.length || 1)) * 0.5)
    );
  const band = items.filter((a) => stage.levels.includes(a.cefrLevel));
  const available = band.filter((a) => !a.completedAt);
  const byId = new Map(available.map((a) => [a.id, a]));
  const order = () =>
    available
      .slice()
      .sort(
        (a, b) =>
          a.difficultyScore - weight(a) * 0.08 - (b.difficultyScore - weight(b) * 0.08) ||
          a.difficultyScore - b.difficultyScore ||
          a.id - b.id
      )
      .map((a) => a.id);
  let batch = await getSetting<Batch | null>(cx, 'batch', null);
  let changed = false;
  if (!batch || batch.stage !== stage.value) {
    batch = { stage: stage.value, ids: order(), page: 0 };
    changed = true;
    direction = 0;
  }
  const slice = (page: number) => batch.ids.slice(page * 5, page * 5 + 5);
  const visible = (page: number) =>
    slice(page)
      .map((id) => byId.get(id))
      .filter((item): item is ArticleSummary => item !== undefined);
  const pageCount = Math.ceil(batch.ids.length / 5);
  if (available.length && (direction || !visible(batch.page).length)) {
    const next = direction || 1;
    let page = batch.page + next;
    while (page >= 0 && page < pageCount && !visible(page).length) page += next;
    if (page < 0 || page >= pageCount) {
      batch.ids = order();
      page = next > 0 ? 0 : Math.max(0, Math.ceil(batch.ids.length / 5) - 1);
    }
    batch.page = page;
    changed = true;
  }
  if (changed) await setSetting(cx, 'batch', batch);
  return {
    stage,
    items: visible(batch.page),
    latest,
    total: available.length,
    all: band.length,
    page: batch.page + 1,
    pages: Math.max(1, Math.ceil(batch.ids.length / 5)),
    sequence: slice(batch.page),
  };
}

export function resolvePosition(
  blocks: readonly Pick<Block, 'text' | 'index'>[],
  record: Pick<ReadingRecord, 'anchor' | 'revision' | 'position'> | null | undefined,
  revision: number
) {
  if (!record?.anchor || !blocks.length) return { index: 0, missing: false };
  if (record.revision === revision && blocks[record.position]?.text === record.anchor)
    return { index: record.position, missing: false };
  const candidates = blocks.filter((b) => b.text === record.anchor);
  candidates.sort((a, b) => Math.abs(a.index - record.position) - Math.abs(b.index - record.position));
  return { index: candidates[0]?.index || 0, missing: !candidates.length };
}

export async function openArticle(
  cx: Cx, id: number, source: number, token: string, collectionId?: number | null
): Promise<OpenedArticle> {
  const article = await cx.get<OpenedArticle['article']>(
    `SELECT a.*,c.name AS categoryName FROM articles a
    LEFT JOIN categories c ON a.category_id=c.id WHERE a.id=? AND a.status=1`,
    id
  );
  if (!article) throw new Error('这篇文章暂时不可读，请返回书库查看。');
  if (source === 0) {
    const previous = await cx.get<Pick<ReadingRecord, 'rec_source' | 'collection_id'>>(
      'SELECT rec_source,collection_id FROM reading_records WHERE article_id=?',
      id
    );
    source = previous?.rec_source || 2;
    collectionId = previous?.collection_id;
  }
  if (
    collectionId &&
    !(await cx.get(
      'SELECT 1 FROM collection_items WHERE article_id=? AND collection_id=?',
      id,
      collectionId
    ))
  ) {
    collectionId = null;
  }
  const now = nowIso();
  await cx.run(
    `INSERT OR IGNORE INTO reading_records(article_id,rec_source,first_read_at,updated_at)
    VALUES(?,?,?,?)`,
    id,
    source,
    now,
    now
  );
  await cx.run(
    `UPDATE reading_records SET updated_at=?, rec_source=?, collection_id=?, session_id=?, session_seconds=0,session_clicks=0
    WHERE article_id=?`,
    now,
    source,
    collectionId || null,
    token,
    id
  );
  const record = await cx.get<ReadingRecord>('SELECT * FROM reading_records WHERE article_id=?', id);
  if (!record) throw new Error('无法打开阅读记录。');
  let sequence: number[] = [];
  if (collectionId) {
    const items = await cx.all<{ id: number }>(
      `SELECT a.id FROM collection_items i JOIN articles a ON i.article_id=a.id
      WHERE i.collection_id=? AND a.status=1 ORDER BY i.sort_order`,
      collectionId
    );
    sequence = items.map((a) => a.id);
  } else if (source === 1) {
    const batch = await getSetting<Batch | null>(cx, 'batch', null);
    if (batch) sequence = batch.ids.slice(batch.page * 5, batch.page * 5 + 5);
  }
  return { article, record, sequence };
}

// The monotonically increasing session totals make a retry safe even if the
// previous COMMIT succeeded and the reader did not receive its acknowledgement.
export async function saveProgress(cx: Cx, { id, token, seconds, clicks, position, anchor, revision }: Progress) {
  const change = await cx.run(
    `UPDATE reading_records SET
    read_duration_sec=read_duration_sec+?-session_seconds,unknown_word_clicks=unknown_word_clicks+?-session_clicks,
    session_seconds=?,session_clicks=?,position=?,anchor=?,revision=?,updated_at=?
    WHERE article_id=? AND session_id=? AND session_seconds<=? AND session_clicks<=?`,
    seconds,
    clicks,
    seconds,
    clicks,
    position,
    anchor,
    revision,
    nowIso(),
    id,
    token,
    seconds,
    clicks
  );
  if (change.changes !== 1) throw new Error('阅读记录已变化，请重新打开文章。');
}

export async function complete(cx: Cx, id: number, feedback: number | null = null) {
  if (feedback !== null && ![1, 2, 3].includes(feedback)) throw new Error('请选择难度');
  const row = await cx.get<Pick<ReadingRecord, 'completed_at' | 'difficulty_feedback'> & { word_count: number }>(
    `SELECT r.completed_at,r.difficulty_feedback,a.word_count FROM reading_records r
    JOIN articles a ON r.article_id=a.id WHERE r.article_id=?`,
    id
  );
  if (!row) throw new Error('阅读记录不存在。');
  const now = nowIso();
  // An earlier deadline must not overwrite a later reading adjustment on restart.
  await activeAssessment(cx, Date.parse(now));
  if (!row.completed_at) {
    await cx.run(
      'UPDATE reading_records SET completed_at=?,completed_words=?,updated_at=? WHERE article_id=?',
      now,
      row.word_count,
      now,
      id
    );
  }
  if (feedback && row.difficulty_feedback == null) {
    const delta = [0, 0.08, 0.02, -0.08][feedback];
    const ability = await cx.get<Pick<Ability, 'current_score'>>('SELECT current_score FROM abilities WHERE id=1');
    if (!ability) throw new Error('无法读取能力分。');
    const score = round2(clamp(ability.current_score + delta, 1, 6));
    await cx.run('UPDATE abilities SET current_score=? WHERE id=1', score);
    await cx.run('UPDATE reading_records SET difficulty_feedback=? WHERE article_id=?', feedback, id);
  }
}
