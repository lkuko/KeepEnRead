import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { memory, fresh } from './support.mjs';
import { migrate, setSetting, getSetting } from '../src/data/database.ts';
import { installContent } from '../src/data/seed.ts';
import { startAssessment, saveAnswer, submitAssessment } from '../src/data/assessment.ts';
import { saveArticle, saveCollection } from '../src/data/library.ts';
import {
  recommendations,
  saveProgress,
  openArticle,
  complete,
  changePreference,
  stats,
} from '../src/data/reading.ts';
import { clearParagraphs, remember, cached, serviceUrl, translationRequest } from '../src/cache.ts';
import { exportBackup, parseBackup, replaceDatabase } from '../src/data/backup.ts';

const first = { word: 'bank', sentence: 'I went to the bank.' },
  second = { word: 'bank', sentence: 'We sat on the river bank.' };
const paragraph = { sentence: first.sentence + ' ' + second.sentence };
const prefs = {
  aiModel: 'sample',
  baseUrl: 'https://example.invalid/v1',
  fontSize: 18,
  themeMode: 'auto',
  readerBg: 'cream',
  autoPronounce: true,
  translationEnabled: true,
  sentencePrompt: '只输出中文',
  wordPrompt: '说明词性',
  questionCount: 8,
  durationMin: 10,
};
async function fixture(db) {
  return db.write(async (cx) => {
    await setSetting(cx, 'credential', 'sealed-placeholder');
    await setSetting(cx, 'user', prefs);
    await changePreference(cx, 1, [1, 3]);
    const { id } = await saveArticle(cx, {
      title: 'Reading at the Bank',
      content: paragraph.sentence,
      category: '日常生活',
      level: 'B1',
    });
    const coll = await saveCollection(cx, { title: 'River' }, [id, 2, 1]);
    await recommendations(cx);
    await openArticle(cx, id, 3, 'session-should-be-absent', coll);
    await saveProgress(cx, {
      id,
      token: 'session-should-be-absent',
      seconds: 55,
      clicks: 2,
      revision: 1,
      position: 0,
      anchor: paragraph.sentence,
    });
    await complete(cx, id, 2);
    await remember(cx, first, '银行');
    await remember(cx, second, '河岸');
    await remember(cx, paragraph, '不应写入备份的段落译文');
    const test = await startAssessment(cx);
    await saveAnswer(cx, test.id, 0, 'A');
    await submitAssessment(cx, test.id);
    await startAssessment(cx);
  });
}
test('同词、不同句子分别保存，清理段落不影响词条和设置', async (t) => {
  const db = await fresh(t);
  await fixture(db);
  assert.equal(await db.read((cx) => cached(cx, { ...first, word: 'Bank' })), '银行');
  assert.equal(await db.read((cx) => cached(cx, second)), '河岸');
  await db.write((cx) => remember(cx, second, '河边'));
  await db.write(clearParagraphs);
  assert.equal(await db.read((cx) => cached(cx, paragraph)), undefined);
  assert.equal(await db.read((cx) => cached(cx, second)), '河边');
  assert.deepEqual(await db.read((cx) => getSetting(cx, 'user')), prefs);
  assert.equal((await db.read(stats)).wordCount, 2);
});
test('请求只含当前语境与指定提示词，拒绝带有凭据或查询参数的地址', () => {
  const opt = { ...prefs, credential: 'private', history: 'private' };
  assert.deepEqual(translationRequest(opt, first), {
    baseUrl: prefs.baseUrl,
    model: prefs.aiModel,
    system: prefs.wordPrompt,
    message: 'word: bank\nsentence: I went to the bank.',
  });
  assert.equal(translationRequest(opt, paragraph).message, 'paragraph: ' + paragraph.sentence);
  assert.throws(() => translationRequest({ ...opt, translationEnabled: false }, first), /已关闭/);
  assert.throws(() => translationRequest({ ...opt, aiModel: '' }, first), /未配置/);
  for (const url of [
    'http://a.invalid',
    'https://someone@example.invalid',
    'https://a.invalid/v1?key=x',
    'https://example.invalid/path#key',
    'file:///temp',
    'data:hello',
    'https://host.invalid\\name',
  ])
    assert.throws(() => serviceUrl(url), /HTTPS/);
});
test('整库导出排除密钥与临时译文，迁移到新库后重复恢复内容完全一致', async (t) => {
  const db = await fresh(t);
  await fixture(db);
  const json = await db.read(exportBackup);
  for (const s of [
    '不应写入备份的段落译文',
    'credential',
    'sealed-placeholder',
    'session-should-be-absent',
  ])
    assert(!json.includes(s));
  const data = await parseBackup(json),
    dest = await fresh(t);
  assert.equal(data.counts.articles, 63);
  assert.equal(data.counts.assessments, 2);
  assert.equal(data.counts.word_entries, 2);
  assert.equal(data.counts.collection_items, 35);
  for (let i = 0; i < 2; i++) {
    await dest.write((cx) => setSetting(cx, 'credential', 'unrelated-service'));
    await dest.write((cx) => replaceDatabase(cx, data));
    await migrate(dest, installContent);
    assert.equal(await dest.read((cx) => getSetting(cx, 'credential', null)), null);
    assert.deepEqual(await dest.read(stats), await db.read(stats));
    const after = await parseBackup(await dest.read(exportBackup));
    assert.deepEqual({ ...after, createdAt: data.createdAt }, data);
  }
});
test('损坏文件、未来版本、无效字段、伪造题目和设置均无法通过检查', async (t) => {
  const db = await fresh(t);
  await fixture(db);
  const json = await db.read(exportBackup);
  await assert.rejects(parseBackup('{'), /无法读取/);
  await assert.rejects(parseBackup(json.replace('"version":1', '"version":2')), /版本/);
  await assert.rejects(parseBackup(json.replace('银行', '新词')), /损坏/);
  const changes = [
    (b) => (b.prefs.apiKey = 'unwanted'),
    (b) => (b.tables.articles[0].status = 42),
    (b) => (b.tables.articles[0].word_count += 1),
    (b) => (b.prefs.baseUrl = 'http://a.invalid/v1'),
    (b) => (b.tables.assessments[0].result = '{}'),
    (b) => (b.tables.assessments[0].snapshot = '['),
    (b) => (b.tables.questions[0].options = '["three","two","one"]'),
    (b) => (b.counts.articles += 1),
    (b) => (b.batch.page = 10000000),
    (b) => (b.tables.abilities[0].current_score = -1),
    (b) => (b.tables.articles[1].unusedField = 123),
  ];
  for (const change of changes) {
    const f = JSON.parse(json);
    change(f.payload);
    f.checksum = createHash('sha256').update(JSON.stringify(f.payload)).digest('hex');
    await assert.rejects(parseBackup(JSON.stringify(f)));
  }
});
test('已有内容、关联、个人密钥在无效外键或写入中断后仍然完好', async (t) => {
  const db = await fresh(t);
  await fixture(db);
  const before = await parseBackup(await db.read(exportBackup));
  const broken = structuredClone(before);
  broken.tables.collection_items[0].article_id = 99999999;
  await assert.rejects(
    db.write((cx) => replaceDatabase(cx, broken)),
    /FOREIGN KEY/
  );
  const compare = async () => {
    const after = await parseBackup(await db.read(exportBackup));
    assert.deepEqual({ ...after, createdAt: before.createdAt }, before);
    assert.equal(await db.read((cx) => getSetting(cx, 'credential')), 'sealed-placeholder');
  };
  await compare();
  await assert.rejects(
    db.write(async (cx) => {
      await replaceDatabase(cx, before);
      throw Error('interrupted');
    }),
    /interrupted/
  );
  await compare();
  await migrate(db, installContent);
  await compare();
});
test('提交阶段的失败也回滚，保存队列可以继续工作', async (t) => {
  let shouldFail = false;
  const db = memory((driver) => ({
    commit: () => {
      if (shouldFail) throw Error('disk full');
      driver.commit();
    },
  }));
  t.after(() => db.close());
  await migrate(db, installContent);
  shouldFail = true;
  await assert.rejects(
    db.write((cx) => cx.run('DELETE FROM articles')),
    /disk full/
  );
  shouldFail = false;
  assert.equal((await db.write(recommendations)).all, 26);
});
