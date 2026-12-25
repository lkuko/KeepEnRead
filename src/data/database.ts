export type SqlValue = string | number | null;
export type SqlRow = Record<string, SqlValue>;
export type Change = { lastId: number; changes: number };
export type SqlCommand = { statement: string; values: SqlValue[] };
export type DbAction<T> = (cx: Cx) => T | Promise<T>;
export type Cx = {
  all<T = SqlRow>(sql: string, ...args: SqlValue[]): Promise<T[]>;
  get<T = SqlRow>(sql: string, ...args: SqlValue[]): Promise<T | null>;
  run(sql: string, ...args: SqlValue[]): Promise<Change>;
  exec(sql: string): Promise<void>;
  insert(table: string, fields: readonly string[], rows: readonly object[]): Promise<void>;
};
export type Db = {
  read<T>(fn: DbAction<T>): Promise<T>;
  write<T>(fn: DbAction<T>): Promise<T>;
  close(): Promise<void>;
};
export type Driver = {
  all<T>(sql: string, args: SqlValue[]): Promise<T[]>;
  run(sql: string, args: SqlValue[]): Promise<Change>;
  batch(rows: SqlCommand[]): Promise<void>;
  exec(sql: string): Promise<void>;
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close(): Promise<void>;
};

function bind(value: unknown): SqlValue {
  if (value == null) return null;
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value;
  throw new Error('数据中存在无法保存的值。');
}

// A single queue owns each connection, including reads between two writes.
// Queuing recovers even after a failed transaction so the next save can retry.
export function database(driver: Driver): Db {
  let tail = Promise.resolve();
  let closing: Promise<void> | undefined;
  function enqueue<T>(action: () => T | Promise<T>): Promise<T> {
    if (closing) return Promise.reject(new Error('数据库已关闭。'));
    const result = tail.then(action);
    tail = result.then(() => undefined, () => undefined);
    return result;
  }
  const cx: Cx = {
    all: <T>(sql: string, ...args: SqlValue[]) => driver.all<T>(sql, args),
    async get<T>(sql: string, ...args: SqlValue[]) {
      return (await driver.all<T>(sql, args))[0] ?? null;
    },
    run: (sql, ...args) => driver.run(sql, args),
    exec: (sql) => driver.exec(sql),
    async insert(table, fields, rows) {
      if (!rows.length) return;
      // Identifiers come from the local schema. Every imported value is bound.
      if (![table, ...fields].every((key) => /^[a-z_]+$/.test(key))) throw new Error('无效的资料字段。');
      const sql = `INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`;
      let batch: SqlCommand[] = [];
      let size = 0;
      for (const item of rows) {
        const row = item as Record<string, unknown>;
        const values = fields.map((k) => bind(row[k]));
        const bytes = JSON.stringify(values).length;
        if (batch.length && (batch.length >= 100 || size + bytes > 200000)) {
          await driver.batch(batch);
          batch = [];
          size = 0;
        }
        batch.push({ statement: sql, values });
        size += bytes;
      }
      if (batch.length) await driver.batch(batch);
    },
  };
  return {
    read: (fn) => enqueue(() => fn(cx)),
    write: (fn) =>
      enqueue(async () => {
        await driver.begin();
        try {
          const value = await fn(cx);
          await driver.commit();
          return value;
        } catch (error) {
          try {
            await driver.rollback();
          } catch {
            /* Preserve the first error. */
          }
          throw error;
        }
      }),
    close: () => (closing ??= enqueue(() => driver.close())),
  };
}

// Database versions are independent of the APK version and of seed installation.
export const schema = [
  `CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE articles (
     id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
     title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', content TEXT NOT NULL,
     cefr_level TEXT NOT NULL, difficulty_score REAL NOT NULL, word_count INTEGER NOT NULL, estimated_read_min INTEGER NOT NULL,
     status INTEGER NOT NULL CHECK(status IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE INDEX article_level ON articles(cefr_level,status);
   CREATE INDEX article_category ON articles(category_id,status);
   CREATE TABLE collections (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL,
     category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE TABLE collection_items (
     collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
     article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
     sort_order INTEGER NOT NULL, PRIMARY KEY(collection_id,article_id), UNIQUE(collection_id,sort_order)
   );
   CREATE TABLE questions (
     id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL CHECK(type IN ('vocab','sentence')),
     level TEXT NOT NULL, prompt TEXT NOT NULL, context TEXT NOT NULL, options TEXT NOT NULL,
     answer TEXT NOT NULL, explanation TEXT NOT NULL, status INTEGER NOT NULL CHECK(status IN (0,1))
   );
   CREATE TABLE reading_records (
     article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE RESTRICT,
     rec_source INTEGER NOT NULL, first_read_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     read_duration_sec INTEGER NOT NULL DEFAULT 0, unknown_word_clicks INTEGER NOT NULL DEFAULT 0,
     completed_at TEXT, completed_words INTEGER, difficulty_feedback INTEGER,
     position INTEGER NOT NULL DEFAULT 0, anchor TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX reading_recent ON reading_records(updated_at DESC);
   CREATE TABLE abilities (id INTEGER PRIMARY KEY CHECK(id=1), initial_score REAL NOT NULL DEFAULT 1,
     current_score REAL NOT NULL DEFAULT 1, vocab_score REAL NOT NULL DEFAULT 1, syntax_score REAL NOT NULL DEFAULT 1,
     target_offset REAL NOT NULL DEFAULT 0, last_tested_at TEXT);
   CREATE TABLE preferences (category_id INTEGER PRIMARY KEY REFERENCES categories(id) ON DELETE CASCADE);
   CREATE TABLE assessments (id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot TEXT NOT NULL, answers TEXT NOT NULL,
     position INTEGER NOT NULL, started_at TEXT NOT NULL, expires_at TEXT NOT NULL, submitted_at TEXT, result TEXT);
   CREATE TABLE word_entries (
     id INTEGER PRIMARY KEY AUTOINCREMENT, word TEXT NOT NULL COLLATE NOCASE, sentence TEXT NOT NULL,
     reply TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(word,sentence)
   );
   CREATE TABLE paragraph_cache (text TEXT PRIMARY KEY NOT NULL, reply TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `ALTER TABLE articles ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE reading_records ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE reading_records ADD COLUMN session_id TEXT NOT NULL DEFAULT '';
   ALTER TABLE reading_records ADD COLUMN session_seconds INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE reading_records ADD COLUMN session_clicks INTEGER NOT NULL DEFAULT 0;
   CREATE INDEX words_recent ON word_entries(updated_at DESC);`,
  `ALTER TABLE reading_records ADD COLUMN collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL;`,
  `ALTER TABLE collections ADD COLUMN cover TEXT NOT NULL DEFAULT '';`,
];

export async function getSetting<T>(cx: Cx, key: string, fallback: T): Promise<T> {
  const row = await cx.get<{ value: string }>('SELECT value FROM settings WHERE key=?', key);
  return row ? (JSON.parse(row.value) as T) : fallback;
}

export function setSetting(cx: Cx, key: string, value: unknown) {
  const raw = JSON.stringify(value);
  if (raw === undefined) throw new Error('设置值无效。');
  return cx.run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', key, raw);
}

export async function migrate(db: Db, install: DbAction<void> | null, steps: readonly string[] = schema) {
  return db.write(async (cx) => {
    const exists = await cx.get("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'");
    const current = exists ? await getSetting(cx, 'schema', 0) : 0;
    if (!Number.isInteger(current) || current < 0 || current > steps.length)
      throw new Error('本机数据库版本不受支持，请安装更新版本。');
    for (let i = current; i < steps.length; i++) {
      await cx.exec(steps[i]);
      await setSetting(cx, 'schema', i + 1);
    }
    if (!(await getSetting(cx, 'initialized', false))) {
      if (install) await install(cx);
      await setSetting(cx, 'initialized', true);
    }
  });
}
