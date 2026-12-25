import { migrate, type DbAction, type Db } from './data/database';
import { openDatabase } from './data/native';
import { installContent } from './data/seed';
import { activeAssessment } from './data/assessment';

let connection: Promise<Db> | undefined;

async function initialize() {
  const db = await openDatabase();
  try {
    await migrate(db, installContent);
    await db.write(cx => activeAssessment(cx));
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}

// Concurrent routes wait on the same schema/seed transaction. A failure permits a real retry.
function local() {
  return connection ??= initialize().catch(error => {
    connection = undefined;
    throw error;
  });
}

export async function read<T>(action: DbAction<T>) {
  return (await local()).read(action);
}

export async function write<T>(action: DbAction<T>) {
  return (await local()).write(action);
}
