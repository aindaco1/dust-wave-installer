import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { home, directory } from './runtime.mjs';

// A SQLite write transaction provides a process lock that the OS releases on crash.
// Each installation has its own lock so unrelated projects can progress independently.
export async function withInstallLock(identity, operation) {
  const { DatabaseSync } = await import('node:sqlite');
  const hash = createHash('sha256').update(identity).digest('hex');
  const folder = await directory(join(home, '.state', 'locks'));
  const db = new DatabaseSync(join(folder, hash + '.sqlite'));
  try {
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (error) {
      if (error.errcode === 5 || error.errcode === 6)
        throw new Error(
          'Another launcher is working on this installation. Let that step finish and retry.',
        );
      throw error;
    }
    return await operation();
  } finally {
    db.close();
  }
}
