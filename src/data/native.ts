import { openDatabaseAsync } from 'expo-sqlite';
import { database, type Db } from './database';

// Preview restores must write into a truly separate, disposable connection.
export async function openDatabase(name = 'leafpick'): Promise<Db> {
  const preview = name === ':memory:' || name === 'leafpick_preview';
  const filename = preview ? ':memory:' : name.endsWith('.db') ? name : name + '.db';
  const sqlite = await openDatabaseAsync(filename, { useNewConnection: true });
  try {
    await sqlite.execAsync('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    if (!preview) await sqlite.execAsync('PRAGMA journal_mode = WAL;');
    const flags = await sqlite.getFirstAsync<{ foreign_keys: number }>('PRAGMA foreign_keys');
    if (flags?.foreign_keys !== 1) throw new Error('本机 SQLite 未启用关联检查。');
  } catch (error) {
    await sqlite.closeAsync();
    throw error;
  }

  return database({
    all: (sql, args) => sqlite.getAllAsync(sql, args),
    async run(sql, args) {
      const { changes, lastInsertRowId } = await sqlite.runAsync(sql, args);
      return { changes, lastId: lastInsertRowId };
    },
    async batch(rows) {
      // Each insert batch shares one statement, including seed data and backups.
      if (!rows.length) return;
      const statement = await sqlite.prepareAsync(rows[0].statement);
      try {
        for (const row of rows) await statement.executeAsync(row.values);
      } finally {
        await statement.finalizeAsync();
      }
    },
    exec: (sql) => sqlite.execAsync(sql),
    begin: () => sqlite.execAsync('BEGIN IMMEDIATE'),
    commit: () => sqlite.execAsync('COMMIT'),
    rollback: () => sqlite.execAsync('ROLLBACK'),
    close: () => sqlite.closeAsync(),
  });
}
