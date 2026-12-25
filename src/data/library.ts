import { articleFields, articleColumns, questionFields, questionColumns, clean } from './content';
import { articleSelect, resetBatch, type ArticleSummary } from './reading';
import { nowIso } from '../utils';
import type { Cx, SqlValue } from './database';
import type { Article, Category } from './content';

export type Collection = {
  id: number;
  title: string;
  description: string;
  category_id: number | null;
  cover: string;
  created_at: string;
  updated_at: string;
};
export type CollectionSummary = Collection & { categoryName: string | null; total: number; finished: number };
export type CollectionDetail = Collection & { articles: ArticleSummary[] };
export type ImportError = { index: number; message: string; row: unknown };
export type ArticleFilter = {
  keyword?: string;
  categoryId?: number | string | null;
  level?: string;
  drafts?: boolean;
  page?: number;
  size?: number;
};
type CategoryInput = {
  id?: number | null;
  name: string;
  description?: string;
  sort_order?: number | string;
};
type CollectionInput = {
  id?: number | null;
  title: string;
  description?: string;
  category_id?: number | string | null;
  cover?: string | null;
};

const COVER_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const COVER_MAX = 800000;

export function isCoverUri(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= COVER_MAX &&
    (value === '' || COVER_PATTERN.test(value))
  );
}

function editId(raw: object): number | undefined {
  if (!('id' in raw) || raw.id == null || raw.id === 0) return undefined;
  if (typeof raw.id !== 'number' || !Number.isSafeInteger(raw.id) || raw.id < 1)
    throw new Error('无效的资料编号');
  return raw.id;
}

export async function listArticles(
  cx: Cx,
  { keyword = '', categoryId = '', level = '', drafts = false, page = 1, size = 12 }: ArticleFilter = {}
) {
  const filters = ['a.status=?'],
    args: SqlValue[] = [drafts ? 0 : 1];
  if (keyword.trim()) {
    filters.push('(instr(lower(a.title),lower(?))>0 OR instr(lower(a.summary),lower(?))>0)');
    args.push(keyword.trim(), keyword.trim());
  }
  if (categoryId) {
    filters.push('a.category_id=?');
    args.push(Number(categoryId));
  }
  if (level) {
    filters.push('a.cefr_level=?');
    args.push(level);
  }
  const where = ' WHERE ' + filters.join(' AND ');
  const total = (await cx.get<{ total: number }>('SELECT COUNT(*) AS total FROM articles a' + where, ...args))?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(pages, Math.max(1, page));
  const items = await cx.all<ArticleSummary>(
    articleSelect + where + ' ORDER BY a.updated_at DESC,a.id DESC LIMIT ? OFFSET ?',
    ...args,
    size,
    (current - 1) * size
  );
  return { items, total, pages, page: current };
}

export async function saveArticle(cx: Cx, raw: object) {
  const data = articleFields(raw, await cx.all<Pick<Category, 'name' | 'id'>>('SELECT id,name FROM categories'));
  const now = nowIso();
  let id = editId(raw);
  if (id) {
    const old = await cx.get<Article>('SELECT * FROM articles WHERE id=?', id);
    if (!old) throw new Error('文章已不存在');
    const keys = Object.keys(data) as (keyof typeof data)[];
    await cx.run(
      `UPDATE articles SET ${keys.map((k) => k + '=?').join(',')},updated_at=?,revision=revision+? WHERE id=?`,
      ...keys.map((k) => data[k]),
      now,
      old.content === data.content ? 0 : 1,
      id
    );
    if (
      old.status !== data.status ||
      old.cefr_level !== data.cefr_level ||
      old.category_id !== data.category_id ||
      old.difficulty_score !== data.difficulty_score
    )
      await resetBatch(cx);
  } else {
    const fields = { ...data, created_at: now, updated_at: now };
    const result = await cx.run(
      `INSERT INTO articles(${articleColumns}) VALUES (${articleColumns.map(() => '?')})`,
      ...articleColumns.map((k) => fields[k])
    );
    id = result.lastId;
    if (data.status) await resetBatch(cx);
  }
  return { id, status: data.status };
}

export async function removeArticle(cx: Cx, id: number) {
  const record = await cx.get('SELECT article_id FROM reading_records WHERE article_id=?', id);
  if (record) {
    await cx.run('UPDATE articles SET status=0,updated_at=? WHERE id=?', nowIso(), id);
  } else {
    await cx.run('DELETE FROM articles WHERE id=?', id);
  }
  await resetBatch(cx);
  return record ? '已转为草稿，阅读记录保留' : '已删除文章';
}

export async function publishArticle(cx: Cx, id: number) {
  await cx.run('UPDATE articles SET status=1,updated_at=? WHERE id=?', nowIso(), id);
  await resetBatch(cx);
}

export async function purgeArticle(cx: Cx, id: number) {
  await cx.run('DELETE FROM reading_records WHERE article_id=?', id);
  await cx.run('DELETE FROM articles WHERE id=?', id);
  await resetBatch(cx);
}

export async function saveCategory(cx: Cx, { id, name, description, sort_order }: CategoryInput) {
  const label = clean(name, '分类名称', 60);
  const desc = clean(description, '说明', 500, false);
  if (await cx.get('SELECT id FROM categories WHERE name=? AND id<>?', label, id || 0))
    throw new Error('已有同名分类');
  const order = Number(sort_order || 0);
  if (!Number.isSafeInteger(order) || order < 0 || order > 9999)
    throw new Error('排序请填写 0 至 9999 的整数');
  if (id)
    await cx.run(
      'UPDATE categories SET name=?,description=?,sort_order=? WHERE id=?',
      label,
      desc,
      order,
      id
    );
  else
    await cx.run('INSERT INTO categories(name,description,sort_order) VALUES(?,?,?)', label, desc, order);
}
export async function removeCategory(cx: Cx, id: number) {
  if (
    (await cx.get('SELECT id FROM articles WHERE category_id=? LIMIT 1', id)) ||
    (await cx.get('SELECT id FROM collections WHERE category_id=? LIMIT 1', id))
  ) {
    throw new Error('该分类仍有关联的文章、草稿或合集，请先调整分类。');
  }
  await cx.run('DELETE FROM categories WHERE id=?', id);
}
export async function listCollections(cx: Cx, keyword = '', category: string | number | null = '') {
  return cx.all<CollectionSummary>(
    `SELECT c.*,cat.name AS categoryName,COUNT(a.id) AS total,COUNT(r.completed_at) AS finished
    FROM collections c LEFT JOIN categories cat ON cat.id=c.category_id
    LEFT JOIN collection_items i ON c.id=i.collection_id
    LEFT JOIN articles a ON a.id=i.article_id AND a.status=1
    LEFT JOIN reading_records r ON r.article_id=a.id
    WHERE (instr(lower(c.title),lower(?))>0 OR instr(lower(c.description),lower(?))>0) AND (?=0 OR c.category_id=?)
    GROUP BY c.id ORDER BY c.updated_at DESC,c.id`,
    keyword.trim(),
    keyword.trim(),
    Number(category),
    Number(category)
  );
}
export async function collectionDetail(cx: Cx, id: number): Promise<CollectionDetail> {
  const row = await cx.get<Collection>('SELECT * FROM collections WHERE id=?', id);
  if (!row) throw new Error('合集不存在');
  const articles = await cx.all<ArticleSummary>(
    articleSelect +
      ` JOIN collection_items ci ON ci.article_id=a.id
    WHERE ci.collection_id=? ORDER BY ci.sort_order`,
    id
  );
  return { ...row, articles };
}
export async function saveCollection(cx: Cx, raw: CollectionInput, ids: readonly number[]) {
  const title = clean(raw.title, '合集名称', 180);
  const desc = clean(raw.description, '简介', 2000, false);
  const cover = raw.cover == null ? '' : String(raw.cover).trim();
  if (!isCoverUri(cover)) throw new Error('封面图片格式无效或体积过大');
  const now = nowIso(),
    category = Number(raw.category_id) || null;
  let id = raw.id;
  if (id) {
    await cx.run(
      'UPDATE collections SET title=?,description=?,category_id=?,cover=?,updated_at=? WHERE id=?',
      title,
      desc,
      category,
      cover,
      now,
      id
    );
    await cx.run('DELETE FROM collection_items WHERE collection_id=?', id);
  } else {
    id = (
      await cx.run(
        'INSERT INTO collections(title,description,category_id,cover,created_at,updated_at) VALUES(?,?,?,?,?,?)',
        title,
        desc,
        category,
        cover,
        now,
        now
      )
    ).lastId;
  }
  await cx.insert(
    'collection_items',
    ['collection_id', 'article_id', 'sort_order'],
    [...new Set(ids)].map((article_id, index) => ({ collection_id: id, article_id, sort_order: index + 1 }))
  );
  return id;
}
export async function saveQuestion(cx: Cx, raw: object) {
  const entry = questionFields(raw);
  const id = editId(raw);
  if (id) {
    await cx.run(
      `UPDATE questions SET ${questionColumns.map((k) => k + '=?').join(',')} WHERE id=?`,
      ...questionColumns.map((k) => entry[k]),
      id
    );
  } else await cx.insert('questions', questionColumns, [entry]);
}

export function parseImport(text: string): unknown[] {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('无法解析 JSON，请检查引号和逗号。');
  }
  const rows = input && typeof input === 'object' && 'items' in input ? input.items : input;
  if (!Array.isArray(rows) || !rows.length) throw new Error('请提供非空的 JSON 数组');
  return rows;
}

export async function importRows(cx: Cx, kind: 'articles' | 'questions', input: readonly unknown[]) {
  const errors: ImportError[] = [];
  const valid: (ReturnType<typeof articleFields> & { created_at: string; updated_at: string } | ReturnType<typeof questionFields>)[] = [];
  const now = nowIso();
  const categories = await cx.all<Pick<Category, 'name' | 'id'>>('SELECT id,name FROM categories');
  input.forEach((row, i) => {
    try {
      if (!row || Array.isArray(row) || typeof row !== 'object') throw new Error('此项须为对象');
      valid.push(
        kind === 'questions'
          ? questionFields(row)
          : { ...articleFields(row, categories), created_at: now, updated_at: now }
      );
    } catch (err) {
      errors.push({ index: i, message: err instanceof Error ? err.message : '条目格式无效', row });
    }
  });
  if (kind === 'questions') await cx.insert('questions', questionColumns, valid);
  else {
    await cx.insert('articles', articleColumns, valid);
    if (valid.some((a) => a.status)) await resetBatch(cx);
  }
  return { count: valid.length, errors };
}
