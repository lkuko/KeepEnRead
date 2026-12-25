import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, counts } from './support.mjs';
import {
  DEFAULT_ARTICLE_PROMPTS,
  articlePromptFor,
  buildArticlePrompt,
  parseGeneratedArticle,
} from '../src/data/generate.ts';
import {
  collectionDetail,
  publishArticle,
  purgeArticle,
  removeArticle,
  saveArticle,
  saveCollection,
} from '../src/data/library.ts';
import { openArticle } from '../src/data/reading.ts';
import { exportBackup, parseBackup } from '../src/data/backup.ts';
import { setSetting } from '../src/data/database.ts';
import { LEVELS } from '../src/utils.ts';

test('六个 CEFR 等级均有独立默认提示词，且全部限定 200 词内短篇', () => {
  const unique = new Set(LEVELS.map((lv) => DEFAULT_ARTICLE_PROMPTS[lv]));
  assert.equal(unique.size, 6);
  for (const lv of LEVELS) {
    assert.match(DEFAULT_ARTICLE_PROMPTS[lv], new RegExp(lv));
    assert.match(DEFAULT_ARTICLE_PROMPTS[lv], /200 词/);
  }

  const b1 = buildArticlePrompt({
    topic: 'rainy night bookstore',
    level: 'B1',
    categoryName: '艺术与文学',
    genre: 'story',
  });
  assert.match(b1.system, /CEFR B1/);
  assert.match(b1.system, /200 词/);
  assert.match(b1.system, /"title"/);
  assert.match(b1.message, /rainy night bookstore/);
  assert.match(b1.message, /艺术与文学/);

  const custom = buildArticlePrompt({
    level: 'A2',
    genre: 'dialogue',
    customPrompt: '请写一段咖啡馆点单对话，150词以内。',
  });
  assert.match(custom.system, /咖啡馆点单对话/);
  assert.match(custom.system, /不超过 200 词/);
  assert.equal(articlePromptFor('A2', { A2: '自定义提示词' }), '自定义提示词');
  assert.equal(articlePromptFor('B2', { A2: '自定义提示词' }), DEFAULT_ARTICLE_PROMPTS.B2);
});

test('解析纯 JSON、代码块包裹 JSON 及拒绝异常/过短内容', () => {
  const body =
    'A warm lamp glowed inside the quiet bookshop by the harbor.\n\nEvery rainy evening, Lina opened an old notebook and wrote down one English phrase she wanted to remember.';
  const raw = JSON.stringify({
    title: 'Lamp in the Rain',
    summary: '海边旧书店的雨夜读书笔记。',
    content: body,
  });
  const parsed = parseGeneratedArticle(raw);
  assert.equal(parsed.title, 'Lamp in the Rain');
  assert.equal(parsed.summary, '海边旧书店的雨夜读书笔记。');
  assert.equal(parsed.content, body);
  assert.equal(parsed.words, 29);

  const fenced = 'Here is your article:\n```json\n' + raw + '\n```\nEnjoy!';
  assert.deepEqual(parseGeneratedArticle(fenced), parsed);

  assert.throws(() => parseGeneratedArticle('not json at all'), /JSON/);
  assert.throws(
    () => parseGeneratedArticle(JSON.stringify({ title: 'Short', summary: '短', content: 'Too short.' })),
    /过短/,
  );
  assert.throws(
    () => parseGeneratedArticle(JSON.stringify({ title: '', summary: '空', content: body })),
    /标题/,
  );
});

test('分级生成提示词随备份完整导出与校验，且文章支持移出、发布与彻底删除', async (t) => {
  const db = await fresh(t);
  await db.write((cx) =>
    setSetting(cx, 'user', {
      articlePrompts: { A1: '写给零基础的温暖小故事，140词以内。', B1: '校园日常轻小说风格，180词以内。' },
    }),
  );
  const rawBackup = await db.read(exportBackup);
  const parsedBackup = await parseBackup(rawBackup);
  assert.deepEqual(parsedBackup.prefs.articlePrompts, {
    A1: '写给零基础的温暖小故事，140词以内。',
    B1: '校园日常轻小说风格，180词以内。',
  });

  const generated = parseGeneratedArticle(
    JSON.stringify({
      title: 'A Morning Cup of Tea',
      summary: '清晨一杯热茶与窗外微风。',
      content:
        'Sunlight crossed the kitchen table as Maya poured hot water over green tea leaves.\n\nShe listened to birds outside the open window and read two quiet pages before heading to class.',
    }),
  );
  const { id } = await db.write((cx) =>
    saveArticle(cx, { ...generated, cefrLevel: 'A2', categoryId: 1, status: 1 }),
  );
  await db.write((cx) => openArticle(cx, id, 1, 'gen-session'));
  await db.write((cx) => removeArticle(cx, id));
  assert.equal((await db.read((cx) => cx.get('SELECT status FROM articles WHERE id=?', id))).status, 0);

  await db.write((cx) => publishArticle(cx, id));
  assert.equal((await db.read((cx) => cx.get('SELECT status FROM articles WHERE id=?', id))).status, 1);

  await db.write((cx) => purgeArticle(cx, id));
  assert.equal(await db.read((cx) => cx.get('SELECT id FROM articles WHERE id=?', id)), null);
  assert.equal(await db.read((cx) => cx.get('SELECT article_id FROM reading_records WHERE article_id=?', id)), null);
  assert.equal((await counts(db, ['articles'])).articles, 62);
});

test('新建与编辑合集支持自定义封面图并随备份校验导出', async (t) => {
  const db = await fresh(t);
  const sampleCover = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const id = await db.write((cx) =>
    saveCollection(cx, { title: '我的轻小说书单', description: '自定义封面测试', cover: sampleCover }, [1, 2]),
  );
  const detail = await db.read((cx) => collectionDetail(cx, id));
  assert.equal(detail.cover, sampleCover);

  await assert.rejects(
    db.write((cx) => saveCollection(cx, { title: '非法封面', cover: 'https://evil.invalid/a.jpg' }, [])),
    /封面/,
  );

  const exported = await db.read(exportBackup);
  const parsed = await parseBackup(exported);
  const backed = parsed.tables.collections.find((c) => c.id === id);
  assert.equal(backed?.cover, sampleCover);
});
