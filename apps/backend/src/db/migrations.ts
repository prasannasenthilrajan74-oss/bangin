import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RawSqlClient } from './database.service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function getMigrationsDir(): string {
  return join(__dirname, '..', '..', 'drizzle');
}

export async function runSqlMigrations(client: RawSqlClient): Promise<string[]> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const dir = getMigrationsDir();
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRes = await client.query<{ filename: string }>(
    'SELECT filename FROM schema_migrations',
  );
  const applied = new Set(appliedRes.rows.map((r) => r.filename));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sqlText = readFileSync(join(dir, file), 'utf8');
    if (client.exec) {
      await client.exec(sqlText);
    } else {
      await client.query(sqlText);
    }
    await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    newlyApplied.push(file);
  }

  return newlyApplied;
}
