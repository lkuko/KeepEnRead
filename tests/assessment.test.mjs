import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, counts } from './support.mjs';
import {
  assessmentById,
  assessmentConfig,
  startAssessment,
  activeAssessment,
  saveAnswer,
  grade,
  submitAssessment,
} from '../src/data/assessment.ts';
import { setSetting, migrate } from '../src/data/database.ts';
import { stats, currentStats, changePreference, openArticle, complete } from '../src/data/reading.ts';
import { importRows, saveQuestion } from '../src/data/library.ts';
import { installContent } from '../src/data/seed.ts';

test('24 题 30 分钟、两类均分，设置只影响新一次测评', async (t) => {
  const db = await fresh(t);
  const a = await db.write(startAssessment);
  assert.equal(a.questions.filter((q) => q.type === 'vocab').length, 12);
  assert.equal(a.questions.filter((q) => q.type === 'sentence').length, 12);
  assert.equal(new Set(a.questions.map((q) => q.id)).size, 24);
  assert.equal(Date.parse(a.expiresAt) - Date.parse(a.startedAt), 1800000);
  await db.write((cx) => setSetting(cx, 'user', assessmentConfig({ questionCount: 8, durationMin: 10 })));
  assert.deepEqual(await db.write(startAssessment), a);
  await db.write((cx) => submitAssessment(cx, a.id));
  await migrate(db, installContent);
  const b = await db.write(startAssessment);
  assert.equal(b.questions.length, 8);
  assert.equal(Date.parse(b.expiresAt) - Date.parse(b.startedAt), 600000);
  assert.throws(() => assessmentConfig({ durationMin: 0 }), /限时/);
  assert.throws(() => assessmentConfig({ questionCount: 22.8 }), /题量/);
});
test('每次切题和作答均保存，截止时间不变，超时只按已提交的答案结算一次', async (t) => {
  const db = await fresh(t);
  const started = await db.write(startAssessment);
  const deadline = Date.parse(started.expiresAt);
  await assert.rejects(
    db.write((cx) => saveAnswer(cx, started.id, 0, 'E')),
    /有效答案/
  );
  await assert.rejects(
    db.write((cx) => saveAnswer(cx, started.id, 42, 'A')),
    /题号/
  );
  for (const [i, letter] of ['A', 'B', 'C'].entries())
    await db.write((cx) => saveAnswer(cx, started.id, i, letter));
  await db.write((cx) => saveAnswer(cx, started.id, 3));
  await migrate(db, installContent);
  const next = await db.write((cx) => startAssessment(cx, deadline - 1));
  assert.equal(next.position, 3);
  assert.deepEqual(next.answers.slice(0, 4), ['A', 'B', 'C', null]);
  assert.deepEqual(next.questions, started.questions);
  assert.equal(next.expiresAt, started.expiresAt);
  const expired = await db.write((cx) => saveAnswer(cx, next.id, 3, 'D', deadline));
  assert.equal(expired.result.answered, 3);
  assert.equal(expired.submittedAt, next.expiresAt);
  await db.write((cx) => cx.run('UPDATE abilities SET current_score=3.5'));
  const again = await db.write((cx) => submitAssessment(cx, next.id, deadline + 5000));
  assert.deepEqual(again, expired);
  assert.equal((await db.read(stats)).currentScore, 3.5);
  assert.equal(await db.write(activeAssessment), null);
  assert.equal((await counts(db, ['assessments'])).assessments, 1);
});
test('原有评分、手选档位、首测成绩和不可变的测评题目与解析', async (t) => {
  const db = await fresh(t);
  await db.write((cx) => changePreference(cx, 1.5, [1, 2]));
  const a = await db.write(startAssessment);
  const correct = a.questions.map((q) => q.answer);
  const wrong = a.questions.map((q) => (q.answer === 'D' ? 'A' : 'D'));
  assert.equal(grade(a.questions, correct).score, 6);
  assert.equal(grade(a.questions, wrong).score, 1.1);
  assert.equal(
    grade(
      a.questions,
      a.questions.map((q, i) => (q.type === 'vocab' ? correct[i] : wrong[i]))
    ).score,
    3.31
  );
  for (const [i, value] of correct.entries()) await db.write((cx) => saveAnswer(cx, a.id, i, value));
  const done = await db.write((cx) => submitAssessment(cx, a.id));
  assert.equal(done.result.correctCount, 24);
  assert.equal(done.result.score, 6);
  await db.write((cx) =>
    saveQuestion(cx, { ...a.questions[0], prompt: 'edited', explanation: 'changed', status: 0 })
  );
  await db.write((cx) => cx.run('DELETE FROM questions WHERE id=?', a.questions[1].id));
  assert.deepEqual((await db.read((cx) => assessmentById(cx, a.id))).questions, a.questions);
  const second = await db.write(startAssessment);
  await db.write((cx) => submitAssessment(cx, second.id));
  const p = await db.read(stats);
  assert.deepEqual([p.initialScore, p.currentScore, p.targetOffset, p.isTested], [6, 1.1, 1.5, true]);
});
test('交卷中断回滚试卷和能力，重试成功', async (t) => {
  const db = await fresh(t);
  const a = await db.write(startAssessment);
  await assert.rejects(
    db.write(async (cx) => {
      await submitAssessment(cx, a.id);
      throw Error('abort');
    }),
    /abort/
  );
  assert.equal((await db.read(stats)).isTested, false);
  assert.deepEqual(await db.write(activeAssessment), a);
  const result = await db.write((cx) => submitAssessment(cx, a.id));
  assert.equal(result.result.score, 1.1);
});
test('题库不足与单题型回退，批量导入无效选项仅重试失败项', async (t) => {
  const db = await fresh(t);
  await db.write((cx) => cx.run('UPDATE questions SET status=(id<=3)'));
  await assert.rejects(db.write(startAssessment), /至少需要 4/);
  await db.write((cx) => cx.run('UPDATE questions SET status=1 WHERE id<=6'));
  const test = await db.write(startAssessment);
  assert.equal(test.questions.length, 6);
  const { id, ...q } = test.questions[0];
  const batch = await db.write((cx) =>
    importRows(cx, 'questions', [q, { ...q, options: q.options.slice(0, 3) }])
  );
  assert.equal(batch.count, 1);
  assert.equal(batch.errors[0].index, 1);
  assert.match(batch.errors[0].message, /4 个选项/);
  await db.write((cx) =>
    importRows(
      cx,
      'questions',
      batch.errors.map((e) => ({ ...e.row, options: q.options }))
    )
  );
  assert.equal((await counts(db, ['questions'])).questions, 98);
});

test('离开测评后到期，先自动交卷再记阅读反馈，重试和重启都保留加分', async (t) => {
  const db = await fresh(t);
  const expired = await db.write((cx) => startAssessment(cx, Date.now() - 31 * 60000));
  await db.write((cx) => openArticle(cx, 1, 2, 'after-test'));
  await db.write((cx) => complete(cx, 1, 1));
  await db.write((cx) => complete(cx, 1, 1));
  await db.write(activeAssessment);
  const profile = await db.read(stats);
  assert.deepEqual(
    [profile.initialScore, profile.currentScore, profile.lastTestedAt],
    [1.1, 1.18, expired.expiresAt]
  );
  assert.equal(profile.readCount, 1);
});

test('在我的页面进入截止时间时结算测评，提前查看不交卷', async (t) => {
  const db = await fresh(t);
  const started = await db.write(startAssessment);
  const deadline = Date.parse(started.expiresAt);
  const before = await db.write((cx) => currentStats(cx, deadline - 1));
  assert.deepEqual([before.dueAt, before.isTested], [deadline, false]);
  const after = await db.write((cx) => currentStats(cx, deadline));
  assert.deepEqual([after.dueAt, after.isTested, after.currentScore], [null, true, 1.1]);
  assert.deepEqual(await db.write((cx) => currentStats(cx, deadline + 1)), after);
});
