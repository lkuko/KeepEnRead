import articles from './seed/articles.json';
import beginners from './seed/articles-zero.json';
import extra from './seed/articles-extra.json';
import questions from './seed/questions.json';
import { articleFields, articleColumns, questionFields, questionColumns } from './content';
import { nowIso } from '../utils';
import type { Cx } from './database';

const CATEGORIES = [
  '日常生活',
  '教育',
  '文化与传统',
  '商业与经济',
  '科学与技术',
  '健康与医学',
  '个人成长',
  '社会与政治',
  '新闻与时事',
  '艺术与文学',
  '体育',
  '自然与环境',
];

type SeedArticle = { id: number; title: string; category?: string; series?: string | null };
type SeedCollection = { title: string; description: string; categoryId: number | null; articleIds: number[] };
function buildCollections(inserted: SeedArticle[], categoryByName: Map<string, number>) {
  const collections: { id: number; title: string; description: string; category_id: number | null }[] = [];
  const items: { collection_id: number; article_id: number; sort_order: number }[] = [];
  function createCollection({ title, description, categoryId, articleIds }: SeedCollection) {
    const id = collections.length + 1;
    collections.push({ id, title, description, category_id: categoryId });
    articleIds.forEach((article_id, i) => items.push({ collection_id: id, article_id, sort_order: i + 1 }));
  }
  const series = inserted.filter((item) => item.series);
  if (series.length) {
    const ordered = series
      .slice()
      .sort((a, b) => {
        const na = Number((a.title.match(/\((\d+)\)/) || [])[1] || 0);
        const nb = Number((b.title.match(/\((\d+)\)/) || [])[1] || 0);
        return na - nb;
      })
      .map((item) => item.id);
    createCollection({
      title: '灯塔守护者的女儿',
      description: '一部写给英语学习者的连载短篇：海边的灯塔、一封旧信，和一个女孩慢慢读懂父亲的故事。',
      categoryId: categoryByName.get('艺术与文学') ?? null,
      articleIds: ordered,
    });
  }

  const byCategory = (name: string, limit = 8) =>
    inserted
      .filter((item) => item.category === name)
      .slice(0, limit)
      .map((item) => item.id);

  createCollection({
    title: '日常英语短读',
    description: '从早餐、邮件到周末市场，用最简单的句子读见日常生活。',
    categoryId: categoryByName.get('日常生活') ?? null,
    articleIds: [
      ...byCategory('日常生活', 6),
      ...byCategory('健康与医学', 3),
      ...byCategory('体育', 3),
    ].slice(0, 10),
  });
  createCollection({
    title: '科学与技术精选',
    description: '关于技术、城市与自然的几篇短文，适合想读懂世界的你。',
    categoryId: categoryByName.get('科学与技术') ?? null,
    articleIds: [...byCategory('科学与技术', 6), ...byCategory('自然与环境', 3)].slice(0, 8),
  });
  createCollection({
    title: '世界文化漫步',
    description: '茶、问候、博物馆与节庆：在不同的文化里找到共同的人情味。',
    categoryId: categoryByName.get('文化与传统') ?? null,
    articleIds: [
      ...byCategory('文化与传统', 4),
      ...byCategory('艺术与文学', 4),
      ...byCategory('新闻与时事', 2),
    ].slice(0, 8),
  });
  return { collections, items };
}

export async function installContent(cx: Cx) {
  const now = nowIso();
  const dates = { created_at: now, updated_at: now };
  const categories = CATEGORIES.map((name, index) => ({ id: index + 1, name, sort_order: index + 1 }));
  const input = [...articles, ...beginners, ...extra];
  const rows = input.map((item, index) => ({
    id: index + 1,
    ...articleFields(item, categories),
    ...dates,
  }));
  const { collections, items } = buildCollections(
    input.map((row, i) => ({ ...row, id: i + 1 })),
    new Map(categories.map((c) => [c.name, c.id]))
  );
  await cx.insert('categories', ['id', 'name', 'sort_order'], categories);
  await cx.insert('articles', ['id', ...articleColumns], rows);
  await cx.insert(
    'collections',
    ['id', 'title', 'description', 'category_id', 'created_at', 'updated_at'],
    collections.map((row) => ({ ...row, ...dates }))
  );
  await cx.insert('collection_items', ['collection_id', 'article_id', 'sort_order'], items);
  await cx.insert('questions', questionColumns, questions.map(questionFields));
  await cx.run('INSERT INTO abilities (id,target_offset) VALUES (1,0)');
}
