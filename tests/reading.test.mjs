import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memory, fresh, counts } from './support.mjs';
import { migrate, getSetting, setSetting, schema } from '../src/data/database.ts';
import { installContent } from '../src/data/seed.ts';
import { parseArticleBlocks, splitTokens } from '../src/utils.ts';
import {
  saveArticle,
  saveCategory,
  removeCategory,
  saveCollection,
  listCollections,
  collectionDetail,
  listArticles,
  importRows,
  removeArticle,
  parseImport,
} from '../src/data/library.ts';
import {
  changePreference,
  stats,
  stages,
  openArticle,
  saveProgress,
  complete,
  resolvePosition,
  recommendations,
} from '../src/data/reading.ts';

const seedCounts = {
  categories: 12,
  articles: 62,
  collections: 4,
  collection_items: 32,
  questions: 96,
  reading_records: 0,
  assessments: 0,
  word_entries: 0,
  abilities: 1,
};

test('首次初始化、重复启动和空库不回填', async (t) => {
  const db = await fresh(t);
  await migrate(db, installContent);
  assert.deepEqual(await counts(db, Object.keys(seedCounts)), seedCounts);
  const profile = await db.read(stats);
  assert.deepEqual(
    [
      profile.currentScore,
      profile.isTested,
      profile.targetOffset,
      profile.wordCount,
      profile.readCount,
      profile.totalWordsRead,
      profile.duration,
      profile.clicks,
    ],
    [1, false, 0, 0, 0, 0, 0, 0]
  );
  assert.deepEqual(
    (await db.read(listCollections)).map((c) => c.total),
    [6, 10, 8, 8]
  );
  assert.deepEqual(await db.read((cx) => cx.all('PRAGMA foreign_key_check')), []);
  await db.write(async (cx) => {
    for (const name of ['questions', 'articles', 'collections', 'categories'])
      await cx.run('DELETE FROM ' + name);
    await setSetting(cx, 'user', { fontSize: 20 });
  });
  await migrate(db, installContent);
  assert.deepEqual(await counts(db, ['articles', 'questions', 'collection_items']), {
    articles: 0,
    questions: 0,
    collection_items: 0,
  });
  assert.deepEqual(await db.read((cx) => getSetting(cx, 'user')), { fontSize: 20 });
});
test('首次安装被打断、重复重试仅出现一份资料', async (t) => {
  const db = memory();
  t.after(() => db.close());
  await assert.rejects(
    migrate(db, async (cx) => {
      await installContent(cx);
      throw Error('abort');
    }),
    /abort/
  );
  assert.equal(
    await db.read((cx) => cx.get("SELECT name FROM sqlite_master WHERE name='categories'")),
    null
  );
  await migrate(db, installContent);
  await migrate(db, installContent);
  assert.deepEqual(await counts(db, Object.keys(seedCounts)), seedCounts);
});
test('失败的迁移、写入和过高版本都不会覆盖上一次记录', async (t) => {
  const db = memory();
  t.after(() => db.close());
  await migrate(db, installContent, schema.slice(0, 1));
  await db.write((cx) =>
    cx.run(`INSERT INTO reading_records(article_id,rec_source,first_read_at,updated_at,position,anchor)
    VALUES(1,2,'2026-12-24','2026-12-24',3,'At home, Ben reads')`)
  );
  await assert.rejects(migrate(db, null, [...schema, 'INSERT INTO missing VALUES(0)']), /missing/);
  assert.equal(await db.read((cx) => getSetting(cx, 'schema')), 1);
  await migrate(db, installContent);
  const record = await db.read((cx) => cx.get('SELECT * FROM reading_records'));
  assert.equal(record.position, 3);
  assert.equal(record.revision, 1);
  await assert.rejects(
    db.write(async (cx) => {
      await cx.run('UPDATE reading_records SET position=42');
      throw Error('space');
    }),
    /space/
  );
  assert.deepEqual(await db.read((cx) => cx.get('SELECT * FROM reading_records')), record);
  await assert.rejects(migrate(db, null, schema.slice(0, 1)), /版本/);
});
test('断网搜索书库与合集，大小写、分类及等级筛选组合有效', async (t) => {
  const db = await fresh(t);
  const q = { keyword: 'LibRARY', categoryId: 2, level: 'A1' };
  const hit = await db.read((cx) => listArticles(cx, q));
  assert.equal(hit.total, 1);
  assert.equal(hit.items[0].title, 'A Card for the Library');
  assert.equal(hit.items[0].wordCount, 266);
  assert.equal((await db.read((cx) => listArticles(cx, { ...q, level: 'A2' }))).total, 0);
  assert.equal((await db.read((cx) => listCollections(cx, '灯塔')))[0].title, '灯塔守护者的女儿');
  assert.equal((await db.read((cx) => listArticles(cx, { keyword: "' OR 1=1 --" }))).total, 0);
});
test('五个档位的可选数量与专业档读完、暂无内容的区别', async (t) => {
  const db = await fresh(t);
  const summary = [];
  for (const stage of stages) {
    await db.write((cx) => changePreference(cx, stage.value, []));
    const page = await db.write(recommendations);
    summary.push(page.total);
    assert.equal(page.items.length, Math.min(5, page.total));
    assert(page.items.every((a) => stage.levels.includes(a.cefrLevel)));
  }
  assert.deepEqual(summary, [26, 20, 9, 5, 2]);
  const band = await db.write(recommendations);
  for (const a of band.items)
    await db.write((cx) => saveArticle(cx, { ...a, content: 'Dormant.', status: 0 }));
  const none = await db.write(recommendations);
  assert.equal(none.total, 0);
  assert.equal(none.all, 0);
  for (const a of band.items) {
    await db.write((cx) => saveArticle(cx, { ...a, content: 'A test text.', status: 1 }));
    const page = await db.write(recommendations);
    assert.deepEqual(
      page.items.map((a) => a.id),
      [a.id]
    );
    await db.write((cx) => openArticle(cx, a.id, 1, 'session'));
    await db.write((cx) => complete(cx, a.id));
  }
  const done = await db.write(recommendations);
  assert.equal(done.total, 0);
  assert.equal(done.all, 2);
  assert.equal(done.items.length, 0);
});
test('按批次冻结顺序，读完 A 后换批可看到第六篇 F，无漏读或重复', async (t) => {
  const db = await fresh(t);
  await db.write(async (cx) => {
    await cx.run('DELETE FROM articles');
    for (const [i, title] of Array.from('ABCDEF').entries())
      await saveArticle(cx, { title, categoryId: 2, content: 'Short story.', difficultyScore: 1 + i / 10 });
  });
  const first = await db.write(recommendations),
    a = first.items[0];
  assert.equal(first.items.map((x) => x.title).join(''), 'ABCDE');
  await db.write((cx) => openArticle(cx, a.id, 1, 'first'));
  await db.write((cx) => complete(cx, a.id, 2));
  const same = await db.write(recommendations);
  assert.deepEqual(same.sequence, first.sequence);
  assert.equal(same.items.map((x) => x.title).join(''), 'BCDE');
  const next = await db.write((cx) => recommendations(cx, 1));
  assert.deepEqual(
    next.items.map((x) => x.title),
    ['F']
  );
  await migrate(db, installContent);
  assert.deepEqual((await db.write(recommendations)).sequence, next.sequence);
  const again = await db.write((cx) => recommendations(cx, 1));
  assert.equal(again.items.map((x) => x.title).join(''), 'BCDEF');
});
test('合集顺序、三个入口和单条进度，旧会话不会冲掉新进度', async (t) => {
  const db = await fresh(t);
  const collection = await db.read((cx) => collectionDetail(cx, 1));
  assert.deepEqual(
    collection.articles.map((a) => a.title.slice(-3)),
    ['(1)', '(2)', '(3)', '(4)', '(5)', '(6)']
  );
  const id = collection.articles[0].id;
  const session = await db.write((cx) => openArticle(cx, id, 3, 'first', 1));
  assert.deepEqual(
    session.sequence,
    collection.articles.map((a) => a.id)
  );
  const data = {
    id,
    token: 'first',
    revision: 1,
    seconds: 10,
    clicks: 2,
    position: 3,
    anchor: 'same paragraph',
  };
  await Promise.all([db.write((cx) => saveProgress(cx, data)), db.write((cx) => saveProgress(cx, data))]);
  const restored = await db.write((cx) => openArticle(cx, id, 0, 'second'));
  assert.deepEqual(restored.sequence, session.sequence);
  assert.equal(restored.record.position, 3);
  await assert.rejects(
    db.write((cx) => saveProgress(cx, data)),
    /记录已变化/
  );
  for (const source of [1, 2, 3]) {
    const value = await db.write((cx) =>
      openArticle(cx, id, source, 'read' + source, source === 3 ? 1 : null)
    );
    assert.equal(value.record.position, 3);
    assert.equal(value.record.unknown_word_clicks, 2);
  }
  const profile = await db.read(stats);
  assert.equal(profile.duration, 10);
  assert.equal(profile.clicks, 2);
  assert.equal((await counts(db, ['reading_records'])).reading_records, 1);
});
test('重复完成、反馈、跳过，2 篇 530 词 1.02，编辑后保留原累计数及段落', async (t) => {
  const db = await fresh(t);
  const ids = await db.read((cx) =>
    cx.all(
      "SELECT id FROM articles WHERE title IN ('A Card for the Library','Our Old Blue Umbrella') ORDER BY title"
    )
  );
  for (const [i, { id }] of ids.entries()) {
    const { article } = await db.write((cx) => openArticle(cx, id, 2, 'token'));
    await Promise.all([null, i ? null : 2, i ? null : 2].map((f) => db.write((cx) => complete(cx, id, f))));
    if (!i) {
      const blocks = parseArticleBlocks(article.content),
        anchor = blocks[3].text;
      assert.match(anchor, /^At home, Ben reads/);
      const record = { position: 3, anchor, revision: 1 };
      const changed = 'One more paragraph.\n\n' + article.content;
      await db.write((cx) => saveArticle(cx, { ...article, content: changed }));
      const freshArticle = (await db.write((cx) => openArticle(cx, id, 2, 'next'))).article;
      assert.equal(freshArticle.revision, 2);
      assert.deepEqual(resolvePosition(parseArticleBlocks(changed), record, 2), {
        index: 4,
        missing: false,
      });
      assert.deepEqual(resolvePosition(parseArticleBlocks(changed.replace(anchor, '')), record, 3), {
        index: 0,
        missing: true,
      });
      await db.write((cx) => complete(cx, id, 1));
    }
  }
  const p = await db.read(stats);
  assert.deepEqual([p.readCount, p.totalWordsRead, p.currentScore, p.targetOffset], [2, 530, 1.02, 0]);
});
test('草稿、发布、导入失败行、编辑分类和合集，保留已读记录', async (t) => {
  const db = await fresh(t);
  const input = { title: 'A draft', category: '教育', level: 'A1', content: 'Two words.' };
  const draft = await db.write((cx) => saveArticle(cx, { ...input, status: 0 }));
  assert.equal((await db.read((cx) => listArticles(cx, { drafts: true }))).items[0].id, draft.id);
  assert.equal((await db.write(recommendations)).all, 26);
  await db.write((cx) => saveArticle(cx, { ...input, id: draft.id, status: 1 }));
  assert.equal((await db.write(recommendations)).all, 27);
  const batch = await db.write((cx) =>
    importRows(cx, 'articles', [input, { ...input, category: '外星' }, { ...input, title: 'Third' }])
  );
  assert.equal(batch.count, 2);
  assert.deepEqual(
    batch.errors.map((e) => e.index),
    [1]
  );
  assert.throws(() => parseImport('[]'), /非空/);
  assert.throws(() => parseImport('[}'), /JSON/);
  await db.write((cx) => saveCategory(cx, { name: '外星', sort_order: 20 }));
  await db.write((cx) =>
    importRows(
      cx,
      'articles',
      batch.errors.map((e) => e.row)
    )
  );
  assert.equal((await counts(db, ['articles'])).articles, 66);
  const cat = await db.read((cx) => cx.get("SELECT * FROM categories WHERE name='外星'"));
  await db.write((cx) => saveCategory(cx, { ...cat, name: '太空' }));
  await assert.rejects(
    db.write((cx) => removeCategory(cx, cat.id)),
    /关联/
  );
  const id = await db.write((cx) => saveCollection(cx, { title: '合集' }, [1, 3, 2, 2]));
  await db.write((cx) => saveCollection(cx, { id, title: '合集' }, [2, 1]));
  assert.deepEqual(
    (await db.read((cx) => collectionDetail(cx, id))).articles.map((a) => a.id),
    [2, 1]
  );
  await db.write((cx) => openArticle(cx, 1, 3, 'r', id));
  await db.write((cx) => cx.run('DELETE FROM collections WHERE id=?', id));
  assert.equal((await counts(db, ['articles'])).articles, 66);
  await db.write((cx) => removeArticle(cx, 1));
  assert.equal((await db.read((cx) => cx.get('SELECT status FROM articles WHERE id=1'))).status, 0);
  await db.write((cx) => removeArticle(cx, 2));
  await migrate(db, installContent);
  assert.equal((await counts(db, ['articles'])).articles, 65);
});
test('用点词偏移定位同段的两个 bank，保留英文缩写和连字符', () => {
  const p = 'I went to the bank. We sat on the river bank.';
  assert.deepEqual(
    splitTokens(p)
      .filter((t) => t.value === 'bank')
      .map((t) => t.sentence),
    ['I went to the bank.', 'We sat on the river bank.']
  );
  assert.deepEqual(
    splitTokens("It's a one-way road.")
      .filter((w) => w.word)
      .map((w) => w.value),
    ["It's", 'a', 'one-way', 'road']
  );
});

test('单换行标题、空白分隔、末句无标点时正文和点词仍正确', () => {
  const blocks = parseArticleBlocks('# Sample\nFirst line.\n  \n## Two\nOne more day');
  assert.deepEqual(
    blocks.map((b) => b.text),
    ['First line.', 'Two', 'One more day']
  );
  const words = splitTokens('One. Two! Word three').filter((t) => t.word);
  assert.deepEqual(
    words.map((t) => t.sentence),
    ['One.', 'Two!', 'Word three', 'Word three']
  );
});
test('无效分类编号与没有可阅读正文的文章不写入', async (t) => {
  const db = await fresh(t);
  for (const data of [
    { categoryId: 'unavailable', content: 'Hello.' },
    { content: '# Only title' },
    { content: '100' },
  ]) {
    await assert.rejects(
      db.write((cx) => saveArticle(cx, { title: 'Test', ...data })),
      /分类|正文/
    );
  }
  assert.equal((await counts(db, ['articles'])).articles, 62);
});

test('第二批合集文章的第 4 段从继续阅读、历史和目录恢复，主动切档才重选', async (t) => {
  const db = await fresh(t);
  const collection = await db.read((cx) => collectionDetail(cx, 1));
  const { id } = collection.articles[0];
  const article = await db.read((cx) => cx.get('SELECT * FROM articles WHERE id=?', id));
  await db.write((cx) => saveArticle(cx, { ...article, content: article.content + '\n\nThe sea was quiet.' }));
  await db.write((cx) => changePreference(cx, 0.5, []));
  await db.write(recommendations);
  const second = await db.write((cx) => recommendations(cx, 1));
  assert.equal(second.page, 2);
  assert.ok(second.sequence.includes(id));
  const original = await db.write((cx) => openArticle(cx, id, 1, 'first-open'));
  const blocks = parseArticleBlocks(original.article.content);
  assert.equal(blocks.length, 5);
  await db.write((cx) =>
    saveProgress(cx, {
      id,
      token: 'first-open',
      revision: original.article.revision,
      seconds: 9,
      clicks: 1,
      position: 3,
      anchor: blocks[3].text,
    })
  );
  await migrate(db, installContent);
  for (const [token, source] of [['resume', 0], ['history', 0], ['collection', 3]]) {
    const next = await db.write(recommendations);
    assert.deepEqual(next.sequence, second.sequence);
    assert.equal(next.page, 2);
    assert.equal(next.latest.id, id);
    const view = await db.write((cx) =>
      openArticle(cx, id, source, token, source === 3 ? collection.id : null)
    );
    assert.deepEqual(resolvePosition(blocks, view.record, view.article.revision), {
      index: 3,
      missing: false,
    });
  }
  assert.equal((await counts(db, ['reading_records'])).reading_records, 1);
  await db.write((cx) => changePreference(cx, 0, []));
  const switched = await db.write(recommendations);
  assert.equal(switched.page, 1);
  assert.ok(switched.items.every((a) => a.cefrLevel === 'A1'));
});
