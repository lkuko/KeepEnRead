import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './support.mjs';
import { speechRequest, speechSummary } from '../src/data/speechConfig.ts';
import { exportBackup, parseBackup } from '../src/data/backup.ts';
import { setSetting } from '../src/data/database.ts';

test('DeepSeek 语音自动拼接 /v1/tools/tts 并构造 WAV 请求参数', () => {
  const fromRoot = speechRequest(
    { engine: 'deepseek', baseUrl: 'https://api.deepseek.com', voice: 'stella' },
    'Hello world.',
  );
  assert.equal(fromRoot.url, 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(fromRoot.ext, 'wav');
  assert.deepEqual(fromRoot.body, {
    text: 'Hello world.',
    voice_id: 'stella',
    format: 'wav',
    filter_markdown: true,
  });

  const fromV1 = speechRequest(
    { engine: 'deepseek', baseUrl: 'https://api.deepseek.com/v1/', voice: 'tide' },
    'Good evening.',
  );
  assert.equal(fromV1.url, 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(fromV1.body.voice_id, 'tide');
  assert.equal(speechSummary('deepseek', 'tide'), 'DeepSeek · tide');
});

test('OpenAI 兼容语音构造 /audio/speech 请求并校验非法参数', () => {
  const req = speechRequest(
    { engine: 'openai', baseUrl: 'https://example.invalid/v1', voice: 'nova', model: 'tts-1' },
    'Reading slowly.',
  );
  assert.equal(req.url, 'https://example.invalid/v1/audio/speech');
  assert.equal(req.ext, 'mp3');
  assert.deepEqual(req.body, {
    model: 'tts-1',
    input: 'Reading slowly.',
    voice: 'nova',
    response_format: 'mp3',
  });

  assert.throws(
    () => speechRequest({ engine: 'deepseek', baseUrl: 'http://api.deepseek.com', voice: 'stella' }, 'Hi'),
    /HTTPS/,
  );
  assert.throws(
    () => speechRequest({ engine: 'deepseek', baseUrl: 'https://api.deepseek.com', voice: 'bad voice!' }, 'Hi'),
    /音色/,
  );
});

test('语音设置随备份导出校验且严格排除语音密钥引用', async (t) => {
  const db = await fresh(t);
  const speechPrefs = {
    speechEngine: 'deepseek',
    speechBaseUrl: 'https://api.deepseek.com',
    speechVoice: 'tide',
    speechModel: 'tts-1',
    speechUseTranslationKey: false,
  };
  await db.write(async (cx) => {
    await setSetting(cx, 'user', speechPrefs);
    await setSetting(cx, 'speechCredential', 'leafpick.speech.00000000-0000-0000-0000-000000000000');
  });
  const raw = await db.read(exportBackup);
  assert(!raw.includes('speechCredential'));
  assert(!raw.includes('leafpick.speech.'));
  const parsed = await parseBackup(raw);
  assert.deepEqual(parsed.prefs, speechPrefs);
});
