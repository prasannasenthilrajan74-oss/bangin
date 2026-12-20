import { loadWorkspaceEnv } from '../config/load-env.js';
loadWorkspaceEnv();
import { DatabaseService } from './database.service.js';
import { runSqlMigrations } from './migrations.js';
import { bootstrapCoreData } from './bootstrap.js';

async function main() {
  const dbService = new DatabaseService();
  try {
    const applied = await runSqlMigrations(dbService.raw);
    console.log('Migrations applied:', applied.length ? applied : 'none (up to date)');
    const boot = await bootstrapCoreData(dbService.db);
    console.log('Core bootstrap ready for branch:', boot.branchId);
  } finally {
    await dbService.onModuleDestroy();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
