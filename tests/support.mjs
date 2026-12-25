import { DatabaseSync } from 'node:sqlite';
import { database, migrate } from '../src/data/database.ts';
import { installContent } from '../src/data/seed.ts';

export function memory(override = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  const driver = {
    all: (sql, args) =>
      db
        .prepare(sql)
        .all(...args)
        .map((row) => ({ ...row })),
    run: (sql, args) => {
      const { lastInsertRowid, changes } = db.prepare(sql).run(...args);
      return { lastId: lastInsertRowid, changes };
    },
    batch: (rows) => {
      for (const { statement, values } of rows) driver.run(statement, values);
    },
    begin: () => db.exec('BEGIN IMMEDIATE'),
    commit: () => db.exec('COMMIT'),
    rollback: () => db.exec('ROLLBACK'),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
  };
  const custom = typeof override === 'function' ? override(driver) : override;
  return database({ ...driver, ...custom });
}
export async function fresh(t, init = installContent) {
  const db = memory();
  t.after(() => db.close());
  await migrate(db, init);
  return db;
}
export const counts = (db, names) =>
  db.read(async (cx) =>
    Object.fromEntries(
      await Promise.all(
        names.map(async (table) => [table, (await cx.get('SELECT COUNT(*) AS n FROM ' + table)).n])
      )
    )
  );
